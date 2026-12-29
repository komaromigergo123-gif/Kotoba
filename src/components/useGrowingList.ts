import { useCallback, useEffect, useRef, useState } from 'react';

const STEP = 60;
/** Rows are added this far below the screen, so scrolling never meets the end of the list. */
const AHEAD = '1500px';

/**
 * A long list drawn as far as it was scrolled (v0.17.7): it looks and scrolls like the whole
 * list, but a pack of thousands of words opens as fast as a small one. `key` names what is
 * listed; another list starts from its beginning.
 */
export function useGrowingList<T>(items: readonly T[], key = '') {
  const [grown, setGrown] = useState({ key, count: STEP });
  const count = grown.key === key ? grown.count : STEP;
  const more = count < items.length;
  const observer = useRef<IntersectionObserver>(undefined);
  useEffect(() => () => observer.current?.disconnect(), []);
  /** Goes on an empty element after the last row. */
  const end = useCallback(
    (element: Element | null) => {
      observer.current?.disconnect();
      if (!element || !more) return;
      observer.current = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting))
            setGrown({ key, count: count + Math.max(STEP, count) });
        },
        { rootMargin: AHEAD },
      );
      observer.current.observe(element);
    },
    [more, key, count],
  );
  return { shown: more ? items.slice(0, count) : items, end, more };
}
