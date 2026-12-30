import type { CSSProperties } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Field } from '../components/ui';
import { db } from '../db/database';
import {
  colorsOf,
  defaults,
  designNames,
  designs,
  interfaceFonts,
  japaneseFonts,
  modeNames,
  modes,
  paletteIds,
  palettes,
  TEXT_SIZES,
  type Design,
  type Mode,
  type Preferences,
} from './presets';
import {
  adjust,
  chooseDesign,
  resetDesign,
  useAppearance,
  usePreferences,
  useSystemDark,
} from './store';

/** Classic's own panel and accent, whose colors are in styles.css rather than in a palette. */
const CLASSIC = { dark: ['#19191f', '#a18af5'], light: ['#ffffff', '#6850bd'] } as const;
const swatch = (design: Design, light: boolean): CSSProperties => {
  const { palette } = defaults[design];
  const [background, color] =
    palette === 'original'
      ? CLASSIC[light ? 'light' : 'dark']
      : light
        ? [palettes[palette].light, palettes[palette].onLight]
        : [palettes[palette].dark, palettes[palette].onDark];
  return { background, color };
};

/**
 * Appearance (v0.18.0): a design, then what adjusts it. Everything applies at once to the whole
 * application, so the page is its own preview; the sample adds what only an exercise shows.
 */
export function AppearanceSettings() {
  const { settings, run } = useApp();
  const { design, changes } = useAppearance();
  const p = usePreferences();
  const systemDark = useSystemDark();
  const classic = design === 'classic';
  const colors = colorsOf(p, systemDark);
  const light = colors?.light ?? (p.mode === 'light' || (p.mode === 'system' && !systemDark));
  const own = CLASSIC[light ? 'light' : 'dark'];
  const accent = colors?.accent ?? own[1];
  const background = colors?.background ?? (light ? '#f6f5fa' : '#101015');
  const chooseMode = (mode: Mode) => {
    // Classic's theme stays the synchronized setting it always was; OLED exists on this device.
    if (!classic) return adjust({ mode, background: undefined });
    adjust({ mode: mode === 'oled' ? 'oled' : undefined, background: undefined });
    if (mode !== 'oled') void run(() => db.settings.update('user', { theme: mode }));
  };
  const fontField = <K extends 'font' | 'japanese'>(
    label: string,
    key: K,
    fonts: Record<Preferences[K], readonly [string, string]>,
  ) => (
    <Field label={label}>
      <select
        value={p[key]}
        onChange={(e) => adjust({ [key]: e.target.value } as Partial<Preferences>)}
      >
        {(Object.keys(fonts) as Preferences[K][]).map((id) => (
          <option key={id} value={id}>
            {fonts[id][0]}
          </option>
        ))}
      </select>
    </Field>
  );
  const sizeField = (label: string, key: 'studySize' | 'textSize') => (
    <label className="appearance-row">
      <span>
        {label} · {p[key]}%
      </span>
      <input
        type="range"
        className="range-slider"
        min={TEXT_SIZES.min}
        max={TEXT_SIZES.max}
        step={TEXT_SIZES.step}
        value={p[key]}
        style={
          {
            '--fill': (p[key] - TEXT_SIZES.min) / (TEXT_SIZES.max - TEXT_SIZES.min),
          } as CSSProperties
        }
        onChange={(e) => adjust({ [key]: Number(e.target.value) })}
      />
    </label>
  );
  const toggle = (label: string, key: 'compact' | 'sound' | 'cat') => (
    <label className="check-line">
      <input
        type="checkbox"
        checked={p[key]}
        onChange={(e) => adjust({ [key]: e.target.checked })}
      />
      {label}
    </label>
  );
  return (
    <div className="appearance-settings">
      <div className="appearance-controls">
        <section className="panel stack">
          <h2>Appearance</h2>
          <div className="design-options" role="group" aria-label="Design">
            {designs.map((id) => (
              <button
                type="button"
                className="design-option"
                key={id}
                aria-pressed={design === id}
                onClick={() => chooseDesign(id)}
              >
                <span
                  lang="ja"
                  aria-hidden="true"
                  style={swatch(id, defaults[id].mode === 'light')}
                >
                  言葉
                </span>
                <strong>
                  {designNames[id][0]}
                  {design === id && <Check size={15} aria-hidden="true" />}
                </strong>
                <small>{designNames[id][1]}</small>
              </button>
            ))}
          </div>
          <Field label="Theme">
            <select value={p.mode} onChange={(e) => chooseMode(e.target.value as Mode)}>
              {modes.map((mode) => (
                <option key={mode} value={mode}>
                  {modeNames[mode]}
                </option>
              ))}
            </select>
          </Field>
          <label className="check-line">
            <input
              type="checkbox"
              checked={settings.animations}
              onChange={(e) =>
                run(() => db.settings.update('user', { animations: e.target.checked }))
              }
            />
            Subtle animations
          </label>
        </section>
        <section className="panel stack">
          <h2>Colors</h2>
          <div className="palette-options" role="group" aria-label="Palette">
            {([...(classic ? ['original' as const] : []), ...paletteIds] as const).map((id) => {
              const chosen = p.palette === id && !p.accent && !p.background;
              const [paper, ink] =
                id === 'original'
                  ? own
                  : light
                    ? [palettes[id].light, palettes[id].onLight]
                    : [palettes[id].dark, palettes[id].onDark];
              return (
                <button
                  type="button"
                  key={id}
                  aria-pressed={chosen}
                  style={{ background: paper, color: ink }}
                  onClick={() => adjust({ palette: id, accent: undefined, background: undefined })}
                >
                  {id === 'original' ? 'Kotoba' : palettes[id].name}
                  {chosen && <Check size={15} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          <label className="appearance-row">
            <span>Accent color</span>
            <input
              type="color"
              value={accent}
              onChange={(e) => adjust({ accent: e.target.value })}
            />
          </label>
          <label className="appearance-row">
            <span>
              Background color
              {p.mode === 'oled' && <small>OLED is always black.</small>}
            </span>
            <input
              type="color"
              disabled={p.mode === 'oled'}
              value={background}
              onChange={(e) => adjust({ background: e.target.value })}
            />
          </label>
          <p className="muted" role="status">
            {colors?.adjusted &&
              'This accent is hard to read as text here, so text uses a readable color.'}
          </p>
        </section>
        <section className="panel stack">
          <h2>Text and spacing</h2>
          {fontField('Interface font', 'font', interfaceFonts)}
          {fontField('Japanese font', 'japanese', japaneseFonts)}
          {sizeField('Study text', 'studySize')}
          {sizeField('Interface text', 'textSize')}
          {toggle('Compact lists', 'compact')}
        </section>
        <section className="panel stack">
          <h2>Extras</h2>
          {toggle('Answer sounds', 'sound')}
          {toggle('Black cat on Home and results', 'cat')}
        </section>
        <p className="muted">
          {classic
            ? 'The Dark, Light or System theme and Subtle animations are synchronized. Everything else belongs to this device.'
            : 'Appearance belongs to this device. Only Subtle animations is synchronized.'}
        </p>
      </div>
      <aside className="panel appearance-preview" aria-label="Preview">
        <div className="question-area">
          <span className="appearance-preview-word" lang="ja">
            <ruby>
              言葉<rt>ことば</rt>
            </ruby>
          </span>
          <div className="answer-form" data-language="english">
            <span className="answer-language">
              <span className="answer-script" aria-hidden="true">
                Aa
              </span>
              Answer in English
            </span>
            <span className="answer-field">word</span>
          </div>
        </div>
        <Button variant="secondary" disabled={!changes[design]} onClick={resetDesign}>
          <RotateCcw size={16} aria-hidden="true" /> Reset {designNames[design][0]}
        </Button>
      </aside>
    </div>
  );
}
