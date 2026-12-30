import { createRoot } from 'react-dom/client';
import { useEffect, useRef, useState } from 'react';
import {
  Smartphone,
  Monitor,
  Maximize2,
  Images,
  PanelTopClose,
  PanelTopOpen,
  Cat,
} from 'lucide-react';
import { activities, designs, screens, initial, type Route } from './catalog';
import './lab.css';
const choices = { fit: [0, 0], phone: [390, 844], desktop: [1440, 900] };
const start = initial();
const url = './app.html?' + new URLSearchParams(start);
function Lab() {
  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLElement>(null);
  const [route, set] = useState(start);
  const [reference, show] = useState(false);
  const [size, select] = useState<keyof typeof choices>('fit');
  const [open, toggle] = useState(true);
  const [cat, mascot] = useState(false);
  const [bounds, resize] = useState([innerWidth, innerHeight]);
  const [w, h] = choices[size];
  const scale = w ? Math.min(1, bounds[0] / w, bounds[1] / h) : 1;
  useEffect(() => {
    const resizeLab = () => {
      const v = visualViewport;
      document.documentElement.style.setProperty('--height', (v?.height || innerHeight) + 'px');
      document.documentElement.style.setProperty('--offset', (v?.offsetTop || 0) + 'px');
    };
    resizeLab();
    visualViewport?.addEventListener('resize', resizeLab);
    visualViewport?.addEventListener('scroll', resizeLab);
    const observer = new ResizeObserver(([e]) =>
      resize([e.contentRect.width, e.contentRect.height]),
    );
    observer.observe(stage.current!);
    const receive = (e: MessageEvent) => {
      if (
        e.source === frame.current?.contentWindow &&
        e.origin === location.origin &&
        e.data?.route
      ) {
        set(e.data.route);
        mascot(e.data.cat);
      }
    };
    window.addEventListener('message', receive);
    return () => {
      observer.disconnect();
      visualViewport?.removeEventListener('resize', resizeLab);
      visualViewport?.removeEventListener('scroll', resizeLab);
      window.removeEventListener('message', receive);
    };
  }, []);
  function change(v: Partial<Route>) {
    const next = { ...route, ...v };
    set(next);
    if (v.design) show(false);
    frame.current?.contentWindow?.postMessage({ change: v }, location.origin);
    if (!reference || v.design) frame.current?.focus();
  }
  const device = (w || bounds[0]) < 700 ? 'phone' : 'desktop';
  const { screen, kind } = route;
  const shot = screen === 'exercise' ? kind : screen;
  return (
    <>
      <header hidden={!open}>
        <strong>
          Kotoba <span>Study</span>
        </strong>
        <nav>
          {Object.entries(designs).map(([id, name]) => (
            <button
              key={id}
              title={name}
              aria-pressed={!reference && id === route.design}
              onClick={() => change({ design: id as Route['design'] })}
            >
              {id}
              <span> · {name}</span>
            </button>
          ))}
          <button
            title="Release screenshot"
            aria-pressed={reference}
            onClick={() => show(!reference)}
          >
            Current
          </button>
        </nav>
        <select
          aria-label="Screen"
          value={screen}
          onChange={(e) => change({ screen: e.target.value as Route['screen'] })}
        >
          {Object.entries(screens).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select
          aria-label="Try exercise"
          value={screen === 'exercise' ? kind : ''}
          onChange={(e) => change({ kind: e.target.value as Route['kind'], screen: 'exercise' })}
        >
          <option value="" disabled>
            Try exercise
          </option>
          {Object.entries(activities).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <div className="devices">
          <button
            className="catToggle"
            title="Black cat on Home and results"
            aria-pressed={cat}
            aria-label="Toggle black cat"
            onClick={() => {
              show(false);
              frame.current?.contentWindow?.postMessage({ change: { cat: !cat } }, location.origin);
            }}
          >
            <Cat />
          </button>
          {(
            [
              ['fit', Maximize2, 'Fit window'],
              ['phone', Smartphone, '390 × 844'],
              ['desktop', Monitor, '1440 × 900'],
            ] as const
          ).map(([id, Icon, label]) => (
            <button
              key={id}
              title={label}
              aria-label={label}
              onClick={() => select(size === id ? 'fit' : id)}
              aria-pressed={size === id}
            >
              <Icon />
            </button>
          ))}
          <a
            title="Screenshot gallery"
            aria-label="Screenshot gallery"
            href="./gallery/index.html"
            target="_blank"
            rel="noreferrer"
          >
            <Images />
          </a>
        </div>
        <button
          aria-label="Hide controls"
          title="Hide comparison controls"
          onClick={() => toggle(false)}
        >
          <PanelTopClose />
        </button>
      </header>
      {!open && (
        <button
          className="restore"
          title="Show controls"
          aria-label="Show controls"
          onClick={() => toggle(true)}
        >
          <PanelTopOpen />
        </button>
      )}
      <main ref={stage} className={w ? 'scaled' : ''}>
        <div
          className="viewport"
          style={{
            width: w || '100%',
            height: h || '100%',
            transform: 'translate(-50%, -50%) scale(' + scale + ')',
          }}
        >
          <iframe
            ref={frame}
            title="Interactive Kotoba prototype"
            src={url}
            style={{ visibility: reference ? 'hidden' : 'visible' }}
          />
          {reference && (
            <section key={shot}>
              <label>
                v0.17.7 · {device} capture ·{' '}
                {screen === 'exercise' ? activities[kind] : screens[screen]} · read only
              </label>
              <img
                alt="Released Kotoba with starter or test vocabulary"
                src={'./reference/' + device + '-' + shot + '.webp'}
              />
            </section>
          )}
        </div>
      </main>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<Lab />);
