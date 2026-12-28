import * as DialogPrimitive from '@radix-ui/react-dialog';
import { cva, type VariantProps } from 'class-variance-authority';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Tooltip } from './Tooltip';
import { Link } from 'react-router-dom';
import { ChevronDown, X } from 'lucide-react';
import {
  cloneElement,
  isValidElement,
  useId,
  useRef,
  useState,
  type ComponentPropsWithRef,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
const buttonVariants = cva('btn', {
  variants: {
    variant: {
      default: 'btn-primary',
      secondary: 'btn-secondary',
      ghost: 'btn-ghost',
      destructive: 'btn-danger',
    },
  },
  defaultVariants: { variant: 'default' },
});
export function Button({
  className,
  variant,
  ...props
}: ComponentPropsWithRef<'button'> & VariantProps<typeof buttonVariants>) {
  return <button className={cn(buttonVariants({ variant }), className)} {...props} />;
}
/** Navigation with the same visual variants as Button. */
export function ButtonLink({
  className,
  variant,
  ...props
}: ComponentPropsWithRef<typeof Link> & VariantProps<typeof buttonVariants>) {
  return <Link className={cn(buttonVariants({ variant }), className)} {...props} />;
}

/** Icon-only control with its accessible name, shared hit area and tooltip. */
export function IconButton({
  tooltip,
  className,
  variant,
  ...props
}: ComponentPropsWithRef<'button'> &
  VariantProps<typeof buttonVariants> & { tooltip: string; 'aria-label': string }) {
  return (
    <Tooltip label={tooltip}>
      <button
        type="button"
        className={cn('icon-button', variant && buttonVariants({ variant }), className)}
        {...props}
      />
    </Tooltip>
  );
}
// Last input modality, so a dialog that opens without keyboard use on a touch screen does not
// show the Close tooltip and focus ring (U13). Keyboard users keep the normal focus order.
let keyboardModality = false;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => (keyboardModality = true), true);
  window.addEventListener('pointerdown', () => (keyboardModality = false), true);
}
export function Dialog({
  open,
  onOpenChange,
  title,
  children,
  className,
  trigger,
  busy = false,
  initialFocus,
  finalFocus,
  describedBy,
  headerActions,
  beforeTitle,
  onEscapeKeyDown,
  onCloseRequest,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  children: ReactNode;
  className?: string;
  trigger?: ReactElement;
  /** While an action runs the dialog cannot be closed (Escape, outside, Close). */
  busy?: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
  /** Where focus returns on close, when not the opener (an active exercise's answer field). */
  finalFocus?: () => HTMLElement | null | undefined;
  describedBy?: string;
  /** Controls beside the title, before Close. */
  headerActions?: ReactNode;
  beforeTitle?: ReactNode;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  /** Close and Escape ask first (an editor with unsaved changes); the caller closes. */
  onCloseRequest?: () => void;
}) {
  const opener = useRef<HTMLElement | null>(null);
  const content = useRef<HTMLDivElement>(null);
  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => (next || !busy) && onOpenChange(next)}
    >
      {trigger && <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>}
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-overlay" />
        <DialogPrimitive.Content
          ref={content}
          className={cn('dialog-content', className)}
          aria-describedby={describedBy}
          onEscapeKeyDown={(event) => {
            onEscapeKeyDown?.(event);
            if (!event.defaultPrevented && onCloseRequest) {
              event.preventDefault();
              if (!busy) onCloseRequest();
            }
          }}
          onPointerDownOutside={(event) => {
            if (onCloseRequest) {
              event.preventDefault();
              if (!busy) onCloseRequest();
            }
          }}
          onOpenAutoFocus={(event) => {
            opener.current =
              document.activeElement instanceof HTMLElement ? document.activeElement : null;
            if (initialFocus?.current) {
              event.preventDefault();
              initialFocus.current.focus({ preventScroll: true });
            } else if (!keyboardModality && window.matchMedia('(pointer: coarse)').matches) {
              event.preventDefault();
              content.current?.focus({ preventScroll: true });
            }
          }}
          onCloseAutoFocus={(event) => {
            const target = finalFocus?.();
            if (target?.isConnected) {
              event.preventDefault();
              target.focus({ preventScroll: true });
              return;
            }
            if (!trigger && opener.current?.isConnected && opener.current !== document.body) {
              event.preventDefault();
              opener.current.focus({ preventScroll: true });
            }
          }}
        >
          <div className="dialog-header">
            {beforeTitle}
            <DialogPrimitive.Title>{title}</DialogPrimitive.Title>
            {headerActions}
            {onCloseRequest ? (
              <IconButton
                tooltip="Close"
                aria-label="Close"
                disabled={busy}
                onClick={onCloseRequest}
              >
                <X size={20} />
              </IconButton>
            ) : (
              <DialogPrimitive.Close asChild>
                <IconButton tooltip="Close" aria-label="Close" disabled={busy}>
                  <X size={20} />
                </IconButton>
              </DialogPrimitive.Close>
            )}
          </div>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children}
    </div>
  );
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  const generatedId = useId();
  const control = isValidElement(children) ? (children as ReactElement<{ id?: string }>) : null;
  const id = control?.props.id ?? generatedId;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {control ? cloneElement(control, { id }) : children}
    </div>
  );
}

/** Opens secondary information without expanding the surrounding page. */
export function ActionDialog({
  title,
  label = title,
  children,
  className,
}: {
  title: string;
  label?: ReactNode;
  children: ReactNode | (() => ReactNode);
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={cn('dialog-action', className)}>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        trigger={
          <Button type="button" variant="secondary">
            {label}
          </Button>
        }
      >
        {open && (
          <div className="stack action-dialog-content">
            {typeof children === 'function' ? children() : children}
          </div>
        )}
      </Dialog>
    </div>
  );
}

/**
 * A full-width expandable settings section (v0.16.1): a readable title, an optional one-line
 * summary and a chevron on a generous hit area. Content stays in the document while closed, so
 * nothing important should be placed only inside one.
 */
export function SectionDisclosure({
  title,
  summary,
  open,
  className,
  children,
}: {
  title: string;
  summary?: ReactNode;
  open?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <details className={cn('section-disclosure', className)} open={open || undefined}>
      <summary>
        <span className="section-disclosure-text">
          <span className="section-disclosure-title">{title}</span>
          {summary && <span className="section-disclosure-summary">{summary}</span>}
        </span>
        <ChevronDown className="section-disclosure-chevron" size={20} aria-hidden="true" />
      </summary>
      <div className="section-disclosure-body stack">{children}</div>
    </details>
  );
}
