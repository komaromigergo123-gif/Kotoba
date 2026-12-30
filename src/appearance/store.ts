import { useSyncExternalStore } from 'react';
import { useMedia } from '../app/useMedia';
import { preloadDesign } from './lazy';
import {
  colorsOf,
  defaults,
  interfaceFonts,
  japaneseFonts,
  preferencesOf,
  readAppearance,
  type Appearance,
  type Design,
  type InterfaceFont,
  type JapaneseFont,
  type Preferences,
} from './presets';

/**
 * The appearance of this device (v0.18.0). It is kept in local storage like the voice volume and
 * the furigana mode: read before the first paint, never part of a backup or synchronization, so a
 * phone and a desktop can look different and no saved format changes. Applying it only sets
 * attributes and tokens on the page, so switching never touches a session, an answer or a route.
 */
const KEY = 'kotoba.appearance';
/** Also read by startup.js, so the first frame already has the right colors. */
const PAINT_KEY = 'kotoba.appearance.paint';

const read = () => {
  try {
    return readAppearance(localStorage.getItem(KEY));
  } catch {
    return readAppearance(null);
  }
};
let appearance = typeof localStorage === 'undefined' ? readAppearance(null) : read();
/** Classic's own light, dark or system choice, from the synchronized settings record. */
let theme: 'dark' | 'light' | 'system' = 'dark';
const listeners = new Set<() => void>();
const publish = () => {
  apply();
  listeners.forEach((listener) => listener());
};
function save(next: Appearance) {
  appearance = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Without storage the choice lasts as long as the page.
  }
  publish();
}
export const chooseDesign = (design: Design) => save({ ...appearance, design });
/** Changes the chosen design; a value equal to its default is not kept. */
export function adjust(change: Partial<Preferences>) {
  const { design } = appearance;
  const next: Partial<Preferences> = { ...appearance.changes[design], ...change };
  for (const key of Object.keys(next) as (keyof Preferences)[])
    if (next[key] === undefined || next[key] === defaults[design][key]) delete next[key];
  save({ ...appearance, changes: { ...appearance.changes, [design]: next } });
}
export function resetDesign() {
  const { [appearance.design]: _reset, ...changes } = appearance.changes;
  save({ ...appearance, changes });
}
/** Classic keeps following the Theme setting of the library's settings. */
export function setClassicTheme(next: typeof theme) {
  if (next === theme && applied) return;
  theme = next;
  publish();
}
let applied = false;

const systemDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
/** What is shown now, with Classic's theme included. */
export function currentPreferences(): Preferences {
  const chosen = preferencesOf(appearance);
  return appearance.design === 'classic' && chosen.mode !== 'oled'
    ? { ...chosen, mode: theme }
    : chosen;
}

/** Every face loads on first use only: one style sheet each, and of a Japanese face only the parts
 *  whose characters appear. */
const interfaceFaces: Partial<Record<InterfaceFont, () => Promise<unknown>>> = {
  dmSans: () => import('./fonts/dm-sans.css'),
  plexMono: () => import('./fonts/plex-mono.css'),
  sourceSerif: () => import('./fonts/source-serif.css'),
  spaceGrotesk: () => import('./fonts/space-grotesk.css'),
};
const japaneseFaces: Partial<Record<JapaneseFont, () => Promise<unknown>>> = {
  gothic: () => import('./fonts/gothic.css'),
  mincho: () => import('./fonts/mincho.css'),
  klee: () => import('./fonts/klee.css'),
};
const sheets: Record<Exclude<Design, 'classic'>, () => Promise<unknown>> = {
  refined: () => import('./designs/refined.css'),
  cadence: () => import('./designs/cadence.css'),
  paper: () => import('./designs/paper.css'),
  playback: () => import('./designs/playback.css'),
};
const requested = new Set<unknown>();
/** A face or sheet that cannot be loaded, such as offline before its first use, is only absent. */
function load(work: (() => Promise<unknown>) | undefined) {
  if (!work || requested.has(work)) return;
  requested.add(work);
  void work().catch(() => requested.delete(work));
}

const tokenNames = new Set<string>();
export function apply() {
  if (typeof document === 'undefined') return;
  applied = true;
  const { design } = appearance;
  const p = currentPreferences();
  const colors = colorsOf(p, systemDark());
  const root = document.documentElement;
  const light = colors
    ? colors.light
    : p.mode === 'light' || (p.mode === 'system' && !systemDark());
  root.dataset.theme = light ? 'light' : 'dark';
  root.dataset.design = design;
  root.toggleAttribute('data-compact', p.compact);
  root.toggleAttribute('data-cat', p.cat);
  root.toggleAttribute('data-ja-font', p.japanese !== 'system');
  const tokens: Record<string, string> = { ...colors?.tokens };
  if (p.font !== 'system') tokens['--ui-font'] = interfaceFonts[p.font][1];
  if (p.japanese !== 'system') tokens['--ja-font'] = japaneseFonts[p.japanese][1];
  if (p.studySize !== 100) tokens['--study-scale'] = String(p.studySize / 100);
  if (p.textSize !== 100) tokens['font-size'] = `${p.textSize}%`;
  for (const name of tokenNames) if (!(name in tokens)) root.style.removeProperty(name);
  tokenNames.clear();
  for (const [name, value] of Object.entries(tokens)) {
    tokenNames.add(name);
    root.style.setProperty(name, value);
  }
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', colors?.background ?? (light ? '#f6f5fa' : '#101016'));
  load(interfaceFaces[p.font]);
  load(japaneseFaces[p.japanese]);
  if (design !== 'classic') load(sheets[design]);
  preloadDesign(design);
  try {
    if (design === 'classic' && !Object.keys(tokens).length) localStorage.removeItem(PAINT_KEY);
    else
      localStorage.setItem(
        PAINT_KEY,
        JSON.stringify({ theme: root.dataset.theme, design, tokens }),
      );
  } catch {
    // The first frame of the next start then uses Classic's colors.
  }
}
export function startAppearance() {
  apply();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', publish);
  // Another tab of this device changed it.
  window.addEventListener('storage', (event) => {
    if (event.key !== KEY && event.key !== null) return;
    appearance = read();
    publish();
  });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => appearance;
/** Whether the device itself is dark now, for colors that follow it. */
export const useSystemDark = () => useMedia('(prefers-color-scheme: dark)');
export const useAppearance = () => useSyncExternalStore(subscribe, snapshot);
export const useDesign = () => useAppearance().design;
export const usePreferences = () => {
  useAppearance();
  return currentPreferences();
};
