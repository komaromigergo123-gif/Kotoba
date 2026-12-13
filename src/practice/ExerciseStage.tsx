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
 * The stage also provides the phone action footer's slots (ExerciseFooter.tsx).
 */
export function ExerciseStage({ layoutKey, children }: { layoutKey: string; children: ReactNode }) {
  const stage = useRef<HTMLDivElement>(null);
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
    const area = () => node.querySelector<HTMLElement>(':scope > .question-area');
    const fit = () => {
      const desktop = matchMedia(DESKTOP).matches;
      const phone = matchMedia(PHONE_FOOTER).matches;
      const actions = node.querySelector<HTMLElement>('.exercise-footer');
      if (phone && actions) node.style.setProperty('--footer-height', `${actions.offsetHeight}px`);
      let next = 0;
      if (node.querySelector('.feedback')) {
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
        const room = desktop ? base : Math.max(0, spacing - MIN_TOP);
        next = Math.min(room, Math.max(0, Math.ceil(bottom + lift - allowed)));
      }
      if (next === lift) return;
      lift = next;
      if (desktop) node.style.setProperty('--stage-offset', `${base - lift}px`);
      else node.style.setProperty('--stage-lift', `${lift}px`);
    };
    const place = () => {
      node.style.removeProperty('--stage-lift');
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
    const observer = new ResizeObserver(() => {
      if (!held && matchMedia(DESKTOP).matches) place();
      else fit();
    });
    const observed = [node, area(), node.querySelector('.exercise-footer')];
    for (const target of observed) if (target) observer.observe(target);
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
    <FooterContext.Provider value={{ slots, setSlots }}>
      <div className="exercise-stage" ref={stage}>
        {children}
      </div>
    </FooterContext.Provider>
  );
}
