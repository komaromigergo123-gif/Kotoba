import { cloneElement, useId, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';

export function Tooltip({
  label,
  children,
}: {
  label: string;
  children: ReactElement<{ 'aria-describedby'?: string; 'aria-label'?: string }>;
}) {
  const id = useId();
  const [anchor, setAnchor] = useState<HTMLElement>();
  const tooltip = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(undefined);
  const hovered = useRef(false);
  const focused = useRef(false);

  function hide() {
    window.clearTimeout(timer.current);
    setAnchor(undefined);
  }
  useLayoutEffect(() => () => window.clearTimeout(timer.current), []);
  useLayoutEffect(() => {
    if (!anchor || !tooltip.current) return;
    const bubble = tooltip.current;
    const trigger = anchor;
    function position() {
      const target = trigger.getBoundingClientRect();
      const bounds = bubble.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      const height = document.documentElement.clientHeight;
      const gap = 7;
      const edge = 8;
      const above = target.top - bounds.height - gap;
      const top =
        above >= edge
          ? above
          : Math.max(edge, Math.min(height - bounds.height - edge, target.bottom + gap));
      const left = Math.max(
        edge,
        Math.min(width - bounds.width - edge, target.left + (target.width - bounds.width) / 2),
      );
      Object.assign(bubble.style, { top: `${top}px`, left: `${left}px` });
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') hide();
    }
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('keydown', escape);
    };
  }, [anchor, label]);

  return (
    <span
      className="tooltip-trigger"
      onPointerEnter={(event) => {
        if (event.pointerType === 'touch') return;
        const button = event.currentTarget.querySelector('button');
        if (!button) return;
        hovered.current = true;
        timer.current = window.setTimeout(() => setAnchor(button), 350);
      }}
      onPointerLeave={() => {
        hovered.current = false;
        window.clearTimeout(timer.current);
        if (!focused.current) hide();
      }}
      onFocus={(event) => {
        if (!event.target.matches(':focus-visible')) return;
        focused.current = true;
        setAnchor(event.target);
      }}
      onBlur={() => {
        focused.current = false;
        if (!hovered.current) hide();
      }}
      onClick={hide}
    >
      {cloneElement(children, {
        'aria-describedby':
          [
            children.props['aria-describedby'],
            anchor && children.props['aria-label'] !== label ? id : undefined,
          ]
            .filter(Boolean)
            .join(' ') || undefined,
      })}
      {anchor &&
        createPortal(
          <div ref={tooltip} id={id} role="tooltip" className="action-tooltip">
            {label}
          </div>,
          document.body,
        )}
    </span>
  );
}
