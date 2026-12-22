import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Dialog, Field } from '../components/ui';
import {
  completeRecovery,
  createInvitedAccount,
  deleteAccount,
  DELETE_CONFIRMATION,
  MIN_PASSWORD,
  openAccountLink,
  readAccountLink,
  requestPasswordReset,
  type AccountClient,
  type AccountLink,
} from './accountFlows';

/** A form that runs one action at a time and says what happened (decision 81, not released). */
function AccountForm({
  action,
  submit,
  destructive,
  disabled,
  children,
}: {
  action: () => Promise<unknown>;
  submit: string;
  destructive?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  async function run(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      await action();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Something went wrong. Nothing changed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="stack" onSubmit={(event) => void run(event)}>
      {children}
      {problem && <p role="alert">{problem}</p>}
      <div className="settings-actions">
        <Button
          type="submit"
          variant={destructive ? 'destructive' : 'default'}
          disabled={busy || disabled}
        >
          {submit}
        </Button>
      </div>
    </form>
  );
}
function Password({
  label,
  value,
  onChange,
  current,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  current?: boolean;
}) {
  return (
    <Field label={label}>
      <input
        type="password"
        required
        minLength={current ? undefined : MIN_PASSWORD}
        autoComplete={current ? 'current-password' : 'new-password'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

/** Forgot password and Create account with an invitation, for a signed-out device. */
export function SignedOutAccess({ client }: { client: AccountClient }) {
  const [view, setView] = useState<'reset' | 'invited'>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const open = (next: 'reset' | 'invited') => {
    setMessage('');
    setPassword('');
    setView(next);
  };
  const address = (
    <Field label="Email">
      <input
        type="email"
        required
        autoComplete="username"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
    </Field>
  );
  return (
    <div className="settings-actions">
      <Button variant="ghost" onClick={() => open('reset')}>
        Forgot password?
      </Button>
      <Button variant="ghost" onClick={() => open('invited')}>
        I have an invitation
      </Button>
      <Dialog
        open={!!view}
        onOpenChange={(value) => !value && setView(undefined)}
        title={view === 'invited' ? 'Create your account' : 'Reset your password'}
      >
        {message ? (
          <p role="status">{message}</p>
        ) : view === 'invited' ? (
          <AccountForm
            submit="Create account"
            action={async () => {
              const result = await createInvitedAccount(client, email, password);
              setPassword('');
              setMessage(
                result === 'signed-in'
                  ? 'Your account is ready.'
                  : 'Open the link in the email we sent to finish creating your account.',
              );
            }}
          >
            <p>Use the email address that was invited.</p>
            {address}
            <Password label="New password" value={password} onChange={setPassword} />
          </AccountForm>
        ) : (
          <AccountForm
            submit="Send link"
            action={async () =>
              setMessage(
                await requestPasswordReset(client, email, location.origin + location.pathname),
              )
            }
          >
            <p>We send a link to choose a new password. Your library is not affected.</p>
            {address}
          </AccountForm>
        )}
      </Dialog>
    </div>
  );
}

/** Finishes a recovery or invitation link that opened Kotoba. */
export function AccountLinkDialog({
  client,
  boundOwner,
  onDone,
}: {
  client: AccountClient;
  boundOwner: string | undefined;
  onDone?: () => void;
}) {
  const [link, setLink] = useState<AccountLink>();
  const [verified, setVerified] = useState(false);
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const read = useRef(false);
  useEffect(() => {
    if (read.current) return;
    read.current = true;
    const { link: found, clean } = readAccountLink(location.href);
    if (!found) return;
    history.replaceState(history.state, '', clean);
    setLink(found);
  }, []);
  const close = () => {
    setLink(undefined);
    onDone?.();
  };
  return (
    <Dialog
      open={!!link}
      onOpenChange={(value) => !value && close()}
      title={link?.type === 'recovery' ? 'Choose a new password' : 'Finish creating your account'}
    >
      {message ? (
        <p role="status">{message}</p>
      ) : !link ? null : link.type === 'signup' ? (
        <AccountForm
          submit="Confirm account"
          action={async () => {
            await openAccountLink(client, link, boundOwner);
            setMessage('Your account is ready. Connect this device in Settings → Account.');
          }}
        >
          <p>Confirm that you want to use this account on this device.</p>
        </AccountForm>
      ) : (
        <AccountForm
          submit="Save password"
          action={async () => {
            if (!verified) {
              await openAccountLink(client, link, boundOwner);
              setVerified(true); // The link works once; a refused password keeps this step done.
            }
            const result = await completeRecovery(client, password);
            setPassword('');
            setMessage(
              result === 'changed'
                ? 'Your password was changed, and other devices were signed out.'
                : 'Your password was changed. Other devices could not be signed out; sign out there yourself.',
            );
          }}
        >
          <Password label="New password" value={password} onChange={setPassword} />
        </AccountForm>
      )}
    </Dialog>
  );
}

/** Delete account, for a signed-in device. */
export function DeleteAccount({
  client,
  owner,
  email,
  clearDevice,
  onDownload,
  onDeleted,
}: {
  client: AccountClient;
  owner: string;
  email: string;
  clearDevice: () => Promise<unknown>;
  onDownload: () => void;
  onDeleted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [typed, setTyped] = useState('');
  return (
    <>
      <Button
        variant="ghost"
        className="danger-text"
        onClick={() => {
          setPassword('');
          setTyped('');
          setOpen(true);
        }}
      >
        Delete account
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title="Delete your account?">
        <AccountForm
          submit="Delete account"
          destructive
          disabled={typed !== DELETE_CONFIRMATION || !password}
          action={async () => {
            await deleteAccount(
              client,
              { owner, email, password, confirmation: typed },
              clearDevice,
            );
            setOpen(false);
            onDeleted();
          }}
        >
          <p className="error">
            This deletes the account, its library and all its progress from the server and from this
            device. Other devices keep only what they already hold. It can’t be undone.
          </p>
          <Button type="button" variant="secondary" onClick={onDownload}>
            Download backup
          </Button>
          <Password label="Your password" value={password} onChange={setPassword} current />
          <Field label={`Type ${DELETE_CONFIRMATION} to confirm`}>
            <input
              autoComplete="off"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          </Field>
        </AccountForm>
      </Dialog>
    </>
  );
}
