import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { FooterContext, PHONE_FOOTER, type FooterSlots } from './ExerciseFooter';

/** Matches the desktop composition breakpoint in styles.css. */
const DESKTOP = '(min-width: 1000px)';
/** The smallest space kept above the question when feedback lifts it (styles.css). */
const MIN_TOP = 12;

/**
 * The exercise block below the session header: the question, its answering control and the
 * secondary actions. On desktop it is centered vertically in the space below the header.
 *
 * The block is centered together with `--feedback-expected`, the feedback its exercise type
 * usually adds below it (styles.css, D14): unanswered, the question sits moderately above the
 * middle; answered, the question and its feedback are balanced. The offset is taken from the
 * block as it is first shown for each `layoutKey` (one question or introduced word). Content
 * that arrives before the learner interacts still counts. From the first pointer or key press
 * the block height is held, so reveals, readings and edits extend below without moving the
 * question; only a viewport resize recomputes the offset from the held height.
 *
 * Feedback lifts the block only as far as needed (v0.14.11): when the question with its
 * feedback and actions would run past the bottom of the screen (on phones, past the action
 * footer), the space above the question shrinks by the overflow, down to a small fixed top
 * spacing, so no space is wasted above it while Continue is out of reach. When it still does not
 * fit, the page scrolls naturally. The next question starts from its centered position again.
 * Below the desktop breakpoint the stage has no box (`display: contents`); the lift applies to
 * the question area's top spacing (`--stage-lift`).
 *
 * On phones the answer choices sit closer to the thumb when there is room (v0.17.0, 73A): the free
 * space above the footer goes between the prompt and the choices (`--thumb-offset`). It is the
 * first space given back when a reading or feedback needs it, before the lift.
 *
 * The stage also provides the phone action footer's slots (ExerciseFooter.tsx).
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
    // The centered offset (desktop) or the question area's own top spacing (other layouts),
    // before any lift, and the lift applied.
    let base = 0;
    let spacing = 0;
    let lift = 0;
    /** Phone choices: the space moved above them, and how much of it is in use. */
    let thumb = 0;
    const area = () => node.querySelector<HTMLElement>(':scope > .question-area');
    const fit = () => {
      const desktop = matchMedia(DESKTOP).matches;
      const phone = matchMedia(PHONE_FOOTER).matches;
      const actions = node.querySelector<HTMLElement>('.exercise-footer');
      if (phone && actions) node.style.setProperty('--footer-height', `${actions.offsetHeight}px`);
      let next = 0;
      const feedback = !!node.querySelector('.feedback');
      if (feedback || thumb) {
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
        const room = !feedback ? 0 : desktop ? base : Math.max(0, spacing - MIN_TOP);
        next = Math.min(thumb + room, Math.max(0, Math.ceil(bottom + lift - allowed)));
      }
      if (next === lift) return;
      lift = next;
      if (desktop) node.style.setProperty('--stage-offset', `${base - lift}px`);
      else {
        node.style.setProperty('--thumb-offset', `${Math.max(0, thumb - lift)}px`);
        node.style.setProperty('--stage-lift', `${Math.max(0, lift - thumb)}px`);
      }
    };
    const place = () => {
      node.style.removeProperty('--stage-lift');
      node.style.removeProperty('--thumb-offset');
      lift = 0;
      thumb = 0;
      if (!matchMedia(DESKTOP).matches) {
        node.style.removeProperty('--stage-offset');
        const question = area();
        spacing = question ? parseFloat(getComputedStyle(question).paddingTop) : 0;
        const footer = node.querySelector<HTMLElement>('.exercise-footer');
        if (
          question?.dataset.renderer === 'choice' &&
          footer &&
          matchMedia(PHONE_FOOTER).matches &&
          !node.querySelector('.feedback')
        ) {
          const end = question.getBoundingClientRect().bottom + scrollY;
          thumb = Math.max(0, Math.floor(innerHeight - footer.offsetHeight - end));
          node.style.setProperty('--thumb-offset', `${thumb}px`);
        }
        fit();
        return;
      }
      const box = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      if (!held || !block) block = box.height - parseFloat(style.paddingTop);
      const feedback = parseFloat(style.getPropertyValue('--feedback-expected')) || 0;
      const main = node.closest('.main');
      const bottom = main ? parseFloat(getComputedStyle(main).paddingBottom) : 0;
      const space = innerHeight - (box.top + scrollY) - bottom - block;
      base = Math.max(0, Math.floor((space - feedback) / 2));
      node.style.setProperty('--stage-offset', `${base}px`);
      fit();
    };
    const hold = () => {
      held = true;
    };
    place();
    // Before the learner interacts, content that arrives with a render still re-centers the block.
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
