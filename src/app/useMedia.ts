import { useSyncExternalStore } from 'react';

/** The phone layout, whose navigation sits at the bottom of the screen. */
export const PHONE = '(max-width: 600px)';
/**
 * A phone in either orientation (v0.17.0, decision 74): the phone layout, or a touch-only screen
 * no taller than a phone in landscape. Keyboard settings and shortcut hints are left out there;
 * a connected keyboard keeps working with the saved bindings.
 */
export const PHONE_DEVICE =
  '(max-width: 600px), (hover: none) and (pointer: coarse) and (max-height: 600px) and (max-width: 999px)';

export function useMedia(query: string) {
  return useSyncExternalStore(
    (change) => {
      const media = matchMedia(query);
      media.addEventListener('change', change);
      return () => media.removeEventListener('change', change);
    },
    () => matchMedia(query).matches,
    () => false,
  );
}
