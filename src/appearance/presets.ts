import { z } from 'zod';

/**
 * Appearance (v0.18.0, issue #27 phase 6): complete designs a learner can choose, and the settings
 * that adjust them. The four designs come from the approved prototypes on
 * `codex/kotoba-design-study-26`; Classic is Kotoba as it was and stays the default. A design is
 * tokens, a style sheet and, on Home and in practice, a layout. Learning, data, navigation and
 * accessibility never depend on it.
 */
export const designs = ['classic', 'refined', 'cadence', 'paper', 'playback'] as const;
export type Design = (typeof designs)[number];
export const designNames: Record<Design, [name: string, summary: string]> = {
  classic: ['Classic', 'Kotoba as you know it'],
  refined: ['Refined', 'Side navigation, clear panels and your recent words'],
  cadence: ['Cadence', 'Text without panels. The question sits left, the answer right'],
  paper: ['Paper', 'A typeset page, warm paper and a cat'],
  playback: ['Playback', 'Sentences as subtitles and a log of the session'],
};

export const modes = ['dark', 'light', 'oled', 'system'] as const;
export type Mode = (typeof modes)[number];
export const modeNames: Record<Mode, string> = {
  dark: 'Dark',
  light: 'Light',
  oled: 'OLED',
  system: 'System',
};

type Palette = { name: string; dark: string; light: string; onDark: string; onLight: string };
export const palettes = {
  iris: { name: 'Iris', dark: '#14141b', light: '#f4f3fa', onDark: '#ad99ff', onLight: '#6846ca' },
  graphite: {
    name: 'Graphite',
    dark: '#232528',
    light: '#f4f4f0',
    onDark: '#f4c559',
    onLight: '#875900',
  },
  clay: { name: 'Clay', dark: '#282321', light: '#f8f3e8', onDark: '#f59b83', onLight: '#a33c28' },
  sound: {
    name: 'Sound',
    dark: '#0c1820',
    light: '#f1f7f8',
    onDark: '#64dfc8',
    onLight: '#007564',
  },
  moss: { name: 'Moss', dark: '#17211e', light: '#f2f5ee', onDark: '#bddb95', onLight: '#436933' },
  lake: { name: 'Lake', dark: '#121c2c', light: '#f0f5fc', onDark: '#81bcff', onLight: '#1d60aa' },
} satisfies Record<string, Palette>;
export type PaletteId = keyof typeof palettes;
export const paletteIds = Object.keys(palettes) as PaletteId[];

export const interfaceFonts = {
  system: ['System', "Inter, 'Segoe UI', 'Noto Sans JP', 'Yu Gothic UI', Meiryo, sans-serif"],
  dmSans: ['DM Sans', "'DM Sans Variable', system-ui, 'Noto Sans JP', sans-serif"],
  plexMono: ['IBM Plex Mono', "'IBM Plex Mono', ui-monospace, Consolas, monospace"],
  sourceSerif: ['Source Serif', "'Source Serif 4 Variable', Georgia, 'Noto Serif JP', serif"],
  spaceGrotesk: [
    'Space Grotesk',
    "'Space Grotesk Variable', system-ui, 'Noto Sans JP', sans-serif",
  ],
} as const;
export const japaneseFonts = {
  system: ['System', ''],
  gothic: [
    'Gothic',
    "'BIZ UDGothic', 'Hiragino Kaku Gothic ProN', 'Yu Gothic', 'Noto Sans CJK JP', Meiryo, sans-serif",
  ],
  mincho: [
    'Mincho',
    "'Shippori Mincho', 'Hiragino Mincho ProN', 'Yu Mincho', 'Noto Serif CJK JP', 'MS Mincho', serif",
  ],
  klee: [
    'Klee One',
    "'Klee One', 'Hiragino Maru Gothic ProN', 'Yu Gothic UI', Meiryo, 'Noto Sans CJK JP', sans-serif",
  ],
} as const;
export type InterfaceFont = keyof typeof interfaceFonts;
export type JapaneseFont = keyof typeof japaneseFonts;

export const TEXT_SIZES = { min: 85, max: 130, step: 5 } as const;
const color = z.string().regex(/^#[\da-f]{6}$/i);
const size = z.number().int().min(TEXT_SIZES.min).max(TEXT_SIZES.max);
const preferencesSchema = z.object({
  /** Classic follows the Theme setting instead, as it always did; it only adds OLED here. */
  mode: z.enum(modes),
  /** `original` keeps Classic's own colors. */
  palette: z.enum(['original', ...paletteIds]),
  accent: color.optional(),
  background: color.optional(),
  font: z.enum(Object.keys(interfaceFonts) as [InterfaceFont]),
  japanese: z.enum(Object.keys(japaneseFonts) as [JapaneseFont]),
  /** Prompts, answers and feedback, in percent. */
  studySize: size,
  /** Everything else, in percent. */
  textSize: size,
  compact: z.boolean(),
  sound: z.boolean(),
  cat: z.boolean(),
});
export type Preferences = z.infer<typeof preferencesSchema>;

const base: Preferences = {
  mode: 'dark',
  palette: 'original',
  font: 'system',
  japanese: 'system',
  studySize: 100,
  textSize: 100,
  compact: false,
  sound: false,
  cat: false,
};
export const defaults: Record<Design, Preferences> = {
  classic: base,
  refined: { ...base, palette: 'iris', font: 'dmSans', japanese: 'gothic' },
  cadence: { ...base, palette: 'graphite', font: 'plexMono', japanese: 'gothic' },
  paper: {
    ...base,
    mode: 'light',
    palette: 'clay',
    font: 'sourceSerif',
    japanese: 'mincho',
    cat: true,
  },
  playback: {
    ...base,
    palette: 'sound',
    font: 'spaceGrotesk',
    japanese: 'gothic',
    compact: true,
  },
};

/** What this device keeps: the chosen design, and only what differs from each design's defaults. */
export type Appearance = { design: Design; changes: Partial<Record<Design, Partial<Preferences>>> };
export function readAppearance(text: string | null): Appearance {
  const fresh: Appearance = { design: 'classic', changes: {} };
  if (!text) return fresh;
  try {
    const saved = JSON.parse(text) as Partial<Appearance>;
    if (!designs.includes(saved.design as Design)) return fresh;
    const changes: Appearance['changes'] = {};
    for (const design of designs) {
      const kept: Record<string, unknown> = {};
      // One unknown or damaged value, such as a newer version's, never discards the others.
      for (const [name, value] of Object.entries(saved.changes?.[design] ?? {})) {
        const schema = preferencesSchema.shape[name as keyof Preferences];
        if (schema?.safeParse(value).success) kept[name] = value;
      }
      if (Object.keys(kept).length) changes[design] = kept;
    }
    return { design: saved.design as Design, changes };
  } catch {
    return fresh;
  }
}
export const preferencesOf = ({ design, changes }: Appearance, of = design): Preferences => ({
  ...defaults[of],
  ...changes[of],
});

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string) {
  const [x, y] = [luminance(a) + 0.05, luminance(b) + 0.05];
  return Math.max(x / y, y / x);
}
/** `share` of `over` on `under`, as a plain color, so its contrast can be known. */
export function mix(over: string, under: string, share: number) {
  const channel = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
  return `#${[1, 3, 5]
    .map((i) =>
      Math.round(channel(over, i) * share + channel(under, i) * (1 - share))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

export type Colors = {
  light: boolean;
  background: string;
  accent: string;
  /** The accent as text would be hard to read here, so text uses a readable color instead. */
  adjusted: boolean;
  tokens: Record<string, string>;
};
/** The colors of one appearance as the application's tokens; undefined for Classic's own. */
export function colorsOf(p: Preferences, systemDark: boolean): Colors | undefined {
  const day = p.mode === 'light' || (p.mode === 'system' && !systemDark);
  if (p.palette === 'original' && !p.accent && !p.background && p.mode !== 'oled') return undefined;
  const palette: Palette =
    p.palette === 'original'
      ? { name: '', dark: '#101015', light: '#f6f5fa', onDark: '#a18af5', onLight: '#6850bd' }
      : palettes[p.palette];
  const custom = !!p.background && p.mode !== 'oled';
  const background =
    p.mode === 'oled' ? '#000000' : (p.background ?? (day ? palette.light : palette.dark));
  const light = luminance(background) > 0.179;
  const ink = light ? '#000000' : '#ffffff';
  const text = custom ? ink : light ? '#211f24' : '#f6f5f9';
  const accent = p.accent ?? (light ? palette.onLight : palette.onDark);
  const panel = custom ? background : mix(ink, background, p.mode === 'oled' ? 0.07 : 0.04);
  // Readable on the page and on panels, whichever is harder.
  const readable = (value: string) =>
    Math.min(contrast(value, background), contrast(value, panel)) >= 4.5 ? value : ink;
  const safe = readable(accent);
  // A label on the accent uses whichever end of the scale can be read on it.
  const onAccent = contrast(background, accent) >= 4.5 ? background : inkOn(accent);
  const good = readable(light ? '#177051' : '#81ddb4');
  const bad = readable(light ? '#af372e' : '#ff9997');
  const amber = readable(light ? '#8a5300' : '#f0b45a');
  const kana = readable(light ? '#11695f' : '#6fcfc0');
  const line = (share: number) => mix(ink, background, share);
  const tokens = {
    '--bg': background,
    '--panel': panel,
    '--panel-hover': mix(ink, background, 0.09),
    '--input': background,
    '--text': text,
    '--muted': custom ? readable(mix(ink, background, 0.8)) : mix(text, background, 0.7),
    '--border': line(0.14),
    '--action-border': line(custom ? 0.5 : 0.34),
    '--accent': safe,
    '--accent-fill': accent,
    // Away from the label's color, so a hovered button is never harder to read.
    '--accent-fill-hover': mix(
      luminance(onAccent) > luminance(accent) ? '#000000' : '#ffffff',
      accent,
      0.12,
    ),
    '--on-accent': onAccent,
    '--accent-dim': mix(accent, background, 0.13),
    '--accent-border': accent,
    '--accent-line': mix(accent, background, 0.55),
    '--brand': accent,
    '--on-brand': onAccent,
    '--green': good,
    '--red': bad,
    '--amber': amber,
    '--amber-dim': mix(amber, background, 0.16),
    '--success-line': good,
    '--success-tint': mix(good, background, 0.1),
    '--danger-line': bad,
    '--danger-tint': mix(bad, background, 0.1),
    '--danger-panel-border': mix(bad, background, 0.35),
    '--dialog-border': line(0.24),
    '--answer-english': readable(light ? '#195caa' : '#83bcff'),
    '--answer-kana': kana,
    '--answer-japanese': readable(light ? '#7445b4' : '#c3a9ff'),
  };
  return { light, background, accent, adjusted: safe !== accent, tokens };
}
const inkOn = (fill: string) =>
  contrast('#ffffff', fill) >= contrast('#000000', fill) ? '#ffffff' : '#000000';
