import { useCallback, useLayoutEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button, Dialog } from './ui';
import { backLayersOpen, useBackLayer } from './backLayers';

export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  children?: ReactNode;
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
  // Over an editor, Back answers the confirmation with Cancel (v0.17.0).
  const [level] = useState(backLayersOpen);
  useBackLayer(open && level, cancelRequest);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function cancelRequest() {
    if (open && !running.current) onCancel();
  }
  async function run() {
    if (!open || running.current || confirmDisabled) return;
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
      onOpenChange={(next) => !next && cancelRequest()}
      title={title}
      className="confirm-dialog"
      busy={busy}
      initialFocus={destructive || confirmDisabled ? cancel : confirm}
      describedBy={message ? id : undefined}
    >
      {message && <p id={id}>{message}</p>}
      {children}
      <div className="dialog-actions">
        <Button ref={cancel} variant="secondary" disabled={busy} onClick={cancelRequest}>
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

interface ConfirmRequest extends ConfirmOptions {
  id: number;
  resolve: (ok: boolean) => void;
  reject: (error: unknown) => void;
}

/**
 * Render the second value and await `confirm(options)`. Each request resolves true after
 * its action, rejects on action failure, and resolves false on cancellation, replacement or unmount.
 */
export function useConfirm() {
  const [request, setRequest] = useState<ConfirmRequest>();
  const [busy, setBusy] = useState(false);
  const pending = useRef<ConfirmRequest>(undefined);
  const running = useRef(false);
  const mounted = useRef(false);
  const nextId = useRef(0);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.resolve(false);
      pending.current = undefined;
    };
  }, []);
  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve, reject) => {
        if (!mounted.current) return resolve(false);
        pending.current?.resolve(false);
        const next = { ...options, id: ++nextId.current, resolve, reject };
        pending.current = next;
        setRequest(next);
      }),
    [],
  );
  function settle(current: ConfirmRequest, finish: () => void) {
    if (pending.current !== current) return;
    pending.current = undefined;
    setRequest(undefined);
    finish();
  }
  const confirmation = request && (
    <ConfirmDialog
      key={request.id}
      open
      title={request.title}
      message={request.message}
      confirmLabel={request.confirmLabel}
      destructive={request.destructive}
      confirmDisabled={busy}
      onCancel={() => settle(request, () => request.resolve(false))}
      onConfirm={async () => {
        if (pending.current !== request || running.current) return;
        running.current = true;
        setBusy(true);
        try {
          await request.action?.();
          settle(request, () => request.resolve(true));
        } catch (error) {
          settle(request, () => request.reject(error));
        } finally {
          running.current = false;
          if (mounted.current) setBusy(false);
        }
      }}
    >
      {request.children}
    </ConfirmDialog>
  );
  return [confirm, confirmation] as const;
}
