// Interaction benchmark (issue #22, decision 64): answer feedback, Continue, keystrokes, editor
// typing with a closed and an open preview, history writes and exports, on synthetic libraries.
// Compares several production builds by interleaving their runs, so background load affects each
// alike. Usage: node scripts/measure-interactions.mjs <label>=<checkout> [<label>=<checkout> …]
// Options: --runs=3 --cpu=1,4 --fixture=small,large --samples=5 --questions=50 --out=<name>. Each checkout needs a current dist/.
// Fresh browser profiles and synthetic data only; writes artifacts/interactions.json.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const option = (name, fallback) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const builds = args
  .filter((a) => !a.startsWith('--'))
  .map((a, i) => {
    const [label, dir] = a.split('=');
    return { label, dir: path.resolve(dir || '.'), port: 4260 + i };
  });
const runs = Number(option('runs', '3'));
const cpus = option('cpu', '1,4').split(',').map(Number);
const sizes = {
  history: { words: 5000, sessions: 2500, perSession: 20 },
  small: { words: 100, sessions: 20, perSession: 20 },
  large: { words: 2000, sessions: 600, perSession: 20 },
};
const fixtures = option('fixture', 'small,large').split(',');
const introduction = args.includes('--introduction');
const guided = introduction || args.includes('--guided');
const audit = guided || args.includes('--audit');
const samples = Number(option('samples', '5'));
// Planned questions of the measured session: its saved row grows with them (AUD-03).
const questions = option('questions', '50');

function seed({ words, sessions, perSession, guided, introduction }) {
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
function instrument() {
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
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};
const round = (value) => (value === null ? null : Math.round(value * 10) / 10);

async function measure(browser, build, size, cpu) {
  const phone = audit && cpu > 1;
  const context = await browser.newContext({
    hasTouch: phone,
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
  });
  await context.addInitScript(instrument);
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  const origin = `http://127.0.0.1:${build.port}`;
  const result = {};
  try {
    await page.goto(origin);
    await page.getByRole('button', { name: 'Add starter collection', exact: true }).waitFor();
    await page.evaluate(seed, { ...sizes[size], guided, introduction });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    let start = performance.now();
    await page.goto(origin);
    await page.locator('.learning-hero').waitFor();
    result.openHome = [performance.now() - start];
    const typing = async (locator, text) => {
      await locator.click();
      await page.evaluate(() => (window.bench.keys = []));
      for (const key of text) {
        await page.keyboard.press(key);
        await page.waitForTimeout(30 * cpu);
      }
      return page.evaluate(() => {
        const { keys } = window.bench;
        window.bench.keys = undefined;
        return keys;
      });
    };
    // Practice: typed answers over the whole library.
    const setup = page.getByRole('dialog', { name: 'Custom practice' });
    const details = setup.locator('.setup-exercises-details');
    const checked = setup.locator('.setup-exercises input:checked');
    if (guided) {
      start = performance.now();
      await page.goto(origin + '/packs/bench-pack-0/learn');
    } else {
      await page.goto(`${origin}/practice?activity=custom`);
      await setup.waitFor();
      await details.waitFor();
      if (!(await details.evaluate((node) => node.open))) await details.locator('summary').click();
      await setup.locator('.setup-exercises input').first().waitFor();
      while (await checked.count()) await checked.first().uncheck();
      await setup.getByLabel('Type the meaning', { exact: true }).check();
      await setup.getByLabel('Choose exercises adaptively').uncheck();
      await setup.getByLabel('Question count').fill(questions);
      start = performance.now();
      await setup.getByRole('button', { name: 'Start practice' }).click();
    }
    if (introduction) {
      await page.locator('.discovery-question').waitFor();
      result.resume = [performance.now() - start];
      result.reveal = [];
      result.rate = [];
      await page.waitForTimeout(500 * cpu);
      for (let i = 0; i < Math.min(9, samples); i++) {
        result.reveal.push(
          await page.evaluate(() =>
            window.benchAct('button[data-practice-primary]:enabled', 'reveal'),
          ),
        );
        await page.waitForTimeout(200 * cpu);
        result.rate.push(
          await page.evaluate(() => window.benchAct('.recall-ratings button:enabled', 'newWord')),
        );
        await page.waitForTimeout(300 * cpu);
      }
      return result;
    }
    const answer = page.locator('[data-practice-answer]');
    await answer.waitFor();
    result.generate = [performance.now() - start];
    result.committed = [];
    result.answerKey = await typing(answer, 'abcdefgh');
    result.feedback = [];
    result.next = [];
    result.answerLong = [];
    for (let i = 0; i < samples; i++) {
      await answer.fill('synthetic response');
      await page.waitForTimeout(200);
      await page.evaluate(() =>
        Object.assign(window.bench, { long: [], puts: {}, reads: {}, counting: true }),
      );
      result.feedback.push(
        await page.evaluate(() =>
          window.benchAct('button[type=submit][data-practice-primary]', 'feedback'),
        ),
      );
      await page.waitForTimeout(400 * cpu);
      const { long, puts, reads } = await page.evaluate(() => {
        window.bench.counting = false;
        return structuredClone({ ...window.bench, keys: undefined });
      });
      result.committed.push(await page.evaluate(() => window.bench.commit));
      result.answerLong.push(Math.max(0, ...long));
      result.answerBytes = puts;
      result.answerReads = reads;
      result.next.push(
        await page.evaluate(() =>
          window.benchAct('button[data-practice-primary]:enabled', 'question'),
        ),
      );
      await page.waitForTimeout(150 * cpu);
    }
    if (guided) return result;
    if (audit) {
      result.heap = [];
      result.results = [];
      const finish = async () => {
        await page.getByRole('button', { name: 'Finish session', exact: true }).click();
        const confirm = page.locator('.confirm-dialog .dialog-actions > .btn').last();
        await confirm.waitFor();
        start = performance.now();
        await confirm.click();
        await page.locator('.session-results').waitFor();
        result.results.push(performance.now() - start);
        await cdp.send('HeapProfiler.collectGarbage');
        result.heap.push((await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576);
      };
      await finish();
      for (let n = 0; n < 2; n++) {
        start = performance.now();
        await page.locator('.session-results [data-practice-primary]').click();
        await answer.waitFor();
        result.generate.push(performance.now() - start);
        await answer.fill('test');
        await page.evaluate(() =>
          window.benchAct('button[type=submit][data-practice-primary]', 'feedback'),
        );
        await finish();
      }
      start = performance.now();
      await page.goto(origin + '/packs/bench-pack-0/overview');
      await page.locator('.preparation-list').first().waitFor();
      result.overview = [performance.now() - start];
    }
    // Word editor from Vocabulary: typing with the preview closed, then open.
    await page.goto(`${origin}/vocabulary`);
    await page.locator('tbody tr').first().waitFor();
    const search = page.getByLabel('Search vocabulary', { exact: true });
    result.searchKey = await typing(search, 'meaning');
    await search.fill('');
    await page.waitForTimeout(300 * cpu);
    start = performance.now();
    await page
      .locator('tbody')
      .getByRole('button', { name: /^Edit / })
      .first()
      .click();
    const editor = page.getByRole('dialog');
    const reading = editor.getByLabel('Reading', { exact: true });
    await reading.waitFor();
    result.editor = [performance.now() - start];
    result.editorKeyClosed = await typing(reading, 'abcdefgh');
    await editor.getByRole('button', { name: 'Preview', exact: true }).click();
    await page.waitForTimeout(500 * cpu);
    if (!phone) result.editorKeyOpen = await typing(reading, 'abcdefgh');
    if (audit) {
      await page.goto(origin + '/packs?import=pack');
      const input = page.getByLabel('Import file', { exact: true });
      await input.waitFor({ state: 'attached' });
      start = performance.now();
      await input.setInputFiles(
        ['犬,いぬ,dog', '水,みず,water'].map((t, i) => ({
          name: i + '.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(t),
        })),
      );
      const submit = page.getByRole('button', { name: 'Import 2 files' });
      await submit.waitFor();
      result.preview = [performance.now() - start];
      start = performance.now();
      await submit.click();
      await page.getByText('Imported', { exact: true }).first().waitFor();
      result.batch = [performance.now() - start];
      await page.goto(origin + '/practice?activity=custom');
      await details.locator('summary').click();
      while (await checked.count()) await checked.first().uncheck();
      await setup.getByLabel('Matching pairs', { exact: true }).check();
      await setup.getByLabel('Choose exercises adaptively').uncheck();
      await setup.getByRole('button', { name: 'Start practice' }).click();
      const left = page.locator('.japanese-card:enabled');
      await left.first().waitFor();
      result.pair = [];
      for (let n = 0; n < 3 && (await left.count()) > 1; n++) {
        await left.first().click();
        const right = page.locator('.match-card:not(.japanese-card):enabled').first();
        await right.waitFor();
        start = performance.now();
        await right.evaluate((node) => node.click());
        await page.locator('.japanese-card:enabled:not(.selected)').first().waitFor();
        await page.locator('.japanese-card.selected').waitFor({ state: 'hidden' });
        result.pair.push(performance.now() - start);
      }
      return result;
    }
    const download = async (button) => {
      await button.waitFor();
      await page.waitForTimeout(300 * cpu);
      await page.evaluate(() => (window.bench.long = []));
      const started = performance.now();
      const event = page.waitForEvent('download');
      await button.click();
      await event;
      const elapsed = performance.now() - started;
      await page.waitForTimeout(200);
      return [elapsed, await page.evaluate(() => Math.max(0, ...window.bench.long))];
    };
    await page.goto(`${origin}/vocabulary`);
    await page.locator('tbody tr').first().waitFor();
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const [xlsx, xlsxLong] = await download(
      page.getByRole('dialog').getByRole('button', { name: /XLSX/ }).first(),
    );
    result.xlsx = [xlsx];
    result.xlsxLong = [xlsxLong];
    await page.goto(`${origin}/settings?section=data`);
    const [backup, backupLong] = await download(
      page.getByRole('button', { name: 'Download backup', exact: true }),
    );
    result.backup = [backup];
    result.backupLong = [backupLong];
  } catch (error) {
    console.error(page.url(), (await page.locator('body').innerText()).slice(-800));
    throw error;
  } finally {
    await context.close();
  }
  return result;
}

const servers = builds.map((build) =>
  spawn('node', ['scripts/serve.mjs'], {
    cwd: build.dir,
    env: { ...process.env, KOTOBA_TEST_PORT: String(build.port) },
    stdio: 'ignore',
  }),
);
// A failure must not leave a server behind: the next run would silently measure its build.
process.on('exit', () => servers.forEach((server) => server.kill()));
for (const server of servers)
  server.on('exit', (code) => {
    if (code) throw new Error('A benchmark server could not start (port in use?).');
  });
await new Promise((resolve) => setTimeout(resolve, 1000));
const browser = await chromium.launch({
  args: ['--mute-audio'],
  executablePath: process.env.KOTOBA_TEST_CHROMIUM,
});
const report = { browser: browser.version(), runs, samples, questions, load: [], results: [] };
try {
  for (const size of fixtures)
    for (const cpu of cpus) {
      const collected = new Map(builds.map(({ label }) => [label, []]));
      for (let run = 0; run < runs; run++)
        for (const build of run % 2 ? [...builds].reverse() : builds) {
          report.load.push(round(loadavg()[0]));
          collected.get(build.label).push(await measure(browser, build, size, cpu));
        }
      for (const [label, rows] of collected) {
        const row = { fixture: size, cpu, label };
        for (const key of Object.keys(rows[0]))
          row[key] = Array.isArray(rows[0][key])
            ? round(median(rows.flatMap((r) => r[key])))
            : rows.at(-1)[key];
        if (audit) row.raw = rows;
        report.results.push(row);
        console.log(JSON.stringify({ ...row, raw: undefined }));
      }
    }
} finally {
  await browser.close();
  for (const server of servers) server.kill();
}
await mkdir('artifacts', { recursive: true });
await writeFile(
  `artifacts/interactions${option('out', '') ? `-${option('out', '')}` : ''}.json`,
  JSON.stringify(report, null, 2),
);
console.log(`load average (1 min) before runs: ${report.load.join(', ')}`);
