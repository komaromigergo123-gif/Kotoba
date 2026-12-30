import { describe, expect, it } from 'vitest';
import {
  colorsOf,
  contrast,
  defaults,
  designs,
  modes,
  paletteIds,
  preferencesOf,
  readAppearance,
  type Preferences,
} from './presets';

const TEXT = [
  '--text',
  '--muted',
  '--accent',
  '--green',
  '--red',
  '--amber',
  '--answer-english',
  '--answer-kana',
  '--answer-japanese',
];
const check = (p: Preferences, dark: boolean, label: string) => {
  const colors = colorsOf(p, dark)!;
  const { tokens } = colors;
  for (const name of TEXT)
    for (const surface of ['--bg', '--panel'])
      expect(
        contrast(tokens[name], tokens[surface]),
        `${label} ${name} on ${surface}`,
      ).toBeGreaterThanOrEqual(4.5);
  for (const fill of ['--accent-fill', '--accent-fill-hover'])
    expect(
      contrast(tokens['--on-accent'], tokens[fill]),
      `${label} on ${fill}`,
    ).toBeGreaterThanOrEqual(4.5);
  return colors;
};

describe('appearance', () => {
  it('keeps the present design for everyone who has not chosen another', () => {
    const fresh = readAppearance(null);
    expect(fresh).toEqual({ design: 'classic', changes: {} });
    // No token at all: Classic is exactly the style sheet it always was.
    for (const mode of ['dark', 'light', 'system'] as const)
      expect(colorsOf({ ...preferencesOf(fresh), mode }, true)).toBeUndefined();
  });

  it('is readable in every design, palette and mode', () => {
    for (const design of designs)
      for (const palette of [
        ...paletteIds,
        ...(design === 'classic' ? (['original'] as const) : []),
      ])
        for (const mode of modes)
          for (const dark of [true, false]) {
            const p = { ...defaults[design], palette, mode };
            if (palette === 'original' && mode !== 'oled') continue;
            const colors = check(p, dark, `${palette} ${mode}`);
            const { tokens } = colors;
            expect(
              new Set(
                ['--answer-english', '--answer-kana', '--answer-japanese'].map((n) => tokens[n]),
              ).size,
            ).toBe(3);
          }
  });

  it('corrects any custom accent and background', () => {
    const values = [
      '#000000',
      '#ffffff',
      '#ff0000',
      '#ffff00',
      '#0000ff',
      '#777777',
      '#767676',
      '#00ff88',
      '#fa8072',
    ];
    let adjusted = 0;
    for (const background of [undefined, ...values])
      for (const accent of [undefined, ...values])
        for (const mode of ['dark', 'light', 'oled'] as const) {
          const colors = check(
            { ...defaults.refined, mode, accent, background },
            true,
            `${accent} on ${background} ${mode}`,
          );
          if (colors.adjusted) adjusted++;
        }
    expect(adjusted).toBeGreaterThan(0);
  });

  it('is black in OLED whatever background was chosen', () => {
    expect(
      colorsOf({ ...defaults.paper, mode: 'oled', background: '#ffffff' }, false)?.background,
    ).toBe('#000000');
  });

  it('reads damaged, partial and newer saved values without losing the rest', () => {
    for (const text of ['', '{', 'null', '[]', '{"design":"neon"}', '7'])
      expect(readAppearance(text)).toEqual({ design: 'classic', changes: {} });
    expect(
      readAppearance(
        JSON.stringify({
          design: 'paper',
          changes: {
            paper: { studySize: 115, accent: 'red', font: 'comic', cat: false, later: 1 },
            refined: { textSize: 900 },
            neon: { cat: true },
          },
        }),
      ),
    ).toEqual({ design: 'paper', changes: { paper: { studySize: 115, cat: false } } });
  });

  it('keeps changes per design over that design’s defaults', () => {
    const saved = readAppearance(
      JSON.stringify({
        design: 'cadence',
        changes: { cadence: { compact: true }, paper: { cat: false } },
      }),
    );
    expect(preferencesOf(saved)).toEqual({ ...defaults.cadence, compact: true });
    expect(preferencesOf(saved, 'paper').cat).toBe(false);
    expect(preferencesOf(saved, 'refined')).toEqual(defaults.refined);
  });
});
