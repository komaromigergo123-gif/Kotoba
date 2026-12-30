import type { CSSProperties } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import type { Design } from './catalog';
const palettes = [
  ['Iris', '#14141b', '#f4f3fa', '#ad99ff', '#6846ca'],
  ['Graphite', '#232528', '#f4f4f0', '#f4c559', '#875900'],
  ['Clay', '#282321', '#f8f3e8', '#f59b83', '#a33c28'],
  ['Sound', '#0c1820', '#f1f7f8', '#64dfc8', '#007564'],
  ['Moss', '#17211e', '#f2f5ee', '#bddb95', '#436933'],
  ['Lake', '#121c2c', '#f0f5fc', '#81bcff', '#1d60aa'],
];
const modes = ['Light', 'Dark', 'OLED', 'System'];
const faces = ['DM Sans', 'IBM Plex Mono', 'Source Serif', 'Space Grotesk'];
const japanese = ['Gothic', 'Mincho', 'Klee One'];
const fonts = [
  'Gothic,"Hiragino Kaku Gothic ProN","Yu Gothic","Noto Sans CJK JP","Meiryo",sans-serif',
  'Mincho,"Hiragino Mincho ProN","Yu Mincho","Noto Serif CJK JP","MS Mincho",serif',
  'Klee,"Hiragino Maru Gothic ProN","Yu Gothic UI","Meiryo","Noto Sans CJK JP",sans-serif',
];
export function defaults(d: Design) {
  const preset = 'ABCD'.indexOf(d);
  return {
    preset,
    mode: d === 'C' ? 'Light' : 'Dark',
    accent: '',
    bg: '',
    font: preset,
    jp: d === 'C' ? 1 : 0,
    size: 100,
    compact: d === 'D',
    motion: true,
    sound: false,
    cat: d === 'C',
    hints: true,
  };
}
export type Preferences = ReturnType<typeof defaults>;
export type Patch = (update: Partial<Preferences>) => void;
export function loadPrefs(d: Design) {
  const base = defaults(d);
  try {
    const p = JSON.parse(sessionStorage.getItem('study26-' + d) || 'null');
    if (
      !p ||
      !(p.preset in palettes) ||
      !modes.includes(p.mode) ||
      !(p.font in faces) ||
      !(p.jp in fonts) ||
      !(p.size >= 85 && p.size <= 130) ||
      ![p.accent, p.bg].every((c) => !c || /^#[\da-f]{6}$/i.test(c))
    )
      return base;
    return { ...base, ...p } as Preferences;
  } catch {
    return base;
  }
}
function lum(hex: string) {
  const linear = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}
function contrast(a: string, b: string) {
  const x = lum(a) + 0.05,
    y = lum(b) + 0.05;
  return Math.max(x / y, y / x);
}
export function colors(p: Preferences, systemDark: boolean) {
  const palette = palettes[p.preset];
  const lightMode = p.mode === 'Light' || (p.mode === 'System' && !systemDark);
  const bg = p.mode === 'OLED' ? '#000000' : p.bg || palette[lightMode ? 2 : 1];
  const light = lum(bg) > 0.179;
  const ink = light ? '#000000' : '#ffffff';
  const normal = light ? '#211f24' : '#f6f5f9';
  const custom = !!p.bg && p.mode !== 'OLED';
  const text = custom ? ink : normal;
  const accent = p.accent || palette[light ? 4 : 3];
  const safe = (color: string) => (contrast(color, bg) >= 4.5 ? color : ink);
  const style = {
    '--bg': bg,
    '--text': text,
    '--ink': ink,
    '--accent': safe(accent),
    '--color': accent,
    '--english': safe(light ? '#195caa' : '#83bcff'),
    '--kana': safe(light ? '#7445b4' : '#c3a9ff'),
    '--good': safe(light ? '#177051' : '#81ddb4'),
    '--bad': safe(light ? '#af372e' : '#ff9997'),
    '--ui': faces[p.font] + ',system-ui,sans-serif',
    '--ja': fonts[p.jp],
    '--scale': p.size / 100,
    '--gap': p.compact ? '12px' : '20px',
    '--row': p.compact ? '50px' : '64px',
    '--wash': custom ? '0%' : '4%',
    '--secondary': custom ? '100%' : '68%',
    colorScheme: light ? 'light' : 'dark',
  } as CSSProperties;
  return { style, bg, accent, adjusted: safe(accent) !== accent };
}
export function Appearance({
  p,
  patch,
  d,
  systemDark,
}: {
  p: Preferences;
  patch: Patch;
  d: Design;
  systemDark: boolean;
}) {
  const { bg, accent, adjusted } = colors(p, systemDark);
  return (
    <div className="settings">
      <aside className="sample box">
        <span className="eyebrow">Live preview</span>
        <div lang="ja" className="sampleWord">
          <ruby>
            終電<rt>しゅうでん</rt>
          </ruby>
        </div>
        <div className="previewLabel">Answer in English</div>
        <div className="sampleField">
          last train <Check size={18} />
        </div>
        <button className="ghost reset" onClick={() => patch(defaults(d))}>
          <RotateCcw />
          Reset to defaults
        </button>
      </aside>
      <section>
        <div className="seg">
          {modes.map((mode) => (
            <button
              key={mode}
              aria-pressed={p.mode === mode}
              onClick={() => patch({ mode, bg: '' })}
            >
              {mode}
            </button>
          ))}
        </div>
        <h3>Palette</h3>
        <div className="palettes">
          {palettes.map(([name, dark, light, hi, lo], preset) => {
            const day = p.mode === 'Light' || (p.mode === 'System' && !systemDark);
            return (
              <button
                key={name}
                onClick={() => patch({ preset, bg: '', accent: '' })}
                aria-pressed={p.preset === preset && !p.bg && !p.accent}
                style={{ background: day ? light : dark, color: day ? lo : hi }}
              >
                <span lang="ja">言</span>
                {name}
                {p.preset === preset && !p.bg && !p.accent && <Check size={15} />}
              </button>
            );
          })}
        </div>
        <div className="row colors">
          <label>
            Accent
            <input
              type="color"
              value={accent}
              onChange={(e) => patch({ accent: e.target.value })}
            />
          </label>
          <label>
            Background
            <input
              type="color"
              disabled={p.mode === 'OLED'}
              value={bg}
              onChange={(e) => patch({ bg: e.target.value })}
            />
          </label>
        </div>
        {adjusted && <p role="status">Accent text adjusted for contrast.</p>}
        <h3>Type & spacing</h3>
        {(
          [
            ['Japanese', 'jp', japanese],
            ['Interface', 'font', faces],
          ] as const
        ).map(([name, key, options]) => (
          <label key={name}>
            {name}
            <select
              aria-label={name}
              value={p[key]}
              onChange={(e) => patch({ [key]: Number(e.target.value) })}
            >
              {options.map((f, i) => (
                <option key={f} value={i}>
                  {f}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label>
          Study text · {p.size}%
          <input
            type="range"
            min="85"
            max="130"
            step="5"
            value={p.size}
            onChange={(e) => patch({ size: Number(e.target.value) })}
          />
        </label>
        {(
          [
            ['Compact lists', 'compact'],
            ['Subtle transitions', 'motion'],
            ['Answer sound', 'sound'],
            ['Prompt hints', 'hints'],
            ['Black cat on Home & results', 'cat'],
          ] as const
        ).map(([name, key]) => (
          <label key={key}>
            {name}
            <input
              type="checkbox"
              role="switch"
              checked={p[key]}
              onChange={() => patch({ [key]: !p[key] })}
            />
          </label>
        ))}
      </section>
    </div>
  );
}
