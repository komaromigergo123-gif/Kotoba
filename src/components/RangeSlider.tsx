import { useRef, type CSSProperties, type InputHTMLAttributes } from 'react';

/**
 * The one slider of the application (PA-14): Voice audio in the top bar, Voice audio volume and
 * Playback speed in Settings → Audio. A slim accent fill on a muted track with a round thumb.
 * The fill ends at the thumb's center and the thumb stays inside the track, so 0% and 100% sit
 * flush with the track ends without a sliver or an overhang. Values and ranges are the caller's.
 */
export function RangeSlider({
  value,
  min,
  max,
  onValue,
  restoreFocus = false,
  className,
  style,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'min' | 'max' | 'type' | 'onChange'> & {
  value: number;
  min: number;
  max: number;
  onValue: (value: number) => void;
  /** A mouse adjustment returns focus to where it was, so typing and shortcuts continue. */
  restoreFocus?: boolean;
}) {
  const previous = useRef<HTMLElement | null>(null);
  const fill = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
  return (
    <input
      {...props}
      type="range"
      className={className ? `range-slider ${className}` : 'range-slider'}
      style={{ ...style, '--fill': fill } as CSSProperties}
      min={min}
      max={max}
      value={value}
      onChange={(event) => onValue(Number(event.target.value))}
      onPointerDown={(event) => {
        props.onPointerDown?.(event);
        // Touch and keyboard keep native focus behavior.
        if (!restoreFocus || event.pointerType !== 'mouse') return;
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
  );
}
