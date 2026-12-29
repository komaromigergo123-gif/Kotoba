import { IconButton } from '../components/ui';
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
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
  type Settings,
} from '../domain/models';
import {
  emptyHistory,
  observeAttemptHistory,
  type AttemptHistory,
} from '../analytics/attemptHistory';
import { createHistorySaver, createSessionSaver } from '../analytics/savedHistory';
import type { SavedSession } from '../domain/savedSession';
import { observeSessions } from '../analytics/savedSessions';
import type { Table } from 'dexie';
import { observeRows, type Row } from '../db/tableObserver';
import {
  activeExclusions,
  practiceLibrary,
  readExclusions,
  type Exclusion,
} from '../vocabulary/exclusionRows';
import { noCredits, readCredits } from '../progression/credit';
import { noDismissals, readDismissals, type Dismissals } from '../progression/dismissals';
import { wordMetrics } from '../analytics/metrics';
interface Data {
  words: Word[];
  /** Pack exclusions in effect (D38). */
  exclusions: Exclusion[];
  /** The library for library-wide practice: without words excluded from all their packs. */
  practiceWords: Word[];
  /** Words with introduction familiarity credit (D39). */
  credits: ReadonlySet<string>;
  /** Difficulty reasons the learner dismissed (D49); already applied to every metric. */
  dismissals: Dismissals;
  packs: Pack[];
  examples: Example[];
  /** Ongoing sessions whole, ended ones as outlines; their results read them whole (v0.17.7). */
  sessions: SavedSession[];
  settings: Settings;
  ready: boolean;
  run: <T>(work: () => Promise<T>) => Promise<T | undefined>;
  /**
   * A global notification (v0.16.6): success closes itself after a few seconds; warnings and
   * errors stay until dismissed or replaced. Failures thrown inside `run` are errors.
   */
  notify: (message: string, tone?: NoticeTone) => void;
}
export type NoticeTone = 'success' | 'warning' | 'error';
/** How long a success notification stays (v0.16.6). */
export const SUCCESS_NOTICE_MS = 3000;
type Notice = { id: number; text: string; tone: NoticeTone };
const noticeIcons = { success: CheckCircle2, warning: AlertTriangle, error: XCircle };
const noticeNames = { success: 'Success', warning: 'Warning', error: 'Error' };
const Context = createContext<Data | null>(null);

function historyStore() {
  let recorded: AttemptHistory | undefined;
  let dismissals: Dismissals | undefined;
  let history: AttemptHistory | undefined;
  const listeners = new Set<() => void>();
  /** Only the few words with a dismissed reason are measured again. */
  function apply() {
    if (!recorded || !dismissals) return;
    const { attemptsByWord } = recorded;
    history = recorded.withMetrics(
      new Map(
        [...dismissals].flatMap(([id, skills]) => {
          const attempts = attemptsByWord.get(id);
          return attempts ? [[id, wordMetrics(attempts, skills)] as const] : [];
        }),
      ),
    );
    for (const listener of listeners) listener();
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: () => history,
    publish(next: AttemptHistory) {
      recorded = next;
      apply();
    },
    dismiss(next: Dismissals) {
      dismissals = next;
      apply();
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

/** A table's rows, updated incrementally after every commit in any tab; undefined until read. */
function useRows<T extends Row>(table: Table<T, string>) {
  const [state, setState] = useState<{ rows?: T[]; error?: unknown }>({});
  useEffect(
    () =>
      observeRows(
        table,
        (rows) => setState({ rows }),
        (error) => setState({ error: error ?? new Error('The library could not be read.') }),
      ),
    [table],
  );
  if (state.error) throw state.error;
  return state.rows;
}

/** Every session, kept current like the other tables and saved for the next start (v0.17.7). */
function useSessions() {
  const [state, setState] = useState<{ rows?: SavedSession[]; error?: unknown }>({});
  useEffect(() => {
    const saver = createSessionSaver(db);
    const stop = observeSessions(
      db,
      (rows, seq, from) => {
        saver.take(rows, seq, from);
        setState({ rows });
      },
      (error) => setState({ error: error ?? new Error('The library could not be read.') }),
    );
    const release = saveWhenHidden(saver);
    return () => {
      release();
      stop();
      saver.stop();
    };
  }, []);
  if (state.error) throw state.error;
  return state.rows;
}
/** A page that is put away saves what it derived, so the next start needs less. */
function saveWhenHidden(saver: { flush: () => Promise<void> }) {
  const hidden = () => {
    if (document.visibilityState === 'hidden') void saver.flush();
  };
  document.addEventListener('visibilitychange', hidden);
  return () => document.removeEventListener('visibilitychange', hidden);
}

export function AppProvider({ children }: { children: ReactNode }) {
  // Kept current by row (v0.17.0): an answer rereads its own session, not the whole library.
  const words = useRows(db.words);
  const packs = useRows(db.packs);
  const examples = useRows(db.examples);
  const sessions = useSessions();
  const settings = useLiveQuery(async () => (await db.settings.get('user')) ?? defaultSettings, []);
  const exclusionRows = useLiveQuery(() => readExclusions(db.metadata), []);
  const credits = useLiveQuery(() => readCredits(db.metadata), []);
  const dismissals = useLiveQuery(() => readDismissals(db.metadata), []);
  const exclusions = useMemo(
    () =>
      activeExclusions(exclusionRows ?? [], words ?? [], new Set((packs ?? []).map((p) => p.id))),
    [exclusionRows, words, packs],
  );
  const [history] = useState(historyStore);
  const [historyError, setHistoryError] = useState<{ error: unknown }>();
  useEffect(() => {
    const saver = createHistorySaver(db);
    const stop = observeAttemptHistory(
      db,
      (next, seq, from) => {
        saver.take(next, seq, from);
        history.publish(next);
      },
      (error) => setHistoryError({ error }),
    );
    const release = saveWhenHidden(saver);
    return () => {
      release();
      stop();
      saver.stop();
    };
  }, [history]);
  useEffect(() => {
    if (dismissals) history.dismiss(dismissals);
  }, [history, dismissals]);
  const historyReady = useSyncExternalStore(history.subscribe, () => !!history.get());
  const [notice, setNotice] = useState<Notice>();
  // Each notice has its own identity, so a repeated message restarts its timer and an earlier
  // timer can never dismiss a newer notice.
  const notify = useCallback((text: string, tone: NoticeTone = 'success') => {
    setNotice((previous) => ({ id: (previous?.id ?? 0) + 1, text, tone }));
  }, []);
  const run = useCallback(
    async <T,>(work: () => Promise<T>) => {
      try {
        return await work();
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Something went wrong. Please try again.', 'error');
        return undefined;
      }
    },
    [notify],
  );
  const practiceWords = useMemo(
    () => practiceLibrary(words ?? [], exclusions),
    [words, exclusions],
  );
  const data = useMemo(
    () => ({
      words: words ?? [],
      exclusions,
      practiceWords,
      credits: credits ?? noCredits,
      dismissals: dismissals ?? noDismissals,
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
      notify,
    }),
    [
      words,
      practiceWords,
      exclusions,
      exclusionRows,
      credits,
      dismissals,
      packs,
      examples,
      sessions,
      historyReady,
      settings,
      run,
      notify,
    ],
  );
  const dismiss = useCallback(
    (id: number) => setNotice((current) => (current?.id === id ? undefined : current)),
    [],
  );
  if (historyError) throw historyError.error;
  return (
    <Context.Provider value={data}>
      <HistoryContext.Provider value={history}>{children}</HistoryContext.Provider>
      {notice && <Toast key={notice.id} notice={notice} onDismiss={dismiss} />}
    </Context.Provider>
  );
}
export function useApp() {
  const data = useContext(Context);
  if (!data) throw new Error('Missing app provider');
  return data;
}

/**
 * One notification (v0.16.6): tinted by tone with an icon and a spoken tone name, so the tone
 * never depends on color alone. A success closes itself unless the pointer or focus is on it.
 */
function Toast({ notice, onDismiss }: { notice: Notice; onDismiss: (id: number) => void }) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (notice.tone !== 'success' || held) return;
    const timer = setTimeout(() => onDismiss(notice.id), SUCCESS_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, held, onDismiss]);
  const Icon = noticeIcons[notice.tone];
  return (
    <div
      className="toast"
      data-tone={notice.tone}
      role={notice.tone === 'success' ? 'status' : 'alert'}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <Icon size={18} aria-hidden="true" className="toast-icon" />
      <span className="sr-only">{noticeNames[notice.tone]}:</span>
      <span>{notice.text}</span>
      <IconButton
        tooltip="Dismiss notification"
        aria-label="Dismiss notification"
        onClick={() => onDismiss(notice.id)}
      >
        ×
      </IconButton>
    </div>
  );
}
