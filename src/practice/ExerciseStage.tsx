import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { FooterContext, PHONE_FOOTER, type FooterSlots } from './ExerciseFooter';

/** Matches the desktop composition breakpoint in styles.css. */
const DESKTOP = '(min-width: 1000px)';
/** The smallest space kept above the question when feedback lifts it (styles.css). */
const MIN_TOP = 12;
/** The height a question with long feedback takes, which the desktop start is centered for. */
const USUAL_BLOCK = 700;

/**
 * The exercise block below the session header: the question, its answering control and the
 * secondary actions.
 *
 * Every exercise starts at the same height (v0.18.0, issue #26 C): on phones and tablets by the
 * question area's own top spacing, on desktop by an offset that depends on the window only. The
 * prompt, the line below it (`.prompt-support`) and the gap before the answer have shared minimum
 * sizes too, so the answer also starts at one place whatever the exercise; long content grows
 * downwards. A block taller than the space starts higher on desktop. From the first pointer or key
 * press its height is held, so reveals and readings extend below without moving the question.
 *
 * Feedback appears below the answer without moving it while it fits. When the question with its
 * feedback and actions would run past the bottom of the screen (on phones, past the action
 * footer), first the room kept for help that is over is given back (`data-tight`), then the space
 * above the question shrinks by the overflow, down to a small fixed top spacing (v0.14.11). When
 * it still does not fit, the page scrolls naturally. The next question starts at the shared place.
 * Below the desktop breakpoint the stage has no box (`display: contents`); the lift applies to
 * the question area's top spacing (`--stage-lift`).
 *
 * This replaces the thumb placement of tapped answers (73A, v0.17.6) and the per-exercise desktop
 * centering (D14). The stage also provides the phone action footer's slots (ExerciseFooter.tsx).
 */
export function ExerciseStage({ layoutKey, children }: { layoutKey: string; children: ReactNode }) {
  const stage = useRef<HTMLDivElement>(null);
  const refit = useRef<(() => void) | undefined>(undefined);
  const [slots, setSlots] = useState<FooterSlots>({ primary: null, secondary: null });
  useLayoutEffect(() => {
    const node = stage.current;
    if (!node) return;
    let block = 0;
    let held = false;
    // The shared offset (desktop) or the question area's own top spacing (other layouts),
    // before any lift, and the lift applied.
    let base = 0;
    let spacing = 0;
    let lift = 0;
    const area = () => node.querySelector<HTMLElement>(':scope > .question-area');
    const fit = () => {
      const desktop = matchMedia(DESKTOP).matches;
      const phone = matchMedia(PHONE_FOOTER).matches;
      const actions = node.querySelector<HTMLElement>('.exercise-footer');
      if (phone && actions) node.style.setProperty('--footer-height', `${actions.offsetHeight}px`);
      const overflow = () => {
        const footer = phone ? actions : null;
        const main = node.closest('.main');
        const padding = main ? parseFloat(getComputedStyle(main).paddingBottom) : 0;
        // On phones the footer's own top padding keeps content clear of its first action.
        const allowed = innerHeight - (footer ? footer.offsetHeight : padding);
        const parts = [
          area(),
          ...node.querySelectorAll<HTMLElement>(
            phone ? ':scope > .question-actions' : ':scope > .question-actions, .exercise-actions',
          ),
        ];
        const bottom = Math.max(
          ...parts.map((part) => (part ? part.getBoundingClientRect().bottom + scrollY : 0)),
        );
        return Math.max(0, Math.ceil(bottom + lift - allowed));
      };
      let next = 0;
      if (node.querySelector('.feedback')) {
        next = overflow();
        if (next && !node.hasAttribute('data-tight')) {
          node.setAttribute('data-tight', '');
          next = overflow();
        }
        next = Math.min(desktop ? base : Math.max(0, spacing - MIN_TOP), next);
      }
      if (next === lift) return;
      lift = next;
      if (desktop) node.style.setProperty('--stage-offset', `${base - lift}px`);
      else node.style.setProperty('--stage-lift', `${lift}px`);
    };
    const place = () => {
      node.style.removeProperty('--stage-lift');
      node.removeAttribute('data-tight');
      lift = 0;
      if (!matchMedia(DESKTOP).matches) {
        node.style.removeProperty('--stage-offset');
        const question = area();
        spacing = question ? parseFloat(getComputedStyle(question).paddingTop) : 0;
        fit();
        return;
      }
      const box = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      if (!held || !block) block = box.height - parseFloat(style.paddingTop);
      const main = node.closest('.main');
      const bottom = main ? parseFloat(getComputedStyle(main).paddingBottom) : 0;
      const space = innerHeight - (box.top + scrollY) - bottom;
      // A design whose exercises are laid out lower, side by side, names its own usual height.
      const usual = parseFloat(style.getPropertyValue('--usual-block')) || USUAL_BLOCK;
      base = Math.max(0, Math.floor(Math.min((space - usual) / 2, space - block)));
      node.style.setProperty('--stage-offset', `${base}px`);
      fit();
    };
    const hold = () => {
      held = true;
    };
    place();
    // Before the learner interacts, content that arrives with a render is still taken into account.
    refit.current = () => (!held && matchMedia(DESKTOP).matches ? place() : fit());
    // Changing a size inside the observer's own callback raises a window error (“ResizeObserver
    // loop”), so a change that did not come from a render is fitted in the next frame.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => refit.current?.());
    });
    const observed = [node, area(), node.querySelector('.exercise-footer')];
    for (const target of observed) if (target) observer.observe(target);
    addEventListener('resize', place);
    document.addEventListener('pointerdown', hold, true);
    document.addEventListener('keydown', hold, true);
    return () => {
      refit.current = undefined;
      cancelAnimationFrame(frame);
      observer.disconnect();
      removeEventListener('resize', place);
      document.removeEventListener('pointerdown', hold, true);
      document.removeEventListener('keydown', hold, true);
    };
  }, [layoutKey]);
  // Feedback, a reading or the footer's actions arrive with a render: fit them before paint.
  useLayoutEffect(() => refit.current?.());
  return (
    <FooterContext.Provider value={{ slots, setSlots }}>
      <div className="exercise-stage" ref={stage}>
        {children}
      </div>
    </FooterContext.Provider>
  );
}
