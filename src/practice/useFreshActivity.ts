import { useEffect } from 'react';
import { freshness } from '../sync/service';

/** Studying on after a quiet while looks for progress from other devices in the background. */
export function useFreshActivity() {
  useEffect(() => {
    const active = () => freshness.active();
    window.addEventListener('pointerdown', active, true);
    window.addEventListener('keydown', active, true);
    return () => {
      window.removeEventListener('pointerdown', active, true);
      window.removeEventListener('keydown', active, true);
    };
  }, []);
}
