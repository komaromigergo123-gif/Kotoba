import { useId, useRef, type CSSProperties } from 'react';
import { useVoiceVolume, writeVolume } from './volume';

/**
 * Voice audio volume slider beneath the daily study indicator (v0.14.8). It only changes the
 * playback level: it never plays, requests or regenerates audio.
 */
export function VoiceVolume() {
  const volume = useVoiceVolume();
  const id = useId();
  const previous = useRef<HTMLElement | null>(null);
  return (
    <div className="voice-volume" style={{ '--volume': `${volume}%` } as CSSProperties}>
      <label htmlFor={id}>Voice audio</label>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        step={5}
        value={volume}
        aria-valuetext={`${volume}%`}
        onChange={(event) => writeVolume(Number(event.target.value))}
        onPointerDown={(event) => {
          // A mouse adjustment returns focus to where it was (an answer field, for example) or
          // releases it, so the keyboard workflow and exercise shortcuts continue. Touch and
          // keyboard keep native focus behavior.
          if (event.pointerType !== 'mouse') return;
          const slider = event.currentTarget;
          const active = document.activeElement;
          previous.current =
            active instanceof HTMLElement && active !== document.body && active !== slider
              ? active
              : null;
          window.addEventListener(
            'pointerup',
            () => {
              const target = previous.current;
              previous.current = null;
              if (document.activeElement !== slider) return;
              if (target?.isConnected) target.focus({ preventScroll: true });
              else slider.blur();
            },
            { once: true },
          );
        }}
      />
    </div>
  );
}
