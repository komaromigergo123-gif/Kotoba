import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Password recovery, invited accounts and account deletion (v0.17.0, issue #22 decision 81).
 * Built and tested in isolation: Kotoba stays private, so nothing here is reachable in the
 * released application (`accountAccessEnabled`), and it needs the project changes in
 * supabase/pending/20261222130000_private_access_v0170.sql.
 */
export const accountAccessEnabled = import.meta.env.VITE_KOTOBA_ACCOUNT_ACCESS === '1';

export type AccountClient = Pick<SupabaseClient, 'rpc'> & {
  auth: Pick<
    SupabaseClient['auth'],
    | 'getSession'
    | 'resetPasswordForEmail'
    | 'signInWithPassword'
    | 'signOut'
    | 'signUp'
    | 'updateUser'
    | 'verifyOtp'
  >;
};
export const MIN_PASSWORD = 8;
const checkPassword = (password: string) => {
  if (password.length < MIN_PASSWORD)
    throw new Error(`Use a password of at least ${MIN_PASSWORD} characters.`);
};
const failed = (action: string) =>
  new Error(`${action} did not work. Check the connection and try again. Nothing changed.`);

export type AccountLink = { type: 'recovery' | 'signup'; tokenHash: string };
/**
 * Reads an account link and returns the address without its token, which the caller puts in the
 * address bar at once so the token stays out of history, bookmarks and screenshots.
 */
export function readAccountLink(href: string): { link?: AccountLink; clean: string } {
  const url = new URL(href);
  const type = url.searchParams.get('account');
  const tokenHash = url.searchParams.get('token_hash');
  for (const name of ['account', 'token_hash']) url.searchParams.delete(name);
  const link =
    (type === 'recovery' || type === 'signup') && tokenHash && /^[\w-]{16,256}$/.test(tokenHash)
      ? { type: type as AccountLink['type'], tokenHash }
      : undefined;
  return { link, clean: url.href };
}

/** The answer is the same whether or not the address has an account. */
export async function requestPasswordReset(client: AccountClient, email: string, returnTo: string) {
  const { error } = await client.auth.resetPasswordForEmail(email.trim(), { redirectTo: returnTo });
  // A refusal for an unknown address must look like success; only a lost connection is reported.
  if (error && !error.status) throw failed('Sending the email');
  return 'If this address has an account, an email with a link is on its way.';
}

/** Creating an account works only for an invited address; the server decides. */
export async function createInvitedAccount(client: AccountClient, email: string, password: string) {
  checkPassword(password);
  const { data, error } = await client.auth.signUp({ email: email.trim(), password });
  if (error)
    throw error.status === 403 || error.code === 'signup_disabled'
      ? new Error('An invitation is needed to create an account. Ask the person who runs Kotoba.')
      : failed('Creating the account');
  return data.session ? 'signed-in' : 'confirm-email';
}

/**
 * Confirms an account link. `boundOwner` is the account whose library this device holds: a link of
 * another account is signed out again at once, before any of its data could meet that library.
 */
export async function openAccountLink(
  client: AccountClient,
  link: AccountLink,
  boundOwner: string | undefined,
) {
  const { data, error } = await client.auth.verifyOtp({
    type: link.type,
    token_hash: link.tokenHash,
  });
  if (error || !data.user)
    throw new Error('This link has expired or was already used. Request a new one.');
  if (boundOwner && data.user.id !== boundOwner) {
    await client.auth.signOut({ scope: 'local' });
    throw new Error(
      'This link belongs to a different account than the library on this device. Open it in another browser profile, or sign out here first.',
    );
  }
  return data.user.id;
}

/** Sets the new password after a recovery link and ends every other session of the account. */
export async function completeRecovery(client: AccountClient, password: string) {
  checkPassword(password);
  const { error } = await client.auth.updateUser({ password });
  if (error) throw failed('Changing the password');
  const { error: others } = await client.auth.signOut({ scope: 'others' });
  return others ? 'changed-only' : 'changed';
}

export const DELETE_CONFIRMATION = 'DELETE ACCOUNT';
/**
 * Deletes the account after a fresh sign-in, then removes this device's copy. If the server
 * refuses or cannot be reached, the account and this device stay exactly as they are.
 */
export async function deleteAccount(
  client: AccountClient,
  request: { owner: string; email: string; password: string; confirmation: string },
  clearDevice: () => Promise<unknown>,
) {
  if (request.confirmation !== DELETE_CONFIRMATION)
    throw new Error(`Type ${DELETE_CONFIRMATION} to confirm.`);
  const { data, error } = await client.auth.signInWithPassword({
    email: request.email,
    password: request.password,
  });
  if (error) throw new Error('The password is not correct. Nothing was deleted.');
  if (data.user.id !== request.owner) {
    await client.auth.signOut({ scope: 'local' });
    throw new Error('Account changed. Review the action again. Nothing was deleted.');
  }
  const { error: refused } = await client.rpc('delete_own_account', {
    confirmation: DELETE_CONFIRMATION,
  });
  if (refused) throw new Error('The account could not be deleted. Nothing was deleted.');
  await clearDevice();
  // The user no longer exists; only this browser's session remains to be forgotten.
  await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
}
