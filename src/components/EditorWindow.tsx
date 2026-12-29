import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { Button, Dialog } from './ui';
import { useConfirm } from './ConfirmDialog';
import { useBackLayer } from './backLayers';
import { keepInView } from './editHighlight';

/**
 * The shared editor window (v0.16.7, owner issue #19): one dialog whose title follows the
 * current view (Edit word, Edit sentence, Packs & practice …), with the Preview toggle beside the
 * title. Escape goes back from a focused view and leaves an inline chip input alone; closing
 * with unsaved changes asks first, so Cancel never loses or persists anything silently.
 */
interface Chrome {
  title: string;
  /** The view offers the live preview. */
  preview: boolean;
  /** A focused view: Escape returns to the previous view instead of closing. */
  back?: () => void;
  /** Unsaved changes: closing asks first. */
  dirty?: boolean;
  /** False while a nested view (the sentence editor) owns the window. */
  active?: boolean;
  /** The view shows its own preview beside it (After answering): the window is wide. */
  wide?: boolean;
  /** The learner confirmed discarding: forget the drafts kept for a reload (v0.17.0). */
  discard?: () => void;
}
interface ChromeState {
  set: (chrome: Chrome) => void;
  previewOpen: boolean;
  setPreviewOpen: (open: boolean) => void;
  close: () => void;
}
const ChromeContext = createContext<ChromeState | null>(null);

/** Declare the current view's title, preview and back action; returns the window state. */
export function useEditorChrome(chrome: Chrome) {
  const context = useContext(ChromeContext);
  if (!context) throw new Error('useEditorChrome needs an EditorWindow.');
  const { set } = context;
  // A stable back action that always calls the view's latest one.
  const back = useRef(chrome.back);
  back.current = chrome.back;
  const discard = useRef(chrome.discard);
  discard.current = chrome.discard;
  const [goBack] = useState(() => () => back.current?.());
  const [forget] = useState(() => () => discard.current?.());
  const hasBack = !!chrome.back;
  const active = chrome.active ?? true;
  useLayoutEffect(() => {
    if (active) set({ ...chrome, back: hasBack ? goBack : undefined, discard: forget });
  }, [
    set,
    goBack,
    forget,
    chrome.title,
    chrome.preview,
    hasBack,
    chrome.dirty,
    active,
    chrome.wide,
  ]);
  return context;
}

export function EditorWindow({
  open,
  title,
  onClose,
  busy = false,
  children,
}: {
  open: boolean;
  /** The first view's title, before it renders. */
  title: string;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <>
      {open && (
        <WindowSession title={title} onClose={onClose} busy={busy}>
          {children}
        </WindowSession>
      )}
    </>
  );
}

function WindowSession({
  title,
  onClose,
  busy,
  children,
}: {
  title: string;
  onClose: () => void;
  busy: boolean;
  children: ReactNode;
}) {
  const [chrome, setChrome] = useState<Chrome>({ title, preview: false });
  const [previewOpen, setPreview] = useState(false);
  const [confirm, confirmation] = useConfirm();
  const anchor = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  const state = useRef<ChromeState>(null);
  const latest = useRef(chrome);
  latest.current = chrome;
  const requestClose = () => {
    if (!latest.current.dirty) return onClose();
    void confirm({
      title: 'Discard changes?',
      message: 'Your changes are not saved.',
      confirmLabel: 'Discard changes',
      destructive: true,
    }).then((discard) => {
      if (!discard) return;
      latest.current.discard?.();
      onClose();
    });
  };
  const setPreviewOpen = (next: boolean) => {
    // Phones and narrow windows show one view at a time: keep the editor's scroll position and
    // return focus to the Preview control.
    const narrow = window.matchMedia('(max-width: 880px)').matches;
    const content = narrow ? anchor.current?.closest('.dialog-content') : undefined;
    if (content && next) scroll.current = content.scrollTop;
    setPreview(next);
    requestAnimationFrame(() => {
      if (!next)
        content?.querySelector<HTMLElement>('.preview-toggle')?.focus({ preventScroll: true });
      if (content) restoreScroll(content, next ? 0 : scroll.current);
    });
  };
  // The sticky header's height, so content pinned below it (After answering's compact preview on
  // phones) never slides under it.
  useLayoutEffect(() => {
    const content = anchor.current?.closest<HTMLElement>('.dialog-content');
    const header = content?.querySelector<HTMLElement>('.dialog-header');
    if (!content || !header || typeof ResizeObserver === 'undefined') return;
    const measure = () => content.style.setProperty('--editor-header', `${header.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  state.current ??= { set: setChrome, previewOpen, setPreviewOpen, close: requestClose };
  const value: ChromeState = {
    set: state.current.set,
    previewOpen,
    setPreviewOpen,
    close: requestClose,
  };
  const showing = chrome.preview && previewOpen;
  // Back (browser, Android gesture) closes only the innermost level (v0.17.0, 35A).
  useBackLayer(true, () => {
    if (busy) return;
    if (showing && window.matchMedia('(max-width: 880px)').matches) setPreviewOpen(false);
    else if (latest.current.back) latest.current.back();
    else requestClose();
  });
  return (
    <Dialog
      className={`editor-dialog${showing || chrome.wide ? ' preview-open' : ''}`}
      open
      busy={busy}
      title={chrome.title}
      beforeTitle={
        chrome.back && (
          <Button
            aria-label="Back"
            variant="ghost"
            className="editor-back"
            type="button"
            disabled={busy}
            onClick={() => {
              if (showing && window.matchMedia('(max-width: 880px)').matches) setPreviewOpen(false);
              else latest.current.back?.();
            }}
          >
            <ArrowLeft size={17} />
            <span>Back</span>
          </Button>
        )
      }
      onOpenChange={(next) => {
        if (!next) requestClose();
      }}
      onCloseRequest={requestClose}
      onEscapeKeyDown={(event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest('[data-escape-local]')) event.preventDefault();
        else if (showing && window.matchMedia('(max-width: 880px)').matches) {
          event.preventDefault();
          setPreviewOpen(false);
        } else if (latest.current.back) {
          event.preventDefault();
          latest.current.back();
        }
      }}
      headerActions={
        chrome.preview && (
          <Button
            type="button"
            variant="ghost"
            className="preview-toggle"
            aria-label="Preview"
            aria-pressed={previewOpen}
            onClick={() => setPreviewOpen(!previewOpen)}
          >
            {previewOpen ? <EyeOff size={17} /> : <Eye size={17} />}
            <span>Preview</span>
          </Button>
        )
      }
    >
      <div ref={anchor} className="editor-window">
        <ChromeContext.Provider value={value}>{children}</ChromeContext.Provider>
      </div>
      {confirmation}
    </Dialog>
  );
}

/**
 * One view: the editor column with its single action bar and, when open, the preview beside it
 * (desktop) or instead of it (880 px and narrower).
 */
export function EditorFrame({
  children,
  actions,
  preview,
  previewKind = 'open',
  onEditing,
}: {
  children: ReactNode;
  actions: ReactNode;
  preview?: ReactNode;
  /** `feedback`: After answering's own preview, shown with the fields on phones too. */
  previewKind?: 'open' | 'feedback';
  /** The field focused in the editor (`data-edit`), or null when editing ends (v0.16.8). */
  onEditing?: (element: Element | null) => void;
}) {
  const fields = useRef<HTMLDivElement>(null);
  const side = useRef<HTMLDivElement>(null);
  const pinned = useRef(0);
  const editing = useRef(onEditing);
  editing.current = onEditing;
  const shown = !!preview;
  // A pointer is pressed (between pointerdown and pointerup anywhere in the page).
  const pressed = useRef(false);
  useEffect(() => {
    const down = () => (pressed.current = true);
    const up = () => window.setTimeout(() => (pressed.current = false));
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
    };
  }, []);
  // Phones: After answering pinned above the fields appears and disappears while a note is
  // edited (v0.16.9). Keep the focused field where it was on the screen, below the pinned
  // preview, so typing and the keyboard are not disturbed.
  useLayoutEffect(() => {
    const content = fields.current?.closest<HTMLElement>('.dialog-content');
    const narrow = window.matchMedia('(max-width: 880px)').matches;
    const height =
      shown && previewKind === 'feedback' && narrow ? (side.current?.offsetHeight ?? 0) : 0;
    // The sticky header's height, measured now: the window's own measurement can run before
    // the dialog is in the page.
    const header = content?.querySelector<HTMLElement>('.dialog-header');
    if (content && header && height)
      content.style.setProperty('--editor-header', `${header.offsetHeight}px`);
    const delta = height - pinned.current;
    pinned.current = height;
    if (!content || !delta) return;
    content.scrollTop += delta;
    const active = document.activeElement;
    if (!height || !(active instanceof HTMLElement) || !fields.current?.contains(active)) return;
    const below = side.current!.getBoundingClientRect().bottom + 8;
    const top = active.getBoundingClientRect().top;
    if (top < below) content.scrollTop -= below - top;
  }, [shown, previewKind]);
  // A software keyboard shrinks the window (v0.17.0): keep the field being typed in, and the line
  // of its caret, between the header or pinned preview and the action bar.
  useEffect(() => {
    const node = fields.current;
    if (!node) return;
    const keep = () => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && node.contains(active)) keepInView(active);
    };
    const later = () => requestAnimationFrame(keep);
    window.addEventListener('resize', later);
    window.visualViewport?.addEventListener('resize', later);
    node.addEventListener('input', keep);
    return () => {
      window.removeEventListener('resize', later);
      window.visualViewport?.removeEventListener('resize', later);
      node.removeEventListener('input', keep);
    };
  }, []);
  // A focused field removed from the page (a chip's edit closed with Escape) sends no blur.
  useEffect(() => {
    const node = fields.current;
    if (!node || typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => {
      const active = document.activeElement;
      if (!node.contains(active) && !active?.closest('.preview-toggle')) editing.current?.(null);
    });
    observer.observe(node, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return (
    <div className="editor-frame" data-preview={preview ? previewKind : undefined}>
      <div className="editor-main">
        <div
          ref={fields}
          className="editor-fields"
          onFocus={(event) => onEditing?.(event.target)}
          onBlur={(event) => {
            const next = event.relatedTarget instanceof Element ? event.relatedTarget : null;
            // Focus moving within the fields, or to Preview (phones show the highlight there).
            if (next && (event.currentTarget.contains(next) || next.closest('.preview-toggle')))
              return;
            // A press elsewhere (Save, Cancel, the preview): end the edit after the press, so
            // the preview it closes cannot move that control from under the pointer (v0.16.9).
            if (pressed.current) {
              const fields = event.currentTarget;
              window.addEventListener(
                'pointerup',
                () =>
                  window.setTimeout(() => {
                    if (!fields.contains(document.activeElement)) editing.current?.(null);
                  }),
                { once: true, capture: true },
              );
              return;
            }
            onEditing?.(null);
          }}
        >
          {children}
        </div>
        <div className="editor-actions">{actions}</div>
      </div>
      {preview && (
        <div ref={side} className="editor-side">
          {preview}
        </div>
      )}
    </div>
  );
}

/**
 * Scroll an editor back to `top` once the view it returns to has its full height again (it can
 * grow over a few frames after being shown), giving up after half a second.
 */
export function restoreScroll(content: Element, top: number) {
  let frames = 30;
  const step = () => {
    content.scrollTo({ top });
    if (Math.abs(content.scrollTop - top) > 1 && --frames > 0) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
