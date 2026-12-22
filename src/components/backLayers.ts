import { useEffect, useRef } from 'react';

/**
 * Browser and Android Back inside an editor (v0.17.0, issue #22 35A). While an editor window is
 * open, one extra history entry for the same address sits above the page. Back removes that entry
 * instead of leaving the page, and the innermost open level handles it: a confirmation, the phone
 * preview, the blank picker, a nested editor, then the window. The entry is put back while any
 * level is still open and removed when the last one closes, so it never adds a dead step.
 */
type Layer = { back: () => void };
const layers: Layer[] = [];
const KEY = 'kotobaLayer';
let ignored = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let listening = false;

const marked = () => !!(history.state as Record<string, unknown> | null)?.[KEY];

/** Match the history entry to whether a level is open, after the current updates settle. */
function settle() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (layers.length && !marked())
      // The router's own state is kept, so to it this is the same entry.
      history.pushState({ ...(history.state ?? {}), [KEY]: true }, '');
    else if (!layers.length && marked()) {
      ignored++;
      history.back();
    }
  });
}

function onPop() {
  if (ignored) {
    ignored--;
    return;
  }
  // Forward onto a closed editor's entry: step back off it.
  if (marked()) return settle();
  const top = layers.at(-1);
  if (!top) return;
  top.back();
  settle();
}

function listen() {
  if (listening) return;
  listening = true;
  // An entry left by a reload with an editor open belongs to nothing now.
  if (marked()) {
    const { [KEY]: _marked, ...rest } = history.state;
    history.replaceState(rest, '');
  }
  window.addEventListener('popstate', onPop);
}

/** Whether an editor window is open: its confirmations are levels too. */
export const backLayersOpen = () => layers.length > 0;

/** Handle Back while `open`, before every level opened earlier. */
export function useBackLayer(open: boolean, back: () => void) {
  const latest = useRef(back);
  latest.current = back;
  useEffect(() => {
    if (!open) return;
    listen();
    const layer: Layer = { back: () => latest.current() };
    layers.push(layer);
    settle();
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      settle();
    };
  }, [open]);
}
