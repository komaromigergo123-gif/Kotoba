import { useEffect } from 'react';

/** One responsive shell state shared by ordinary practice and guided discovery. */
export function useImmersiveLearning(active = true) {
  useEffect(() => {
    if (!active) return;
    document.documentElement.classList.add('immersive-learning');
    return () => document.documentElement.classList.remove('immersive-learning');
  }, [active]);
}
