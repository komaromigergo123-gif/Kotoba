import { useSyncExternalStore } from 'react';
import { useConfirm } from '../components/ConfirmDialog';
import { cloud } from './client';
import { hasEditorDraft, prepareSignOut, signOutAndClear } from './leaveDevice';
import { subscribeSync, syncSnapshot } from './service';

/** Sign out with its explanation, shared by Account and Remove from this device (v0.17.0). */
export function useSignOut() {
  const { owner } = useSyncExternalStore(subscribeSync, syncSnapshot);
  const [confirm, confirmation] = useConfirm();
  async function signOut(title = 'Sign out?', confirmLabel = 'Sign out') {
    if (!cloud || !navigator.locks) return;
    const approved = await prepareSignOut(owner);
    await confirm({
      title,
      message: approved
        ? 'Your synchronized words, progress and preferences stay in your account. Kotoba removes its copy from this device, including saved backups and recordings. Sign in again to download it.'
        : 'This device isn’t connected to your account, so its library stays here.',
      children:
        approved && hasEditorDraft() ? (
          <p className="error">An edit you have not saved in this tab is removed as well.</p>
        ) : undefined,
      confirmLabel,
      destructive: true,
      action: () => signOutAndClear(owner, approved),
    });
  }
  return [signOut, confirmation] as const;
}
