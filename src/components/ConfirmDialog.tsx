import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button, Dialog } from './ui';

export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  /** The action verb, e.g. "Delete pack"; the other button is always Cancel. */
  confirmLabel: string;
  destructive?: boolean;
  /**
   * Runs while the dialog stays open and busy (both buttons disabled, closing blocked). The
   * dialog closes once it settles. Errors reject the `confirm` promise.
   */
  action?: () => unknown;
}

/**
 * Themed confirmation: Cancel and one action. Initial focus is Cancel for destructive actions and
 * the action otherwise. While `onConfirm` runs, both buttons are disabled and the dialog cannot be
 * closed, so the action runs once.
 */
export function ConfirmDialog({
  open,
  title,
  message,
  children,
  confirmLabel,
  destructive = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
}: Omit<ConfirmOptions, 'action'> & {
  open: boolean;
  children?: ReactNode;
  confirmDisabled?: boolean;
  onConfirm: () => unknown;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const mounted = useRef(true);
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function run() {
    if (running.current || confirmDisabled) return;
    running.current = true;
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && onCancel()}
      title={title}
      className="confirm-dialog"
      busy={busy}
      initialFocus={destructive ? cancel : confirm}
      describedBy={message ? id : undefined}
    >
      {message && <p id={id}>{message}</p>}
      {children}
      <div className="dialog-actions">
        <Button ref={cancel} variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          ref={confirm}
          variant={destructive ? 'destructive' : 'default'}
          disabled={busy || confirmDisabled}
          aria-busy={busy || undefined}
          onClick={() => void run()}
        >
          {confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}

/**
 * `const [confirm, confirmation] = useConfirm()`; render `confirmation` in the component and
 * `await confirm({...})`. The promise settles exactly once: true after confirming (and after
 * `action` finishes), false on Cancel, Escape, outside click, a newer request or unmount.
 */
export function useConfirm() {
  const [request, setRequest] = useState<ConfirmOptions & { key: number }>();
  const pending = useRef<{ resolve: (ok: boolean) => void; reject: (error: unknown) => void }>(
    undefined,
  );
  const settle = useCallback((ok: boolean, error?: unknown) => {
    const current = pending.current;
    pending.current = undefined;
    setRequest(undefined);
    if (error !== undefined) current?.reject(error);
    else current?.resolve(ok);
  }, []);
  useEffect(
    () => () => {
      pending.current?.resolve(false);
      pending.current = undefined;
    },
    [],
  );
  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve, reject) => {
        pending.current?.resolve(false);
        pending.current = { resolve, reject };
        setRequest((previous) => ({ ...options, key: (previous?.key ?? 0) + 1 }));
      }),
    [],
  );
  const confirmation = request && (
    <ConfirmDialog
      key={request.key}
      open
      title={request.title}
      message={request.message}
      confirmLabel={request.confirmLabel}
      destructive={request.destructive}
      onCancel={() => settle(false)}
      onConfirm={async () => {
        try {
          await request.action?.();
        } catch (error) {
          settle(false, error ?? new Error('Action failed.'));
          return;
        }
        settle(true);
      }}
    />
  );
  return [confirm, confirmation] as const;
}
