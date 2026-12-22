import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { AccountLinkDialog, DeleteAccount, SignedOutAccess } from '../src/account/AccountAccess';
import type { AccountClient } from '../src/account/accountFlows';

/** The isolated onboarding components over a synthetic auth client (decision 81). */
type Result = { data?: unknown; error: { status?: number } | null };
const log: string[] = [];
const answers: Record<string, Result> = {};
Object.assign(window, { account: { log, answers } });
const respond =
  (name: string, fallback: Result) =>
  async (argument: unknown): Promise<Result> => {
    log.push(`${name} ${JSON.stringify(argument)}`);
    return answers[name] ?? fallback;
  };
const user = { id: 'owner' };
const client = {
  auth: {
    getSession: respond('getSession', { error: null }),
    resetPasswordForEmail: respond('reset', { error: null }),
    signInWithPassword: respond('signIn', { data: { user }, error: null }),
    signOut: respond('signOut', { error: null }),
    signUp: respond('signUp', { data: { session: null }, error: null }),
    updateUser: respond('updateUser', { error: null }),
    verifyOtp: respond('verify', { data: { user }, error: null }),
  },
  rpc: (name: string, args: unknown) => respond(name, { error: null })(args),
} as unknown as AccountClient;

function Fixture() {
  const [deleted, setDeleted] = useState(false);
  return (
    <main className="stack panel">
      <SignedOutAccess client={client} />
      <AccountLinkDialog client={client} boundOwner="owner" />
      {deleted ? (
        <p>Account deleted.</p>
      ) : (
        <DeleteAccount
          client={client}
          owner="owner"
          email="synthetic@example.test"
          clearDevice={async () => log.push('cleared')}
          onDownload={() => log.push('download')}
          onDeleted={() => setDeleted(true)}
        />
      )}
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
