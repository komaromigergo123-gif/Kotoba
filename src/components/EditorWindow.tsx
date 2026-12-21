import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Button, Dialog } from './ui';
import { useConfirm } from './ConfirmDialog';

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
  const [goBack] = useState(() => () => back.current?.());
  const hasBack = !!chrome.back;
  const active = chrome.active ?? true;
  useLayoutEffect(() => {
    if (active) set({ ...chrome, back: hasBack ? goBack : undefined });
  }, [set, goBack, chrome.title, chrome.preview, hasBack, chrome.dirty, active]);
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
    }).then((discard) => discard && onClose());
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
  state.current ??= { set: setChrome, previewOpen, setPreviewOpen, close: requestClose };
  const value: ChromeState = {
    set: state.current.set,
    previewOpen,
    setPreviewOpen,
    close: requestClose,
  };
  const showing = chrome.preview && previewOpen;
  return (
    <Dialog
      className={`editor-dialog${showing ? ' preview-open' : ''}`}
      open
      busy={busy}
      title={chrome.title}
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
            aria-pressed={previewOpen}
            onClick={() => setPreviewOpen(!previewOpen)}
          >
            {previewOpen ? <EyeOff size={17} /> : <Eye size={17} />}
            Preview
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
}: {
  children: ReactNode;
  actions: ReactNode;
  preview?: ReactNode;
}) {
  return (
    <div className="editor-frame" data-preview={preview ? 'open' : undefined}>
      <div className="editor-main">
        <div className="editor-fields">{children}</div>
        <div className="editor-actions">{actions}</div>
      </div>
      {preview && <div className="editor-side">{preview}</div>}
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
