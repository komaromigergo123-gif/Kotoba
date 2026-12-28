import { createContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { cloud } from './client';
import { readSyncState } from './engine';
import { AccountLinkDialog } from '../account/AccountAccess';
import { accountAccessEnabled } from '../account/accountFlows';
import { clearTabNotes } from './leaveDevice';
import { SyncSettings } from './SyncSettings';

export const LibraryOwner = createContext('local');

/** Cached learning data remains associated with its original account. */
export function AccountBoundary({ children }: { children: ReactNode }) {
  const binding = useLiveQuery(async () => (await readSyncState()) ?? null, []);
  const [identity, setIdentity] = useState<string | null | undefined>(cloud ? undefined : null);
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const change = () => setOnline(navigator.onLine);
    window.addEventListener('online', change);
    window.addEventListener('offline', change);
    return () => {
      window.removeEventListener('online', change);
      window.removeEventListener('offline', change);
    };
  }, []);
  useEffect(() => {
    if (!cloud) return;
    const {
      data: { subscription },
    } = cloud.auth.onAuthStateChange((_event, session) => setIdentity(session?.user.id ?? null));
    void cloud.auth.getSession().then(({ data }) => setIdentity(data.session?.user.id ?? null));
    return () => subscription.unsubscribe();
  }, []);
  // Another tab signed out and removed the library: this tab's unsaved notes belong to it too.
  const bound = useRef(false);
  useEffect(() => {
    if (binding === null && bound.current) clearTabNotes();
    if (binding !== undefined) bound.current = !!binding;
  }, [binding]);
  children = (
    <LibraryOwner.Provider value={binding?.owner || 'local'}>{children}</LibraryOwner.Provider>
  );
  if (cloud && accountAccessEnabled && binding !== undefined)
    children = (
      <>
        <AccountLinkDialog client={cloud} boundOwner={binding?.owner} />
        {children}
      </>
    );
  if (!cloud || binding === null) return children;
  const client = cloud;
  // Offline use is device-local; an explicit logout clears the bound data first.
  if (binding && !online && (!identity || identity === binding.owner)) return children;
  if (binding === undefined || identity === undefined) return <p>Opening account…</p>;
  if (identity !== binding.owner)
    return (
      <main className="main stack">
        <p>Sign into the account connected to this device to open its library.</p>
        {identity && (
          <button
            onClick={() => {
              const signOut = async () => {
                if ((await client.auth.getSession()).data.session?.user.id === identity)
                  await client.auth.signOut({ scope: 'local' });
              };
              void (navigator.locks ? navigator.locks.request('kotoba-sync', signOut) : signOut());
            }}
          >
            Sign out of the other account
          </button>
        )}
        <SyncSettings locked />
      </main>
    );
  return children;
}
