import { useEffect, useRef } from 'react';

/**
 * Browser and Android Back inside an editor (v0.17.0, issue #22 35A). While an editor window is
 * open, one extra history entry for the same address sits above the page. Back removes that entry
 * instead of leaving the page, and the innermost open level handles it: a confirmation, the phone
 * preview, the blank picker, a nested editor, then the window. The entry is put back while any
 * level is still open. When the window closes in another way the entry stays, unused, and is
 * stepped over the next time Back or Forward reaches it: going back at once instead could cancel
 * a navigation that follows the close.
 */
type Layer = { back: () => void };
const layers: Layer[] = [];
const KEY = 'kotobaLayer';
let timer: ReturnType<typeof setTimeout> | undefined;
let listening = false;
/** The router position whose extra entry is the current one: Back from it, unused, also leaves. */
let above: number | undefined;
/** The router position just returned to over its unused entry: Forward steps over it. */
let below: number | undefined;

type HistoryState = Record<string, unknown> | null;
const state = () => history.state as HistoryState;
const marked = () => !!state()?.[KEY];
const position = () => Number(state()?.idx ?? 0);

/** Put the extra entry above this page's own. The router's state is kept: to it nothing changed. */
function arm() {
  below = undefined;
  if (!marked()) history.pushState({ ...(state() ?? {}), [KEY]: true }, '');
  above = position();
}
/** Give an open level its entry, after the current updates settle. */
function settle() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (layers.length) arm();
  });
}

function onPop() {
  const top = layers.at(-1);
  if (marked()) {
    // An unused entry: continue in the direction of travel.
    if (top) return arm();
    if (below === position()) {
      below = undefined;
      above = position();
      history.forward();
    } else {
      below = position();
      above = undefined;
      history.back();
    }
    return;
  }
  const left = above === position();
  above = undefined;
  if (top) {
    top.back();
    // At once, not after the update: a second quick Back must find the entry, or it would leave
    // the page with an editor open. When this closed the last level the entry stays unused.
    arm();
    return;
  }
  if (left) {
    below = position();
    history.back();
  }
}

function listen() {
  if (listening) return;
  listening = true;
  // An entry left by a reload with an editor open belongs to nothing now.
  if (marked()) {
    const { [KEY]: _marked, ...rest } = state()!;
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
