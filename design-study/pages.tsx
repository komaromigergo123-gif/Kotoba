import { useEffect, useState } from 'react';
import {
  ArrowRight,
  ChevronRight,
  ChevronLeft,
  Check,
  X,
  Search,
  Play,
  History,
  PenLine,
  Eye,
} from 'lucide-react';
import { Bar, Modal, Speak, useStudy } from './shared';
import { activities, kinds, type Kind } from './catalog';
import { example, packs, skill, start, recovery, type Attempt, type Word } from './study';
import { Cat, Train } from './illustrations';

const exampleHistory = example('ja', true).log;
function Today() {
  const { go } = useStudy();
  return (
    <div className="today box">
      <button className="row link" onClick={() => go('stats')}>
        Today
        <ChevronRight />
      </button>
      <dl>
        {[
          ['18m', 'Study time'],
          ['24', 'Words'],
          ['3', 'Sessions'],
        ].map(([value, name]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
function PackMark({ index }: { index: number }) {
  return (
    <span lang="ja" className={'cover cover' + index}>
      {packs[index].title}
    </span>
  );
}
function PackList({ small = false }: { small?: boolean }) {
  const { d, go, choose, begin } = useStudy();
  return (
    <div className={small ? 'smallList' : 'packList'}>
      {packs.map(({ name, ids, source, progress }, index) => {
        function open() {
          choose(index);
          go('overview');
        }
        return (
          <article key={name} className="pack">
            <button className="packName" onClick={open}>
              <PackMark index={index} />
              <span>
                <b>{name}</b>
                <small>
                  {source} · {ids.length} words
                </small>
              </span>
              {(small || d === 'B') && <ChevronRight />}
            </button>
            {!small && (
              <>
                <div className="meter">
                  <div className="row">
                    <small>Preparation</small>
                    <span>{progress}%</span>
                  </div>
                  <Bar value={progress} name={name} />
                </div>
                <div className="row">
                  <button onClick={open}>Overview</button>
                  <button
                    className="secondary"
                    onClick={() => {
                      begin(start(index), index);
                    }}
                  >
                    {progress ? 'Practice' : 'Start learning'}
                    <ArrowRight />
                  </button>
                </div>
              </>
            )}
          </article>
        );
      })}
    </div>
  );
}
function Home() {
  const { d, go, p, list, choose, begin, active, resume, session, sessionPack: pack } = useStudy();
  const index = active ? pack : 0;
  const current = packs[index];
  const next = () => {
    if (active) resume();
    else {
      begin(start(0), 0);
    }
  };
  const action = (
    <button className="primary" onClick={next}>
      {active ? 'Resume session' : 'Continue learning'}
      {d === 'B' ? <kbd>Enter</kbd> : <ArrowRight />}
    </button>
  );
  const overview = (
    <button
      className="plain"
      onClick={() => {
        choose(index);
        go('overview');
      }}
    >
      Overview
      <ChevronRight />
    </button>
  );
  const status = active
    ? 'Question ' + (session.log.length + 1) + ' of ' + session.queue.length
    : current.ids.length + ' words · ' + current.progress + '% prepared';
  const [recent, select] = useState(0);
  const w = list[current.ids[recent]];
  const cat = p.cat && <Cat />;
  useEffect(() => {
    function enter(e: KeyboardEvent) {
      if (d === 'B' && e.key === 'Enter' && !e.repeat && e.target === document.body) next();
    }
    window.addEventListener('keydown', enter);
    return () => window.removeEventListener('keydown', enter);
  });
  if (d === 'A')
    return (
      <>
        <h1>Home</h1>
        <div className="aHome">
          <section className="box continuing">
            <div className="eyebrow">{active ? 'In progress' : 'Continue learning'}</div>
            <div className="heroIdentity">
              <PackMark index={index} />
              <div>
                <h2>{current.name}</h2>
                <p>
                  {current.source} · {current.ids.length} words
                </p>
              </div>
            </div>
            <div className="meter">
              <div className="row">
                <small>{active ? 'Session' : 'Pack preparation'}</small>
                <span>
                  {active
                    ? session.log.length + ' / ' + session.queue.length
                    : current.progress + '%'}
                </span>
              </div>
              <Bar
                value={active ? session.log.length : current.progress}
                total={active ? session.queue.length : 100}
                name="Preparation"
              />
            </div>
            <div className="actions">
              {action}
              {overview}
            </div>
            {cat}
          </section>
          <Today />
        </div>
        <div className="row subheading">
          <h2>Recent vocabulary</h2>
          <button className="plain" onClick={() => go('library')}>
            Vocabulary <ArrowRight />
          </button>
        </div>
        <WordList ids={[0, 1, 3]} />
      </>
    );
  if (d === 'B')
    return (
      <div className="focusHome">
        <button className="plain" onClick={() => go('packs')}>
          {current.name} <ChevronRight />
        </button>
        <div className="focusTerm">
          <button
            className="icon"
            aria-label="Previous word"
            onClick={() => select((recent + 9) % 10)}
          >
            <ChevronLeft />
          </button>
          <div>
            <div lang="ja">
              <ruby>
                {w.jp}
                <rt>{w.kana}</rt>
              </ruby>
            </div>
            <Speak text={w.kana} />
          </div>
          <button className="icon" aria-label="Next word" onClick={() => select((recent + 1) % 10)}>
            <ChevronRight />
          </button>
        </div>
        <p>{w.en.join(' / ')}</p>
        {cat}
        <div className="actions">
          {action}
          <button onClick={() => go('practice')}>Choose exercises</button>
        </div>
        <div className="row track">
          <span>{status}</span>
          {overview}
        </div>
        <Today />
      </div>
    );
  if (d === 'C')
    return (
      <div className="paperHome">
        <div className="row paperTitle">
          <h1>Study desk</h1>
          <span>今日</span>
        </div>
        <div className="paperColumns">
          <section className="book">
            <div className="eyebrow">{active ? 'Resume' : 'Current pack'}</div>
            <h2>{current.name}</h2>
            <p>{status}</p>
            <div className="quote">
              <div lang="ja">
                {w.line}
                <Speak text={w.line} />
              </div>
              {w.translation}
            </div>
            <div className="actions">
              {action}
              {overview}
            </div>
            {cat}
          </section>
          <div className="shelf">
            <h2>On the shelf</h2>
            <PackList small />
          </div>
        </div>
        <Today />
      </div>
    );
  return (
    <>
      <div className="row">
        <h1>Continue studying</h1>
        {overview}
      </div>
      <div className="playHome">
        <section>
          <div className="still">
            <Train />
            <div lang="ja">
              {w.line}
              <Speak text={w.line} />
            </div>
          </div>
          <div className="row mediaTitle">
            <div>
              <h2>{current.name}</h2>
              <p>{status}</p>
            </div>
            {action}
          </div>
          {cat}
        </section>
        <aside className="transcript">
          <div className="row">
            <h3>Dialogue</h3>
            <span>{recent + 1} / 10</span>
          </div>
          {current.ids.map((id, i) => (
            <button key={id} onClick={() => select(i)} aria-pressed={i === recent}>
              <ChevronRight />
              <span lang="ja">{list[id].line}</span>
            </button>
          ))}
        </aside>
      </div>
      <Today />
    </>
  );
}
function WordList({ ids }: { ids: number[] }) {
  const { list, edit, session, d, page } = useStudy();
  const sorted =
    d === 'C' && page === 'library'
      ? [...ids].sort((a, b) => list[a].kana.localeCompare(list[b].kana, 'ja'))
      : ids;
  return (
    <div className="words">
      {sorted.map((id, i) => {
        const w = list[id];
        const level = recovery(session.log, { kind: id === 1 ? 'reading' : 'ja', id });
        return (
          <div key={id}>
            {d === 'C' && page === 'library' && w.kana[0] !== list[sorted[i - 1]]?.kana[0] && (
              <h3 className="kanaIndex" lang="ja">
                {w.kana[0]}
              </h3>
            )}
            <div className="word">
              <div className="wordTitle">
                <Speak text={d === 'D' ? w.line : w.kana} />
                <button lang="ja" onClick={() => edit(id)}>
                  {w.jp}
                  <small>{[w.kana, w.alt].filter(Boolean).join('・')}</small>
                </button>
              </div>
              <div className="gloss">
                {w.en.join(' / ')}
                {d === 'D' && <p lang="ja">{w.line}</p>}
              </div>
              <small className={level !== null && level < 3 ? 'flag' : ''}>
                {level !== null && level < 3
                  ? (id === 1 ? 'Reading' : 'Recognition') + ' · ' + level + '/3'
                  : ['Learning', 'Strong', 'Familiar', 'New'][id % 4]}
              </small>
              <button className="icon" aria-label={'Edit ' + w.jp} onClick={() => edit(id)}>
                <PenLine />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
function Library({ overview = false }: { overview?: boolean }) {
  const { go, list, pack } = useStudy();
  const [search, query] = useState('');
  const [scope, filter] = useState(overview ? pack : -1);
  const { name, progress } = packs[pack];
  const ids = (scope === -1 ? list.map((_, i) => i) : packs[scope].ids).filter((i) =>
    [list[i].jp, list[i].kana, list[i].alt, ...list[i].en]
      .join(' ')
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  return (
    <>
      {overview ? (
        <>
          <button className="plain" onClick={() => go('packs')}>
            <ChevronLeft />
            Packs
          </button>
          <h1>{name}</h1>
          <div className="summary box">
            <PackMark index={pack} />
            <div>
              <div className="row">
                <h3>Group 1 · Preparation</h3>
                <b>{progress}%</b>
              </div>
              <Bar value={progress} name="Pack preparation" />
              <small>10 words · {progress ? 'In practice' : 'Introduction'}</small>
            </div>
          </div>
        </>
      ) : (
        <h1>Vocabulary</h1>
      )}
      <div className="search">
        <label>
          <Search />
          <input
            aria-label="Search vocabulary"
            placeholder="Search words, readings or meanings"
            type="search"
            value={search}
            onChange={(e) => query(e.target.value)}
          />
        </label>
        {!overview && (
          <select aria-label="Pack" value={scope} onChange={(e) => filter(Number(e.target.value))}>
            <option value="-1">All packs</option>
            {packs.map((v, i) => (
              <option key={i} value={i}>
                {v.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <p>
        {ids.length} {ids.length === 1 ? 'word' : 'words'}
      </p>
      <WordList ids={ids} />
      {!ids.length && (
        <button
          onClick={() => {
            query('');
            filter(overview ? pack : -1);
          }}
        >
          Clear filters
        </button>
      )}
    </>
  );
}
function Practice() {
  const { pack, begin } = useStudy();
  const [scope, choose] = useState(pack);
  const [count, length] = useState(10);
  const [selected, set] = useState<Kind[]>(kinds);
  return (
    <>
      <h1>Practice</h1>
      <div className="setup">
        <div className="box">
          <label>
            Pack
            <select value={scope} onChange={(e) => choose(+e.target.value)}>
              {packs.map((x, i) => (
                <option key={i} value={i}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <h3>Questions</h3>
          <div className="seg">
            {[5, 10, 20].map((n) => (
              <button key={n} onClick={() => length(n)} aria-pressed={count === n}>
                {n}
              </button>
            ))}
          </div>
          <button
            className="primary start"
            disabled={!selected.length}
            onClick={() => begin(start(scope, count, selected), scope)}
          >
            Start practice <Play />
          </button>
        </div>
        <section className="checks">
          <div className="row">
            <h3>Exercises · {selected.length}</h3>
            <button
              className="plain"
              onClick={() => set(selected.length === kinds.length ? [] : kinds)}
            >
              {selected.length === kinds.length ? 'Clear all' : 'Select all'}
            </button>
          </div>
          {!selected.length && <p role="status">Choose at least one exercise.</p>}
          {kinds.map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={selected.includes(k)}
                onChange={() =>
                  set(selected.includes(k) ? selected.filter((v) => v !== k) : [...selected, k])
                }
              />
              {activities[k]}
            </label>
          ))}
        </section>
      </div>
    </>
  );
}
export function HistoryList({ items, compact = false }: { items: Attempt[]; compact?: boolean }) {
  return (
    <div className={'records ' + (compact ? 'compact' : '')}>
      {[...items].reverse().map((a, i) => {
        const w = a.snapshot,
          bad = ['Incorrect', 'Revealed'].includes(a.status);
        return (
          <article key={i}>
            <div className="row">
              <span lang="ja">
                {w.jp} <small>{w.kana}</small>
              </span>
              <Speak text={w.kana} />
              <strong className={bad ? 'bad' : 'good'}>{a.status}</strong>
            </div>
            <p>{compact ? w.line : activities[a.kind] + (a.retry ? ' · Retry' : '')}</p>
            {!compact && (
              <>
                <div>
                  {a.answer && bad && (
                    <>
                      Your answer · <s>{a.answer}</s>
                      <br />
                    </>
                  )}
                  {w.en.join(' / ')}
                </div>
                <p lang="ja">
                  {w.line}
                  <Speak text={w.line} />
                </p>
              </>
            )}
          </article>
        );
      })}
      {!items.length && <p>No answers yet.</p>}
    </div>
  );
}
function Results() {
  const { go, session, p, begin, sessionPack: pack } = useStudy();
  const log = session.log;
  const scored = log.filter((a) => a.kind !== 'intro');
  const wrong = scored.filter((a) => a.status !== 'Correct');
  const correct = scored.length - wrong.length;
  return (
    <>
      <h1>Session results</h1>
      <div className="box result">
        <div className="row">
          <div>
            <span className="eyebrow">{packs[pack].name}</span>
            <div className="score">
              {scored.length ? Math.round((correct / scored.length) * 100) + '%' : '—'}
            </div>
            <p>
              {correct} of {scored.length} scored answers correct
            </p>
          </div>
          {p.cat && <Cat />}
        </div>
        <Bar name="Accuracy" value={correct} total={scored.length || 1} />
        <div className="actions">
          <button className="primary" onClick={() => begin(start(pack), pack)}>
            New session
            <ArrowRight />
          </button>
          <button onClick={() => go('history')}>
            <History />
            Exercise history
          </button>
        </div>
      </div>
      <div className="row subheading">
        <h2>Review · {wrong.length}</h2>
        {wrong.length > 0 && (
          <button
            className="plain"
            onClick={() =>
              begin({ queue: wrong.map(({ kind, id }) => ({ kind, id })), log: [] }, pack)
            }
          >
            Practice mistakes
          </button>
        )}
      </div>
      {wrong.length > 0 && <HistoryList items={wrong} compact />}
    </>
  );
}
function Stats() {
  const { go } = useStudy();
  const [week, range] = useState(0);
  const data = week ? [12, 21, 0, 9, 22, 10, 18] : [18, 12, 25, 8, 14, 0, 18];
  return (
    <>
      <h1>Statistics</h1>
      <div className="metrics">
        <section className="box">
          <h2>{data.reduce((a, b) => a + b)} min</h2>
          <div className="row">
            <small>Study time</small>
            <select aria-label="Period" value={week} onChange={(e) => range(+e.target.value)}>
              <option value="0">This week</option>
              <option value="1">Last week</option>
            </select>
          </div>
          <div className="chart">
            {data.map((n, i) => (
              <div key={i}>
                <small>{n}</small>
                <i style={{ height: n * 5 + 1 }} />
                <small>{'MTWTFSS'[i]}</small>
              </div>
            ))}
          </div>
        </section>
        <section>
          <h2>By skill</h2>
          {(['ja', 'meaning', 'reading', 'build', 'choice', 'sentence'] as Kind[]).map((k, i) => {
            const n = ([94, 80, 74, 68, 88, 62][i] - (week ? 6 : 0)) / 2;
            return (
              <div className="skill" key={k}>
                <div className="row">
                  <span>{skill[k]}</span>
                  <small>{n} / 50</small>
                </div>
                <Bar value={n} total={50} name={skill[k]} />
              </div>
            );
          })}
        </section>
      </div>
      <button className="line" onClick={() => go('history')}>
        <History />
        Exercise history
        <ChevronRight />
      </button>
    </>
  );
}
export function Pages() {
  const { page, session, go } = useStudy();
  switch (page) {
    case 'home':
      return <Home />;
    case 'practice':
      return <Practice />;
    case 'packs':
      return (
        <>
          <h1>Packs</h1>
          <PackList />
        </>
      );
    case 'library':
      return <Library />;
    case 'overview':
      return <Library overview />;
    case 'stats':
      return <Stats />;
    case 'history':
      return (
        <>
          <button className="plain" onClick={() => go('stats')}>
            <ChevronLeft />
            Statistics
          </button>
          <h1>Exercise history</h1>
          <HistoryList items={session.log.length ? session.log : exampleHistory} />
        </>
      );
    default:
      return <Results />;
  }
}
export function Editor({
  id,
  sentence = false,
  close,
}: {
  id: number;
  sentence?: boolean;
  close: () => void;
}) {
  const { list, save } = useStudy();
  const [w, set] = useState(list[id]);
  const [hint, expand] = useState(w.hints.findIndex(Boolean));
  const [discard, ask] = useState(false);
  const dirty = w !== list[id];
  const cancel = () => (dirty ? ask(true) : close());
  function field(key: keyof Omit<Word, 'en' | 'hints' | 'sense'>, name: string) {
    return (
      <label>
        {name}
        <input
          required={key !== 'alt'}
          value={w[key] || ''}
          onChange={(e) => set({ ...w, [key]: e.target.value })}
        />
      </label>
    );
  }
  const valid =
    w.jp.trim() &&
    w.kana.trim() &&
    w.en.every((x) => x.trim()) &&
    w.line.includes(w.form) &&
    w.form.trim() &&
    w.sound.trim() &&
    w.translation.trim();
  return (
    <Modal title={sentence ? 'Edit sentence' : 'Edit word'} close={cancel}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) save(id, w);
        }}
      >
        {!sentence && (
          <>
            <div className="fields">
              {field('jp', 'Japanese')}
              {field('kana', 'Reading')}
            </div>
            {w.alt && field('alt', 'Other reading')}
            {w.en.map((m, i) => (
              <div key={i}>
                <label>
                  {i ? 'Other meaning' : 'English meaning'}
                  <input
                    value={m}
                    required
                    onChange={(e) =>
                      set({ ...w, en: w.en.map((v, j) => (j === i ? e.target.value : v)) })
                    }
                  />
                </label>
                <div className="row senseActions">
                  <button
                    type="button"
                    className="plain"
                    aria-expanded={hint === i}
                    onClick={() => expand(hint === i ? -1 : i)}
                  >
                    {hint === i ? 'Hide hint' : w.hints[i] ? 'Edit hint' : '+ Prompt hint'}
                  </button>
                  {w.en.length > 1 && (
                    <button
                      type="button"
                      aria-pressed={w.sense === i}
                      onClick={() => set({ ...w, sense: i })}
                    >
                      {w.sense === i ? 'Current prompt' : 'Use as prompt'}
                    </button>
                  )}
                </div>
                {hint === i && (
                  <label>
                    Prompt hint for “{m}”
                    <input
                      maxLength={100}
                      value={w.hints[i]}
                      onChange={(e) =>
                        set({ ...w, hints: w.hints.map((h, j) => (i === j ? e.target.value : h)) })
                      }
                    />
                  </label>
                )}
              </div>
            ))}
          </>
        )}
        <h3>Example sentence</h3>
        {field('line', 'Sentence')}
        {field('translation', 'Translation')}
        <div className="fields">
          {field('form', 'Answer in context')}
          {field('sound', 'Kana')}
        </div>
        <div className="editPreview">
          <Eye />{' '}
          {!sentence && (
            <strong>
              {w.en[w.sense]} {w.hints[w.sense]}
            </strong>
          )}{' '}
          <span lang="ja">{w.line.replace(w.form, '＿＿')}</span>
        </div>
        {!valid && (
          <p className="bad">
            Fill in the word and sentence. Include the exact answer in the example.
          </p>
        )}
        <div className="actions">
          <button type="button" onClick={cancel}>
            Cancel
          </button>
          <button className="primary" disabled={!valid}>
            <Check />
            Save changes
          </button>
        </div>
      </form>
      {discard && (
        <Modal title="Discard changes?" close={() => ask(false)}>
          <div className="actions">
            <button onClick={() => ask(false)}>Keep editing</button>
            <button onClick={close}>
              <X />
              Discard
            </button>
          </div>
        </Modal>
      )}
    </Modal>
  );
}
