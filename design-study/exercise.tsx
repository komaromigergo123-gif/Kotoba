import { usePhoneFooter } from '../src/practice/ExerciseFooter';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  Eye,
  History,
  PenLine,
  Undo2,
  X,
  Delete,
  Info,
  Volume2,
} from 'lucide-react';
import { JapaneseInput, finalizeKana } from '../src/components/JapaneseInput';
import { activities } from './catalog';
import {
  advance,
  undo,
  distractors,
  expected,
  normalize,
  recovery,
  packs,
  skill,
  type Attempt,
  type Outcome,
} from './study';
import { Bar, Modal, Speak, useStudy } from './shared';
import { HistoryList } from './pages';

let audio: AudioContext | undefined;
function tick(ok: boolean) {
  try {
    audio ??= new AudioContext();
    const osc = audio.createOscillator(),
      amp = audio.createGain();
    osc.frequency.value = ok ? 660 : 245;
    const now = audio.currentTime;
    amp.gain.setValueAtTime(0.055, now);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);
    osc.connect(amp);
    amp.connect(audio.destination);
    osc.start();
    osc.stop(now + 0.1);
  } catch {
    /* Optional feedback. */
  }
}

function Typed({ english, submit }: { english: boolean; submit: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [value, set] = useState('');
  const [convert, auto] = useState(true);
  useEffect(() => {
    const viewport = window.visualViewport;
    function expose() {
      if (document.activeElement === ref.current) ref.current?.scrollIntoView({ block: 'nearest' });
    }
    viewport?.addEventListener('resize', expose);
    return () => viewport?.removeEventListener('resize', expose);
  }, []);
  const kana = !english && convert;
  const label = english ? 'Answer in English' : 'Answer in kana';
  useLayoutEffect(() => {
    if (matchMedia('(pointer:fine)').matches) ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <form
      id="answer"
      className={'typing ' + (english ? 'english' : 'kana')}
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) submit(finalizeKana(value, kana));
      }}
    >
      <label htmlFor="response">{label}</label>
      <JapaneseInput
        id="response"
        name="answer"
        inputRef={ref}
        enabled={kana}
        showToggle={!english}
        onToggle={() => auto(!convert)}
        value={value}
        onValueChange={set}
        lang={english ? 'en' : 'ja'}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="done"
        required
        onFocus={(e) => {
          if (innerHeight < 600) e.currentTarget.scrollIntoView({ block: 'nearest' });
        }}
        placeholder={english ? 'Type a meaning' : convert ? 'かな  /  romaji' : 'かな'}
      />
    </form>
  );
}

function Recovery({ n, name }: { n: number; name: string }) {
  return (
    <span className="recovery">
      <i>
        {[1, 2, 3].map((x) => (
          <b className={x <= n ? 'filled' : ''} key={x} />
        ))}
      </i>
      {name} · {n === 3 ? 'Recovered' : n + '/3'}
    </span>
  );
}
export function Exercise() {
  const phone = usePhoneFooter();
  const { session, update, sessionPack: pack, go, page, d, list, edit, p } = useStudy();
  const { queue, log, pending } = session;
  const q = queue[log.length];
  const { kind: k, id } = q;
  const w = list[id];
  const typed = k === 'reading' || k === 'meaning' || k === 'sentence';
  const sentence = k === 'sentence' || k === 'choice';
  const self = k === 'intro' || k === 'flash';
  const english = k === 'en' || k === 'build';
  const match = k === 'match';
  const [modal, open] = useState('');
  const [shown, flip] = useState(false);
  const [reading, read] = useState(false);
  const [assisted, help] = useState(false);
  const [tiles, pick] = useState<number[]>([]);
  const [left, select] = useState<number>();
  const [pairs, pair] = useState<number[]>([]);
  const [miss, mistake] = useState('');
  const [round, bump] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (page !== 'exercise') open('');
  }, [page]);
  const done = !!pending || shown;
  const n = log.length + 1;
  const options = distractors(q, packs[pack].ids);
  const board = [...w.jp, ...'持車定終門駅風道']
    .slice(0, Math.max(w.jp.length + 2, 8))
    .map((tile, i) => ({ tile, key: (i * 5 + id + 3) % 13 }))
    .sort((a, b) => a.key - b.key)
    .map((v) => v.tile);
  const built = tiles.map((i) => board[i]).join('');
  const answer = expected(w, k);
  const level = recovery(pending ? [...log, pending] : log, q);
  function reset() {
    flip(false);
    read(false);
    help(false);
    pick([]);
    select(undefined);
    pair([]);
    mistake('');
    bump((x) => x + 1);
  }
  useLayoutEffect(() => {
    body.current?.scrollTo(0, 0);
  }, [n, round]);
  function record(status: Outcome, value = '') {
    if (pending) return;
    const a: Attempt = { ...q, status, answer: value, snapshot: w, assisted };
    if (p.sound && !self) tick(status === 'Correct');
    if (self) next(a);
    else update({ ...session, pending: a });
  }
  function check(value: string) {
    record(answer.some((a) => normalize(a) === normalize(value)) ? 'Correct' : 'Incorrect', value);
  }
  function next(a = pending) {
    if (!a) return;
    const s = advance(session, a);
    update(s);
    reset();
    if (s.log.length === s.queue.length) go('results');
  }
  function reveal() {
    if (self) flip(true);
    else record('Revealed');
  }
  function back() {
    if (shown) flip(false);
    else {
      update(undo(session));
      reset();
    }
  }
  function tile(i: number) {
    if (!tiles.includes(i)) pick([...tiles, i]);
  }
  function link(i: number) {
    if (left === undefined || pairs.includes(i)) return;
    if (i !== left) {
      mistake(list[left].jp + ' ≠ ' + list[i].en[0]);
      select(undefined);
      return;
    }
    pair([...pairs, i]);
    select(undefined);
    if (pairs.length === options.length - 1)
      record(miss ? 'Incorrect' : 'Correct', miss || w.en[0]);
  }
  const choice = (i: number) =>
    k === 'en' ? list[i].jp : k === 'choice' ? list[i].form : list[i].en[0];
  function respond(i: number) {
    if (!done) record(i === id ? 'Correct' : 'Incorrect', choice(i));
  }
  const focusRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (done && matchMedia('(pointer:fine)').matches)
      focusRef.current?.focus({ preventScroll: true });
  }, [done]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        page !== 'exercise' ||
        document.querySelector('dialog[open]') ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.repeat ||
        e.defaultPrevented
      )
        return;
      const input = e.target instanceof HTMLInputElement;
      const letter = e.key.toLowerCase();
      if (e.altKey && letter === 'z' && (done || log.length)) {
        e.preventDefault();
        back();
        return;
      }
      if (e.altKey && letter === 'r' && !done) {
        e.preventDefault();
        reveal();
        return;
      }
      if (e.altKey && letter === 'p') {
        e.preventDefault();
        body.current?.querySelector<HTMLButtonElement>('.audio button')?.click();
        return;
      }
      if (input || e.altKey || e.ctrlKey || e.metaKey) return;
      if ((e.key === 'Enter' || e.key === ' ') && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        if (pending) next();
        else if (self && !shown) flip(true);
        else if (k === 'build' && built) check(built);
        else if (typed) document.getElementById('response')?.focus();
        return;
      }
      const i = Number(e.key) - 1;
      if (shown && [0, 2].includes(i)) {
        record(
          i === 2
            ? k === 'intro'
              ? 'Familiar'
              : 'Correct'
            : k === 'intro'
              ? 'Studied'
              : 'Incorrect',
        );
        return;
      }
      if (done) return;
      if (k === 'build' && e.key === 'Backspace') {
        e.preventDefault();
        pick(tiles.slice(0, -1));
      }
      if (k === 'build' && board[i]) tile(i);
      else if (['en', 'ja', 'choice'].includes(k) && options[i] !== undefined) respond(options[i]);
      else if (match) {
        const pos = 'asdf'.indexOf(letter);
        if (options[i] !== undefined && !pairs.includes(options[i])) select(options[i]);
        if (pos >= 0) link(options[(pos + 2) % 4]);
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const editControls = (
    <div className="editControls">
      <button onClick={() => edit(id)}>
        <PenLine />
        Edit word
      </button>
      {sentence && <button onClick={() => edit(id, true)}>Edit sentence</button>}
    </div>
  );
  const correction = pending?.status === 'Incorrect';
  const prompt = match ? null : sentence ? (
    <div className="sentence">
      <span lang="ja">
        {w.line.split(w.form)[0]}
        <mark>{done ? w.form : '　　　'}</mark>
        {w.line.slice(w.line.indexOf(w.form) + w.form.length)}
      </span>
      {done && <Speak text={w.line} />}
      <p>{w.translation}</p>
    </div>
  ) : english ? (
    <div className="sense">
      <div>{w.en[w.sense]}</div>
      {p.hints && w.hints[w.sense] && <p>{w.hints[w.sense]}</p>}
      {w.conflict && w.sense === 0 && (
        <small>
          <Info />
          Not <span lang="ja">{w.conflict}</span>
        </small>
      )}
    </div>
  ) : (
    <div className="term">
      <div className="glyph">
        <span lang="ja" data-long={w.jp.length > 3}>
          {reading || done ? (
            <ruby>
              {w.jp}
              <rt>{w.kana}</rt>
            </ruby>
          ) : (
            w.jp
          )}
        </span>
        {k !== 'reading' || done ? <Speak text={w.kana} /> : null}
      </div>
      {!done && ['ja', 'meaning'].includes(k) && (
        <button
          className="reading"
          aria-pressed={reading}
          onClick={() => {
            help(true);
            read(!reading);
          }}
        >
          {reading ? 'Hide reading' : 'Show reading'}
        </button>
      )}
    </div>
  );
  const promptBlock = <div className="prompt">{prompt}</div>;
  function feedback() {
    return (
      <section
        role="status"
        className={
          'feedback ' + (correction ? 'wrong' : pending?.status === 'Correct' ? 'right' : 'neutral')
        }
      >
        {pending && (
          <div className="row verdict">
            {correction ? <X /> : pending.status === 'Correct' ? <Check /> : <Eye />}
            {pending.status}
            {!q.retry && correction && <small>Retry queued</small>}
          </div>
        )}
        {correction && pending?.answer && (
          <p className="miss">
            Your answer · <s>{pending.answer}</s>
          </p>
        )}
        <div className="definition">
          {(english || sentence) && (
            <span lang="ja">
              {w.jp} · {w.kana}
              <Speak text={w.kana} />
            </span>
          )}
          <strong>{w.en.join(' / ')}</strong>
        </div>
        {!sentence && (
          <div className="example">
            <div lang="ja">
              {w.line}
              <Speak text={w.line} />
            </div>
            <p>{w.translation}</p>
          </div>
        )}
        {sentence && (
          <p>
            In context ·{' '}
            <span lang="ja">
              {w.form}（{w.sound}）
            </span>
          </p>
        )}
        {match && (
          <div>
            {options.map((i) => (
              <div key={i}>
                {list[i].jp} · {list[i].en[0]}
              </div>
            ))}
          </div>
        )}
        {editControls}
      </section>
    );
  }
  function answerArea(): ReactNode {
    if (done) return feedback();
    if (typed) return <Typed key={round} english={k === 'meaning'} submit={check} />;
    if (self)
      return (
        <p className="recall">
          {k === 'intro' ? 'Reveal the meaning and reading.' : 'Recall the meaning and reading.'}
        </p>
      );
    if (k === 'build')
      return (
        <div className="building">
          <div className="row assembled">
            <span lang="ja">{built || '　'}</span>
            <button
              className="icon"
              aria-label="Remove last tile"
              disabled={!tiles.length}
              onClick={() => pick(tiles.slice(0, -1))}
            >
              <Delete />
            </button>
          </div>
          <div className="tiles">
            {board.map((v, i) => (
              <button key={i} lang="ja" onClick={() => tile(i)} disabled={tiles.includes(i)}>
                {v}
                <kbd>{i + 1}</kbd>
              </button>
            ))}
          </div>
        </div>
      );
    if (match)
      return (
        <div className="pairBoard">
          {options.map((i, j) => {
            const b = options[(j + 2) % 4];
            return (
              <div key={i}>
                <button
                  lang="ja"
                  aria-pressed={i === left}
                  disabled={pairs.includes(i)}
                  onClick={() => select(i === left ? undefined : i)}
                >
                  {list[i].jp}
                  {pairs.includes(i) && <Check />}
                </button>
                <button disabled={pairs.includes(b)} onClick={() => link(b)}>
                  {list[b].en[0]}
                  {pairs.includes(b) && <Check />}
                </button>
              </div>
            );
          })}
          <small className="bad" role="status">
            {miss}
          </small>
        </div>
      );
    return (
      <div className="choices">
        {options.map((i, j) => (
          <button key={i} onClick={() => respond(i)}>
            <kbd>{j + 1}</kbd>
            <span lang={k === 'ja' ? 'en' : 'ja'}>{choice(i)}</span>
          </button>
        ))}
      </div>
    );
  }
  const primary = pending ? (
    <button ref={focusRef} className="primary" onClick={() => next()}>
      Continue <ArrowRight />
      <kbd>Enter</kbd>
    </button>
  ) : self ? (
    shown ? (
      <div className="ratings">
        <button
          className="secondary"
          onClick={() => record(k === 'intro' ? 'Studied' : 'Incorrect')}
        >
          <kbd>1</kbd>
          {k === 'intro' ? 'Unfamiliar' : 'Didn’t know'}
        </button>
        <button className="primary" onClick={() => record(k === 'intro' ? 'Familiar' : 'Correct')}>
          <kbd>3</kbd>
          {k === 'intro' ? 'Already familiar' : 'Knew it'}
        </button>
      </div>
    ) : (
      <button className="primary" onClick={reveal}>
        Reveal answer<kbd>Enter</kbd>
      </button>
    )
  ) : typed ? (
    <button type="submit" form="answer" className="primary">
      Check answer<kbd>Enter</kbd>
    </button>
  ) : k === 'build' ? (
    <button className="primary" disabled={!built} onClick={() => check(built)}>
      Check answer <kbd>Enter</kbd>
    </button>
  ) : null;
  const footer = (
    <footer className="responses">
      {primary}
      {!done && !self && (
        <button className="reveal plain" onClick={reveal}>
          <Eye />
          Reveal answer <kbd>Alt R</kbd>
        </button>
      )}
      <div className="row">
        <button onClick={back} disabled={!done && !log.length}>
          <Undo2 />
          Undo<kbd>Alt Z</kbd>
        </button>
        <button onClick={() => open('finish')}>Finish session</button>
      </div>
    </footer>
  );
  return (
    <main className="session">
      <div className="stage">
        <header className="sessionHead">
          <div className="row">
            <button aria-label="Save and exit" title="Save and exit" onClick={() => go('home')}>
              <ChevronLeft />
              <span>{packs[pack].name}</span>
            </button>
            <button
              className={d === 'D' ? 'logButton' : 'icon'}
              aria-label="Session history"
              onClick={() => open('log')}
            >
              {d === 'D' && <span>Log</span>}
              <History />
            </button>
          </div>
          <div className="row task">
            <h1>{activities[k]}</h1>
            {q.retry && <small>Retry</small>}
            <span className="counter">
              {n} / {queue.length}
            </span>
          </div>
          <Bar name="Question position" value={n} total={queue.length} />
          {d === 'D' && (
            <button className="tape" aria-label="Open session timeline" onClick={() => open('log')}>
              {queue.map((_, i) => (
                <i key={i} data-status={log[i]?.status || (i === n - 1 ? 'current' : 'future')} />
              ))}
            </button>
          )}
        </header>
        <div ref={body} className="scroll">
          <div
            className={'workspace ' + (match ? 'matching' : '') + ' ' + (done ? 'answered' : '')}
          >
            <div className="meta">{level !== null && <Recovery n={level} name={skill[k]} />}</div>
            {match ? (
              <div className="matchIntro">Pair each word with its meaning.</div>
            ) : (
              promptBlock
            )}
            <div className="response">{answerArea()}</div>
            <div className="deskActions">{!phone && footer}</div>
          </div>
        </div>
        <div className="phoneActions">{phone && footer}</div>
      </div>
      {d === 'D' && (
        <aside className="replay">
          <div className="row">
            <h3>Session log</h3>
            <History />
          </div>
          <HistoryList compact items={log.filter((a) => a.id !== q.id)} />
          <button className="line" onClick={() => open('log')}>
            <Volume2 />
            Review answers
          </button>
        </aside>
      )}
      {modal === 'log' && (
        <Modal title="Session history" close={() => open('')}>
          <HistoryList items={log} />
        </Modal>
      )}
      {modal === 'finish' && (
        <Modal title="Finish session?" close={() => open('')}>
          <p>Keep the answers so far and see your results.</p>
          <div className="actions">
            <button onClick={() => open('')}>Cancel</button>
            <button
              className="primary"
              onClick={() => {
                if (pending) update(advance(session, pending));
                go('results');
              }}
            >
              Finish session
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
