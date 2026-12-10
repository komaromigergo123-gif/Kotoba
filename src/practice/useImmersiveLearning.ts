import { useLayoutEffect, useSyncExternalStore } from 'react';

let surfaces = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const publish = (change: number) => {
  surfaces += change;
  for (const listener of listeners) listener();
};

/**
 * One responsive shell state shared by ordinary practice, guided introductions and exams.
 * Applied before paint so shell elements hidden during learning never flash or shift the exercise.
 */
export function useImmersiveLearning(active = true) {
  useLayoutEffect(() => {
    if (!active) return;
    document.documentElement.classList.add('immersive-learning');
    publish(1);
    return () => {
      publish(-1);
      if (!surfaces) document.documentElement.classList.remove('immersive-learning');
    };
  }, [active]);
}

/** Whether an introduction, practice session or exam is on screen. */
export function useLearningSurface() {
  return useSyncExternalStore(subscribe, () => surfaces > 0);
}
