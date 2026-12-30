// Synthetic libraries and page instrumentation shared by the browser benchmarks. The functions run
// inside the page (Playwright serializes them), so each must stay self-contained.
export const sizes = {
  medium: { words: 1000, sessions: 300, perSession: 20 },
  huge: { words: 25000, sessions: 7500, perSession: 20 },
  history: { words: 5000, sessions: 2500, perSession: 20 },
  // About the most history a whole-library upload can hold (48 MiB).
  synced: { words: 5000, sessions: 1500, perSession: 20 },
  small: { words: 100, sessions: 20, perSession: 20 },
  stress: { words: 10000, sessions: 5000, perSession: 20 },
  large: { words: 2000, sessions: 600, perSession: 20 },
};

export function seed({ words, sessions, perSession, guided, introduction }) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('kotoba');
    request.onsuccess = () => {
      const database = request.result;
      const tx = database.transaction(
        ['words', 'packs', 'examples', 'sessions', 'attempts', 'packLearning'],
        'readwrite',
      );
      const store = (name) => tx.objectStore(name);
      const kanji = [...'山川空海花鳥風月日水火木金土石竹草虫犬猫魚馬牛羊春夏秋冬朝昼夜雨'];
      const kana = [...'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほ'];
      const day = 86400000;
      const origin = Date.now() - 60 * day;
      const createdAt = new Date(origin).toISOString();
      const list = Array.from({ length: words }, (_, i) => ({
        id: `bench-word-${i}`,
        japanese: kanji[i % 32] + kanji[(i >> 5) % 32] + kanji[(i >> 10) % 32],
        reading:
          kana[i % 30] + kana[Math.floor(i / 30) % 30] + kana[Math.floor(i / 900) % 30] + 'ん',
        meanings: [`meaning ${i}`, `sense ${i}`],
        readings: [],
        acceptedJapanese: [],
        tags: ['benchmark'],
        packIds: [`bench-pack-${guided ? 0 : Math.floor(i / 100)}`],
        notes: '',
        source: '',
        archived: false,
        createdAt,
        updatedAt: createdAt,
      }));
      for (const word of list) store('words').put(word);
      for (let p = 0; p * 100 < (guided ? 1 : words); p++)
        store('packs').put({
          id: `bench-pack-${p}`,
          name: `Benchmark pack ${p}`,
          description: '',
          starter: false,
        });
      const examples = list.map((word, i) => ({
        id: `bench-example-${i}`,
        japanese: `昨日の朝、${word.japanese}を見ました。`,
        translation: `I saw meaning ${i} yesterday morning.`,
        vocabularyIds: [word.id],
        targetVocabularyId: word.id,
        targetSurface: word.japanese,
        contextMeanings: [],
        segments: [
          { text: '昨日の朝、', blank: false, acceptedAnswers: [] },
          { text: word.japanese, blank: true, acceptedAnswers: [word.japanese, word.reading] },
          { text: 'を見ました。', blank: false, acceptedAnswers: [] },
        ],
      }));
      for (const example of examples) store('examples').put(example);
      const config = {
        packIds: [],
        selection: 'mixed',
        count: perSession,
        unlimited: false,
        exercises: ['ja-en-type'],
        furigana: false,
        acceptKana: true,
        timer: false,
        mode: 'practice',
        feedbackMode: 'immediate',
        adaptive: false,
      };
      if (guided) {
        // A resumed introduction practice in one large pack, all future words still locked.
        const packId = 'bench-pack-0',
          groupId = 'first',
          sessionId = 'current';
        const targets = list.slice(0, 10);
        store('packLearning').put({
          version: 1,
          packId,
          preferences: {
            groupSize: 10,
            retrieval: 'typed',
            objective: 'balanced',
            includePrevious: false,
          },
          completedCollection: false,
          packDeleted: false,
          deletedVocabularyIds: [],
          groups: [
            {
              id: groupId,
              phase: introduction ? 'discover' : 'practice',
              wordIds: targets.map((w) => w.id),
              sessionIds: introduction ? [] : [sessionId],
              introduced: introduction
                ? {}
                : Object.fromEntries(
                    targets.map((w) => [w.id, { source: 'discovered', familiarity: 'unfamiliar' }]),
                  ),
              checkSkipped: false,
              finishedEarly: false,
            },
          ],
        });
        if (!introduction)
          store('sessions').put({
            id: sessionId,
            status: 'active',
            guided: { packId, groupId, phase: 'practice' },
            config: { ...config, count: targets.length, packIds: [packId], maxRetries: 0 },
            seed: 1,
            startedAt: new Date().toISOString(),
            index: 0,
            planned: targets.length,
            resolved: [],
            hintedQuestionIds: [],
            questions: targets.map((word, i) => ({
              id: 'current-' + i,
              exercise: 'ja-en-type',
              skill: 'meaning',
              targets: [word],
              prompt: word.japanese,
              expected: word.meanings,
              choices: [],
              acceptKana: true,
              phase: 'initial',
              example: examples[i],
            })),
          });
      }
      let n = 0;
      for (let s = 0; s < sessions; s++) {
        const started = origin + s * ((58 * day) / sessions);
        const questions = [];
        for (let q = 0; q < perSession; q++, n++) {
          const word = list[(n * 7) % words];
          const id = `bench-question-${n}`;
          questions.push({
            id,
            exercise: 'ja-en-type',
            skill: 'meaning',
            targets: [word],
            prompt: word.japanese,
            expected: word.meanings,
            choices: [],
            acceptKana: true,
            example: examples[(n * 7) % words],
            phase: 'initial',
          });
          store('attempts').put({
            id: `bench-attempt-${String(n).padStart(6, '0')}`,
            sessionId: `bench-session-${s}`,
            vocabularyId: word.id,
            questionId: id,
            exercise: 'ja-en-type',
            variant: 'ja-en-type',
            skill: 'meaning',
            prompt: word.japanese,
            expected: word.meanings,
            answer: n % 4 ? word.meanings[0] : 'other',
            result: n % 4 ? 'correct' : 'incorrect',
            hint: false,
            reveal: false,
            durationMs: 1500,
            phase: 'initial',
            timestamp: new Date(started + q * 5000).toISOString(),
          });
        }
        store('sessions').put({
          id: `bench-session-${s}`,
          config,
          seed: s,
          startedAt: new Date(started).toISOString(),
          endedAt: new Date(started + perSession * 5000).toISOString(),
          status: 'completed',
          questions,
          index: perSession - 1,
          resolved: [],
          hintedQuestionIds: [],
          revision: perSession * 2,
          planned: perSession,
        });
      }
      tx.oncomplete = () => {
        database.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
  });
}

/** Page helpers: action → painted result, long tasks and bytes put per IndexedDB table. */
export function instrument() {
  const state = (window.bench = { long: [], puts: {}, reads: {} });
  new PerformanceObserver((entries) => {
    for (const entry of entries.getEntries()) state.long.push(entry.duration);
  }).observe({ type: 'longtask' });
  const add = IDBObjectStore.prototype.add;
  for (const op of ['add', 'put']) {
    const write = op === 'add' ? add : IDBObjectStore.prototype.put;
    IDBObjectStore.prototype[op] = function (...args) {
      if (state.counting && this.name === 'attempts')
        this.transaction.addEventListener(
          'complete',
          () => {
            state.commit = performance.now() - state.start;
          },
          { once: true },
        );
      return write.apply(this, args);
    };
  }
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, ...rest) {
    if (state.counting)
      state.puts[this.name] = (state.puts[this.name] ?? 0) + JSON.stringify(value).length;
    return put.call(this, value, ...rest);
  };
  for (const prototype of [IDBObjectStore.prototype, IDBIndex.prototype]) {
    const getAll = prototype.getAll;
    prototype.getAll = function (...a) {
      const name = (this.objectStore ?? this).name;
      const request = getAll.apply(this, a);
      request.addEventListener('success', () => {
        if (request.result.length > 50)
          state.reads[name] = (state.reads[name] ?? 0) + request.result.length;
      });
      return request;
    };
  }
  const painted = () =>
    new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  window.benchAct = (find, ready) =>
    new Promise((resolve, reject) => {
      const target = document.querySelector(find);
      if (!target) return reject(new Error(`missing ${find}`));
      const start = performance.now();
      state.start = start;
      const check = async () => {
        // The app's CSP forbids evaluating strings, so the awaited states are named.
        const feedback = !!document.querySelector('.feedback');
        const done =
          ready === 'reveal'
            ? !!document.querySelector('.recall-ratings button:enabled')
            : ready === 'newCard'
              ? !!document.querySelector('.recall-answer') &&
                !document.querySelector('.recall-ratings') &&
                !!document.querySelector('button[data-practice-primary]:enabled')
              : ready === 'newWord'
                ? !!document.querySelector('.discovery-question') &&
                  !!document.querySelector('button[data-practice-primary]:enabled')
                : ready === 'feedback'
                  ? feedback
                  : !feedback && !!document.querySelector('[data-practice-answer]:not(:disabled)');
        if (!done) return;
        observer.disconnect();
        await painted();
        resolve(performance.now() - start);
      };
      const observer = new MutationObserver(() => void check());
      observer.observe(document.body, { childList: true, subtree: true, attributes: true });
      target.click();
      setTimeout(() => reject(new Error(`timeout waiting for ${ready}`)), 30000);
    });
  addEventListener(
    'keydown',
    (event) => {
      if (!state.keys) return;
      // From the operating system event to the frame after React handled it.
      const start = event.timeStamp;
      requestAnimationFrame(() => setTimeout(() => state.keys.push(performance.now() - start), 0));
    },
    true,
  );
}

/** Wait for the values of the IDB requests. A pending promise itself is truthy in
 * Playwright's waitForFunction predicate. A pre-v15 build has no summaries. */
export async function awaitSavedHistory(page) {
  const end = Date.now() + 240000;
  do {
    const ready = await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const open = indexedDB.open('kotoba');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            if (!db.objectStoreNames.contains('derivedState')) {
              db.close();
              return resolve(true);
            }
            const read = db.transaction('derivedState').objectStore('derivedState').getAll();
            read.onerror = () => reject(read.error);
            read.onsuccess = () =>
              resolve(
                ['history', 'sessions'].every((key) =>
                  read.result.some((row) => row.key === key && row.complete && row.counts?.length),
                ),
              );
            db.close();
          };
        }),
    );
    if (ready) return;
    await page.waitForTimeout(1000);
  } while (Date.now() < end);
  throw new Error('History and session summaries did not finish saving in four minutes.');
}
