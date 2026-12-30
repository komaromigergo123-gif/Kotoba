import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  House,
  Layers,
  BookOpen,
  ChartNoAxesColumn,
  Settings2,
  Gamepad2,
  Ellipsis,
  AudioLines,
} from 'lucide-react';
import { activities, initial, isExercise, type Route, type Screen } from './catalog';
import { example, expected, words, type Session, type Word } from './study';
import { Appearance, loadPrefs, colors, type Preferences } from './appearance';
import { Context, Modal, type Model } from './shared';
import { Pages, Editor } from './pages';
import { Exercise } from './exercise';
import './styles.css';
import './practice.css';
import './directions.css';

const origin = initial();
const links = [
  ['home', 'Home', House],
  ['practice', 'Practice', Gamepad2],
  ['library', 'Vocabulary', BookOpen],
  ['packs', 'Packs', Layers],
  ['stats', 'Statistics', ChartNoAxesColumn],
  ['appearance', 'Appearance', Settings2],
] as const;
function Navigation({ page, d, go }: Model) {
  const [more, setMore] = useState(false);
  const current =
    page === 'overview'
      ? 'packs'
      : page === 'exercise' || page === 'results'
        ? 'practice'
        : page === 'history'
          ? 'stats'
          : page;
  return (
    <header className="navigation">
      <button className="brand" onClick={() => go('home')}>
        <span lang="ja">{d === 'D' ? <AudioLines /> : '言'}</span>
        {d === 'B' ? 'kotoba' : 'Kotoba'}
        {d === 'B' && <i />}
      </button>
      <nav>
        {links.map(([id, label, Icon]) => (
          <button
            key={id}
            onClick={() => go(id)}
            aria-current={current === id ? 'page' : undefined}
          >
            <Icon />
            <span>{label}</span>
          </button>
        ))}
        <button className="more" onClick={() => setMore(true)}>
          <Ellipsis />
          More
        </button>
      </nav>
      {more && (
        <Modal title="More" close={() => setMore(false)}>
          {links.slice(4).map(([id, label, Icon]) => (
            <button
              className="line"
              key={id}
              onClick={() => {
                setMore(false);
                go(id);
              }}
            >
              <Icon />
              {label}
            </button>
          ))}
        </Modal>
      )}
    </header>
  );
}
function scenario({ kind, screen }: Route, list: Word[]) {
  if (screen === 'correct' || screen === 'incorrect') kind = 'meaning';
  const s = example(kind, ['history', 'results'].includes(screen));
  if (screen === 'correct' || screen === 'incorrect') {
    const q = s.queue[s.log.length];
    const w = list[q.id];
    s.pending = {
      ...q,
      snapshot: w,
      status: screen === 'correct' ? 'Correct' : 'Incorrect',
      answer: screen === 'correct' ? expected(w, kind)[0] : 'platform',
    };
  }
  return s;
}
function pageFor(screen: Screen) {
  return screen === 'edit' ? 'library' : isExercise(screen) ? 'exercise' : screen;
}
function App() {
  const [d, design] = useState(origin.design);
  const [page, go] = useState<Screen>(pageFor(origin.screen));
  const [pack, choose] = useState(0);
  const [sessionPack, scope] = useState(0);
  const [list, setList] = useState(words);
  const [session, update] = useState<Session>(() => scenario(origin, words));
  const [active, running] = useState(isExercise(origin.screen));
  const [draft, editor] = useState<{ id: number; sentence?: boolean } | null>(
    origin.screen === 'edit' ? { id: 4 } : null,
  );
  const [prefs, setPrefs] = useState(() => ({
    A: loadPrefs('A'),
    B: loadPrefs('B'),
    C: loadPrefs('C'),
    D: loadPrefs('D'),
  }));
  const [revision, newSample] = useState(0);
  const [systemDark, setSystem] = useState(() => matchMedia('(prefers-color-scheme:dark)').matches);
  const q = session.queue[session.log.length];
  const shown: Screen = draft
    ? 'edit'
    : page === 'exercise' && session.pending?.status === 'Correct'
      ? 'correct'
      : page === 'exercise' && session.pending?.status === 'Incorrect'
        ? 'incorrect'
        : page;
  const kind = q?.kind || 'ja';
  const p = prefs[d];
  function patch(values: Partial<Preferences>) {
    const next = { ...p, ...values };
    setPrefs({ ...prefs, [d]: next });
    try {
      sessionStorage.setItem('study26-' + d, JSON.stringify(next));
    } catch {
      /* In-memory preview remains available. */
    }
  }
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme:dark)');
    const apply = () => setSystem(query.matches);
    function resize() {
      const view = window.visualViewport;
      document.documentElement.style.setProperty('--vh', (view?.height || innerHeight) + 'px');
      document.documentElement.style.setProperty('--offset', (view?.offsetTop || 0) + 'px');
    }
    resize();
    window.visualViewport?.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('scroll', resize);
    query.addEventListener('change', apply);
    return () => {
      query.removeEventListener('change', apply);
      window.visualViewport?.removeEventListener('resize', resize);
      window.visualViewport?.removeEventListener('scroll', resize);
    };
  }, []);
  useEffect(() => {
    if (parent !== window)
      parent.postMessage(
        { cat: p.cat, route: { design: d, screen: shown, kind } },
        location.origin,
      );
    document.title = (page === 'exercise' ? activities[kind] : 'Kotoba') + ' · ' + d;
  }, [d, shown, kind, page, p.cat]);
  useEffect(() => {
    function receive(e: MessageEvent) {
      if (e.origin !== location.origin || e.source !== parent || !e.data?.change) return;
      const v: Partial<Route> & { cat?: boolean } = e.data.change;
      if (typeof v.cat === 'boolean') patch({ cat: v.cat });
      if (v.design) design(v.design);
      if (v.screen) {
        editor(v.screen === 'edit' ? { id: 4 } : null);
        if (isExercise(v.screen) || v.screen === 'results' || v.screen === 'history') {
          choose(0);
          scope(0);
          running(isExercise(v.screen));
          update(scenario({ design: d, kind: v.kind || kind, screen: v.screen }, list));
          newSample((x) => x + 1);
        }
        go(pageFor(v.screen));
      }
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [d, kind, list, prefs]);
  const resume = () => {
    running(true);
    go('exercise');
  };
  const model: Model = {
    d,
    p,
    patch,
    page,
    sessionPack,
    go: (s) => {
      if (s === 'results') running(false);
      go(s);
    },
    pack,
    choose,
    list,
    session,
    update,
    active,
    resume,
    begin: (s, index) => {
      choose(index);
      scope(index);
      update(s);
      newSample((x) => x + 1);
      resume();
    },
    edit: (id, sentence) => editor({ id, sentence }),
    save: (id, w) => {
      setList(list.map((old, i) => (i === id ? w : old)));
      editor(null);
    },
  };
  const { style } = colors(p, systemDark);
  return (
    <Context.Provider value={model}>
      <div
        className={'app ' + d + (page === 'exercise' ? ' studying' : '')}
        data-motion={p.motion}
        style={style}
      >
        <Navigation {...model} />
        <div className="activePane" hidden={page !== 'exercise'}>
          {(page === 'exercise' || active) && q && <Exercise key={revision} />}
        </div>
        {page !== 'exercise' && (
          <main key={page} className={'page ' + page}>
            <div className="wrap">
              {page === 'appearance' ? (
                <>
                  <h1>Appearance</h1>
                  <Appearance {...{ p, d, patch, systemDark }} />
                </>
              ) : (
                <Pages />
              )}
            </div>
          </main>
        )}
        {draft && <Editor {...draft} close={() => editor(null)} />}
      </div>
    </Context.Provider>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
