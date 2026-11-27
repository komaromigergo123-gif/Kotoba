import { createContext, useContext, useState, type ReactNode } from 'react';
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
interface Data {
  words: Word[];
  packs: Pack[];
  examples: Example[];
  sessions: Session[];
  attempts: Attempt[];
  settings: Settings;
  ready: boolean;
  run: <T>(work: () => Promise<T>) => Promise<T | undefined>;
  notify: (message: string) => void;
}
const Context = createContext<Data | null>(null);
export function AppProvider({ children }: { children: ReactNode }) {
  const data = useLiveQuery(async () => {
    const [words, packs, examples, sessions, attempts, settings] = await Promise.all([
      db.words.toArray(),
      db.packs.toArray(),
      db.examples.toArray(),
      db.sessions.toArray(),
      db.attempts.toArray(),
      db.settings.get('user'),
    ]);
    return { words, packs, examples, sessions, attempts, settings: settings ?? defaultSettings };
  }, []);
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
        words: [],
        packs: [],
        examples: [],
        sessions: [],
        attempts: [],
        settings: defaultSettings,
        ...data,
        ready: !!data,
        run,
        notify,
      }}
    >
      {children}
      {message && (
        <div className="toast" role="status">
          <span>{message}</span>
          <button aria-label="Dismiss notification" onClick={() => setMessage('')}>
            ×
          </button>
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
