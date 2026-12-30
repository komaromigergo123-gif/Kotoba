import { useEffect, useState } from 'react';
import type { Design } from './presets';
import type { DesignHome } from './DesignHome';
import type { SessionLog, SessionTape } from './SessionLog';

/**
 * Parts only some designs show, loaded with the design (v0.18.0). Until they arrive, or when they
 * cannot be loaded, the page shows Classic's arrangement of the same content, so nothing waits.
 */
let home: typeof DesignHome | undefined;
let log: { SessionLog: typeof SessionLog; SessionTape: typeof SessionTape } | undefined;
const loadHome = async () => (home ??= (await import('./DesignHome')).DesignHome);
const loadLog = async () => (log ??= await import('./SessionLog'));

function useLoaded<T>(wanted: boolean, value: () => T | undefined, load: () => Promise<unknown>) {
  const [, loaded] = useState(false);
  useEffect(() => {
    if (!wanted || value()) return;
    let current = true;
    void load().then(
      () => current && loaded(true),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [wanted]);
  return wanted ? value() : undefined;
}
export const useDesignHome = (design: Design) =>
  useLoaded(design !== 'classic', () => home, loadHome);
export const useSessionLog = (design: Design) =>
  useLoaded(design === 'playback', () => log, loadLog);
/** Asked for before the first render, so a chosen design's Home is usually there at once. */
export function preloadDesign(design: Design) {
  if (design !== 'classic') void loadHome().catch(() => undefined);
  if (design === 'playback') void loadLog().catch(() => undefined);
}
