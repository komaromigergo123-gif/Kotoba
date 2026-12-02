import { IconButton } from '../components/ui';
import { createContext, useContext, useState, useMemo, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import {
  defaultSettings,
  type Word,
  type Pack,
  type Example,
  type Session,
  type Attempt,
  type Settings,
} from '../domain/models';
import { metricsByWord, groupAttempts } from '../analytics/metrics';
import { timed } from './startup';
interface Data {
  words: Word[];
  packs: Pack[];
  examples: Example[];
  sessions: Session[];
  attempts: Attempt[];
  settings: Settings;
  metrics: ReturnType<typeof metricsByWord>;
  attemptsByWord: Map<string, Attempt[]>;
  attemptsBySession: Map<string, Attempt[]>;
  ready: boolean;
  run: <T>(work: () => Promise<T>) => Promise<T | undefined>;
  notify: (message: string) => void;
}
const Context = createContext<Data | null>(null);
export function AppProvider({ children }: { children: ReactNode }) {
  const words = useLiveQuery(() => timed('words-query', () => db.words.toArray()), []);
  const packs = useLiveQuery(() => timed('packs-query', () => db.packs.toArray()), []);
  const examples = useLiveQuery(() => timed('examples-query', () => db.examples.toArray()), []);
  const sessions = useLiveQuery(() => timed('sessions-query', () => db.sessions.toArray()), []);
  const attempts = useLiveQuery(() => timed('attempts-query', () => db.attempts.toArray()), []);
  const settings = useLiveQuery(async () => (await db.settings.get('user')) ?? defaultSettings, []);
  const metrics = useMemo(
    () => (attempts ? timed('analytics', () => metricsByWord(attempts)) : new Map()),
    [attempts],
  );
  const attemptsByWord = useMemo(() => groupAttempts(attempts ?? []), [attempts]);
  const attemptsBySession = useMemo(() => groupAttempts(attempts ?? [], 'sessionId'), [attempts]);
  const [message, setMessage] = useState('');
  const notify = (m: string) => setMessage(m);
  async function run<T>(work: () => Promise<T>) {
    try {
      return await work();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
      return undefined;
    }
  }
  return (
    <Context.Provider
      value={{
        words: words ?? [],
        packs: packs ?? [],
        examples: examples ?? [],
        sessions: sessions ?? [],
        attempts: attempts ?? [],
        settings: settings ?? defaultSettings,
        metrics,
        attemptsByWord,
        attemptsBySession,
        ready: !!(words && packs && examples && sessions && attempts && settings),
        run,
        notify,
      }}
    >
      {children}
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
