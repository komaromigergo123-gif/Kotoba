import {
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { createPortal } from 'react-dom';

/**
 * The phone action footer (v0.14.11). Up to the mobile navigation width the exercise's primary
 * action (Check answer, Continue, the Mental recall and introduction choices) and Reveal answer
 * beneath it render in the footer with Undo and Finish session, which stays at the bottom of the
 * screen while the exercise scrolls above it. Wider layouts keep each action in place. An action
 * is rendered once, in one place.
 */
export const PHONE_FOOTER = '(max-width: 600px)';

export type FooterSlots = { primary: HTMLElement | null; secondary: HTMLElement | null };
export const FooterContext = createContext<{
  slots: FooterSlots;
  setSlots: Dispatch<SetStateAction<FooterSlots>>;
} | null>(null);

const subscribe = (listener: () => void) => {
  const query = matchMedia(PHONE_FOOTER);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
};
/** Whether the phone footer layout applies. */
export function usePhoneFooter() {
  return useSyncExternalStore(subscribe, () => matchMedia(PHONE_FOOTER).matches);
}

/** Renders its action in the phone footer slot, or in place on wider layouts. */
export function FooterSlot({
  slot = 'primary',
  children,
}: {
  slot?: keyof FooterSlots;
  children: ReactNode;
}) {
  const footer = useContext(FooterContext);
  const phone = usePhoneFooter();
  const target = footer?.slots[slot];
  return phone && target ? createPortal(children, target) : children;
}

/** The footer's slots; ExerciseActions places them above Undo and Finish session. */
export function FooterTargets() {
  const footer = useContext(FooterContext);
  const setSlots = footer?.setSlots;
  const refs = useMemo(() => {
    const set = (slot: keyof FooterSlots) => (node: HTMLDivElement | null) =>
      setSlots?.((slots) => (slots[slot] === node ? slots : { ...slots, [slot]: node }));
    return { primary: set('primary'), secondary: set('secondary') };
  }, [setSlots]);
  if (!footer) return null;
  return (
    <>
      <div className="exercise-footer-slot" data-slot="primary" ref={refs.primary} />
      <div className="exercise-footer-slot" data-slot="secondary" ref={refs.secondary} />
    </>
  );
}
