import { useLayoutEffect, useState } from 'react';

/** Detect an on-screen keyboard from answer focus and a real viewport reduction. */
export function useExerciseKeyboard() {
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const touchLayout = matchMedia('(max-width: 640px), (pointer: coarse)');
    let width = innerWidth;
    let fullHeight = innerHeight;
    let keyboardVisible = false;
    function measure() {
      const focused = document.activeElement?.matches('input[data-practice-answer]');
      if (width !== innerWidth) {
        width = innerWidth;
        fullHeight = innerHeight;
      } else if (!focused) {
        // Dismissing a keyboard can blur the field before the viewport grows back.
        fullHeight = Math.max(fullHeight, innerHeight);
      }
      const visibleHeight = viewport?.height ?? innerHeight;
      keyboardVisible =
        (!!focused || keyboardVisible) &&
        touchLayout.matches &&
        (viewport?.scale ?? 1) === 1 &&
        Math.max(fullHeight, innerHeight) - visibleHeight >= 120;
      setOpen(keyboardVisible);
    }
    let frame = 0;
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    }
    window.addEventListener('resize', schedule);
    viewport?.addEventListener('resize', schedule);
    document.addEventListener('focusin', schedule);
    document.addEventListener('focusout', schedule);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      viewport?.removeEventListener('resize', schedule);
      document.removeEventListener('focusin', schedule);
      document.removeEventListener('focusout', schedule);
    };
  }, []);
  return open;
}
