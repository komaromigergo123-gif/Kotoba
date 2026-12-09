import { useLayoutEffect, useRef, type ReactNode } from 'react';

/** Matches the desktop composition breakpoint in styles.css. */
const DESKTOP = '(min-width: 1000px)';

/**
 * The exercise block below the session header: the question, its answering control and the
 * secondary actions. On desktop it is centered vertically in the space below the header.
 *
 * The block is centered together with `--feedback-expected`, the feedback its exercise type
 * usually adds below it (styles.css, D14): unanswered, the question sits moderately above the
 * middle; answered, the question and its feedback are balanced. The offset is taken from the
 * block as it is first shown for each `layoutKey` (one question or introduced word). Content
 * that arrives before the learner interacts still counts. From the first pointer or key press
 * the block height is held, so feedback, reveals, readings and edits extend below without moving
 * the question; only a viewport resize recomputes the offset from the held height. On short
 * viewports this still leaves the usual feedback room through Continue; when the block and its
 * feedback are taller than the space, the block keeps the bounded top spacing and the page
 * scrolls.
 * Below the desktop breakpoint the stage has no box (`display: contents`) and no offset, so
 * phone and tablet layouts are unchanged.
 */
export function ExerciseStage({ layoutKey, children }: { layoutKey: string; children: ReactNode }) {
  const stage = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = stage.current;
    if (!node) return;
    let block = 0;
    let held = false;
    const place = () => {
      if (!matchMedia(DESKTOP).matches) {
        node.style.removeProperty('--stage-offset');
        return;
      }
      const box = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      if (!held || !block) block = box.height - parseFloat(style.paddingTop);
      const feedback = parseFloat(style.getPropertyValue('--feedback-expected')) || 0;
      const main = node.closest('.main');
      const bottom = main ? parseFloat(getComputedStyle(main).paddingBottom) : 0;
      const space = innerHeight - (box.top + scrollY) - bottom - block;
      const offset = (space - feedback) / 2;
      node.style.setProperty('--stage-offset', `${Math.max(0, Math.floor(offset))}px`);
    };
    const hold = () => {
      held = true;
    };
    place();
    const observer = new ResizeObserver(() => {
      if (!held) place();
    });
    observer.observe(node);
    addEventListener('resize', place);
    document.addEventListener('pointerdown', hold, true);
    document.addEventListener('keydown', hold, true);
    return () => {
      observer.disconnect();
      removeEventListener('resize', place);
      document.removeEventListener('pointerdown', hold, true);
      document.removeEventListener('keydown', hold, true);
    };
  }, [layoutKey]);
  return (
    <div className="exercise-stage" ref={stage}>
      {children}
    </div>
  );
}
