import { useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * A prompt's Japanese word with its speaker beside it (v0.14.12). The word alone is centered in
 * the exercise content; the speaker hangs at its end without moving it, and room as wide as the
 * speaker is kept on both sides, so a long word wraps before the speaker could leave the content.
 * A reading shown over the word widens it evenly, so the word never moves sideways.
 */
export function PromptWord({ children, audio }: { children: ReactNode; audio?: ReactNode }) {
  const word = useRef<HTMLSpanElement>(null);
  const speaker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const element = speaker.current;
    if (!element) return;
    // The speaker's width changes with its shortcut hint and touch target.
    const measure = () =>
      word.current?.style.setProperty('--prompt-audio-room', `${element.offsetWidth}px`);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [!!audio]);
  return (
    <span ref={word} className="prompt-word">
      {children}
      {audio && (
        <span ref={speaker} className="prompt-audio">
          {audio}
        </span>
      )}
    </span>
  );
}
