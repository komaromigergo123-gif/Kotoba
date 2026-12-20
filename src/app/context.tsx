import { IconButton } from '../components/ui';
import {
  createContext,
  useContext,
  useState,
  useMemo,
  useEffect,
  useCallback,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import {
  defaultSettings,
  type Word,
  type Pack,
  type Example,
  type Session,
  type Settings,
} from '../domain/models';
import {
  emptyHistory,
  observeAttemptHistory,
  type AttemptHistory,
} from '../analytics/attemptHistory';
import { timed } from './startup';
import {
  activeExclusions,
  practiceLibrary,
  readExclusions,
  type Exclusion,
} from '../vocabulary/exclusionRows';
import { noCredits, readCredits } from '../progression/credit';
interface Data {
  words: Word[];
  /** Pack exclusions in effect (D38). */
  exclusions: Exclusion[];
  /** The library for library-wide practice: without words excluded from all their packs. */
  practiceWords: Word[];
  /** Words with introduction familiarity credit (D39). */
  credits: ReadonlySet<string>;
  packs: Pack[];
  examples: Example[];
  sessions: Session[];
  settings: Settings;
  ready: boolean;
  run: <T>(work: () => Promise<T>) => Promise<T | undefined>;
  notify: (message: string) => void;
}
const Context = createContext<Data | null>(null);

function historyStore() {
  let history: AttemptHistory | undefined;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: () => history,
    publish(next: AttemptHistory) {
      history = next;
      for (const listener of listeners) listener();
    },
  };
}
const HistoryContext = createContext<ReturnType<typeof historyStore> | null>(null);
const noHistory = () => emptyHistory;

export function useAttemptHistory(enabled = true) {
  const store = useContext(HistoryContext);
  if (!store) throw new Error('Missing app provider');
  return useSyncExternalStore(store.subscribe, enabled ? store.get : noHistory) ?? emptyHistory;
}

export function useWordMetrics(wordId: string) {
  const store = useContext(HistoryContext);
  if (!store) throw new Error('Missing app provider');
  return useSyncExternalStore(store.subscribe, () => store.get()?.metrics.get(wordId));
}

export function AppProvider({ children }: { children: ReactNode }) {
  const words = useLiveQuery(() => timed('words-query', () => db.words.toArray()), []);
  const packs = useLiveQuery(() => timed('packs-query', () => db.packs.toArray()), []);
  const examples = useLiveQuery(() => timed('examples-query', () => db.examples.toArray()), []);
  const sessions = useLiveQuery(() => timed('sessions-query', () => db.sessions.toArray()), []);
  const settings = useLiveQuery(async () => (await db.settings.get('user')) ?? defaultSettings, []);
  const exclusionRows = useLiveQuery(() => readExclusions(db.metadata), []);
  const credits = useLiveQuery(() => readCredits(db.metadata), []);
  const exclusions = useMemo(
    () =>
      activeExclusions(exclusionRows ?? [], words ?? [], new Set((packs ?? []).map((p) => p.id))),
    [exclusionRows, words, packs],
  );
  const [history] = useState(historyStore);
  const [historyError, setHistoryError] = useState<{ error: unknown }>();
  useEffect(
    () => observeAttemptHistory(db, history.publish, (error) => setHistoryError({ error })),
    [history],
  );
  const historyReady = useSyncExternalStore(history.subscribe, () => !!history.get());
  const [message, setMessage] = useState('');
  const run = useCallback(async <T,>(work: () => Promise<T>) => {
    try {
      return await work();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
      return undefined;
    }
  }, []);
  const data = useMemo(
    () => ({
      words: words ?? [],
      exclusions,
      practiceWords: practiceLibrary(words ?? [], exclusions),
      credits: credits ?? noCredits,
      packs: packs ?? [],
      examples: examples ?? [],
      sessions: sessions ?? [],
      settings: settings ?? defaultSettings,
      ready: !!(
        words &&
        packs &&
        examples &&
        sessions &&
        historyReady &&
        settings &&
        exclusionRows &&
        credits
      ),
      run,
      notify: setMessage,
    }),
    [
      words,
      exclusions,
      exclusionRows,
      credits,
      packs,
      examples,
      sessions,
      historyReady,
      settings,
      run,
    ],
  );
  if (historyError) throw historyError.error;
  return (
    <Context.Provider value={data}>
      <HistoryContext.Provider value={history}>{children}</HistoryContext.Provider>
      {message && (
        <div className="toast" role="status">
          <span>{message}</span>
          <IconButton
            tooltip="Dismiss notification"
            aria-label="Dismiss notification"
            onClick={() => setMessage('')}
          >
            ×
          </IconButton>
        </div>
      )}
    </Context.Provider>
  );
}
export function useApp() {
  const data = useContext(Context);
  if (!data) throw new Error('Missing app provider');
  return data;
}
