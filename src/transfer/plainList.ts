import Papa from 'papaparse';
import { japanese, type Word } from '../domain/models';

/**
 * Ordinary word lists (v0.17.0, decision 49): pasted text, a CSV or TSV file or a worksheet
 * without Kotoba's own columns. The columns are detected, shown with samples and editable before
 * anything is matched with the library; no JSON is needed for a simple meaning.
 */
export const listRoles = {
  japanese: 'Japanese',
  reading: 'Reading',
  meaning: 'English meaning',
  answers: 'Other accepted answers',
  tags: 'Tags',
  notes: 'Note',
  sentence: 'Example sentence',
  translation: 'Sentence translation',
  skip: 'Leave out',
} as const;
export type ListRole = keyof typeof listRoles;
export interface WordList {
  cells: string[][];
  /** The first row names the columns instead of holding a word. */
  header: boolean;
  roles: ListRole[];
}

const KANJI = /[\p{Script=Han}々〆ヶ]/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}ー]/u;
const LATIN = /\p{Script=Latin}/u;
const kanaOnly = (value: string) =>
  KANA.test(value) && !KANJI.test(value) && !LATIN.test(value.normalize('NFKC'));

const names: [RegExp, ListRole][] = [
  [/^(?:example )?(?:sentence|例文)(?: \(?japanese\)?)?$/, 'sentence'],
  [/^(?:sentence|example) (?:translation|english|meaning)$|^例文訳$/, 'translation'],
  [
    /^(?:japanese|word|words|vocabulary|vocab|expression|kanji|term|front|単語|言葉|語|語彙|漢字|日本語)$/,
    'japanese',
  ],
  [
    /^(?:reading|kana|hiragana|furigana|yomi|pronunciation|読み|読み方|よみ|かな|ふりがな|振り仮名)$/,
    'reading',
  ],
  [/^(?:meanings?|english|translations?|definitions?|gloss|back|意味|英語|訳)$/, 'meaning'],
  [/^(?:accepted answers|other accepted answers|alternatives|synonyms)$/, 'answers'],
  [/^(?:tags?|categor(?:y|ies)|タグ)$/, 'tags'],
  [/^(?:notes?|comments?|remarks?|メモ|備考)$/, 'notes'],
];
const named = (value: string): ListRole | undefined => {
  const name = value.normalize('NFKC').trim().toLowerCase().replace(/[_-]+/g, ' ');
  return names.find(([pattern]) => pattern.test(name))?.[1];
};

/** Splits pasted or read text into cells: a table delimiter, or “word - meaning” lines. */
export function readTable(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '').trim();
  const lines = source.split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) return [];
  const share = (pattern: RegExp) =>
    lines.filter((line) => pattern.test(line)).length / lines.length;
  /** How evenly a delimiter splits the lines: the usual column count's share, then its size. */
  const table = (delimiter: string) => {
    const rows = Papa.parse<string[]>(source, { delimiter, skipEmptyLines: 'greedy' }).data;
    const counts = new Map<number, number>();
    for (const { length } of rows) counts.set(length, (counts.get(length) ?? 0) + 1);
    const [columns, lines] = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [1, 0];
    return { delimiter, rows, columns, share: lines / rows.length };
  };
  // A semicolon can also separate meanings inside a comma list, and the other way round.
  const [best] = [table(','), table(';')]
    .filter(({ columns }) => columns > 1)
    .sort((a, b) => b.share - a.share || b.columns - a.columns);
  const words = /\S\s+[-–—=]\s+\S|[：=]|:\s/u;
  const chosen =
    share(/\t/) >= 0.5
      ? '\t'
      : !/^"|[,;]"/m.test(source) && share(words) >= 0.5
        ? ' '
        : best?.delimiter;
  const cells = !chosen
    ? lines.map((line) => {
        // “食べる to eat”: the Japanese part ends where the English begins.
        const match = /^([^\p{Script=Latin}]*\S)\s+(\p{Script=Latin}.*)$/u.exec(line.trim());
        return match ? [match[1], match[2]] : [line];
      })
    : chosen === ' '
      ? lines.map((line) => line.split(/\s+[-–—=]\s+|\s*[：=]\s*|:\s+/u))
      : (Papa.parse<string[]>(source, { delimiter: chosen, skipEmptyLines: 'greedy' }).data ?? []);
  return tidy(cells);
}

/** Equal row lengths without empty rows or columns. */
export function tidy(cells: string[][]) {
  const rows = cells
    .map((row) => row.map((cell) => (cell ?? '').trim()))
    .filter((row) => row.some(Boolean));
  const width = Math.max(0, ...rows.map((row) => row.length));
  const used = Array.from({ length: width }, (_, i) => i).filter((i) => rows.some((row) => row[i]));
  return rows.map((row) => used.map((i) => row[i] ?? ''));
}

export function detectList(cells: string[][]): WordList {
  const width = cells[0]?.length ?? 0;
  const headerRoles = cells[0]?.map(named) ?? [];
  const header =
    headerRoles.filter(Boolean).length >= Math.min(2, width) && headerRoles.some(Boolean);
  const body = header ? cells.slice(1) : cells;
  const roles: (ListRole | undefined)[] = header ? [...headerRoles] : Array(width).fill(undefined);
  const free = (role: ListRole) => !roles.includes(role);
  const values = (i: number) => body.map((row) => row[i]).filter(Boolean);
  const share = (i: number, test: (value: string) => boolean) => {
    const cells = values(i);
    return cells.length ? cells.filter(test).length / cells.length : 0;
  };
  const columns = Array.from({ length: width }, (_, i) => i).filter((i) => !roles[i]);
  const isSentence = (value: string) => /[。！？]$/u.test(value) || [...value].length > 14;
  const isJapanese = (value: string) => KANJI.test(value) || KANA.test(value);
  for (const i of columns) {
    if (share(i, isJapanese) >= 0.6) {
      if (free('japanese') && share(i, isSentence) < 0.6) roles[i] = 'japanese';
      else if (free('reading') && share(i, kanaOnly) >= 0.8) roles[i] = 'reading';
      else if (free('sentence') && share(i, isSentence) >= 0.5) roles[i] = 'sentence';
    } else if (share(i, (value) => LATIN.test(value)) >= 0.5) {
      if (free('meaning')) roles[i] = 'meaning';
      else if (free('translation') && roles.includes('sentence')) roles[i] = 'translation';
    }
  }
  // “たべる, 食べる, to eat”: the kana column is the reading, whichever comes first.
  const first = roles.indexOf('japanese');
  if (!header && first >= 0 && share(first, kanaOnly) >= 0.8) {
    const written = columns.find(
      (i) =>
        i !== first &&
        (!roles[i] || roles[i] === 'reading') &&
        share(i, (v) => KANJI.test(v)) >= 0.5,
    );
    if (written !== undefined) {
      roles[first] = 'reading';
      roles[written] = 'japanese';
    }
  }
  return { cells, header, roles: roles.map((role) => role ?? 'skip') };
}

/** Values of a plain cell: semicolons, line breaks and spaced slashes separate them. */
export const splitValues = (cell: string) =>
  cell
    .split(/[;；\n]|\s\/\s/u)
    .map((value) => value.trim())
    .filter(Boolean);

/** Why a mapping cannot be used yet, or undefined. */
export function mappingProblem({ roles }: WordList) {
  for (const role of ['japanese', 'meaning'] as const)
    if (!roles.includes(role)) return `Choose which column holds the ${listRoles[role]}.`;
  for (const role of ['japanese', 'reading', 'sentence', 'translation', 'notes'] as const)
    if (roles.filter((item) => item === role).length > 1)
      return `Only one column can be the ${listRoles[role]}.`;
  if (roles.includes('translation') && !roles.includes('sentence'))
    return 'A sentence translation needs an example sentence column.';
}

/**
 * Pack entries for the shared preview. A missing reading is the word itself when it is kana,
 * comes from “食べる（たべる）” notation, or from the library when its spelling has one reading;
 * otherwise it stays empty and the preview asks for it.
 */
export function listEntries(list: WordList, library: readonly Word[] = []) {
  const readings = new Map<string, Set<string>>();
  for (const word of library) {
    const key = japanese(word.japanese);
    readings.set(key, (readings.get(key) ?? new Set()).add(word.reading));
  }
  const column = (role: ListRole) => list.roles.indexOf(role);
  const cell = (row: string[], role: ListRole) => (column(role) < 0 ? '' : row[column(role)]);
  const all = (row: string[], role: ListRole) =>
    row.flatMap((value, i) => (list.roles[i] === role ? splitValues(value) : []));
  return (list.header ? list.cells.slice(1) : list.cells).map((row) => {
    let written = cell(row, 'japanese').normalize('NFC');
    let reading = cell(row, 'reading').normalize('NFC');
    const inline =
      /^(.+?)\s*[（([【［]\s*([\p{Script=Hiragana}\p{Script=Katakana}ー]+)\s*[）)\]】］]$/u.exec(
        written,
      );
    if (inline) {
      written = inline[1].trim();
      reading ||= inline[2];
    }
    if (!reading && kanaOnly(written)) reading = written;
    if (!reading) {
      const known = readings.get(japanese(written));
      if (known?.size === 1) reading = [...known][0];
    }
    const [first, ...rest] = [...new Set(all(row, 'meaning'))];
    const answers = [...new Set(all(row, 'answers'))];
    const tags = all(row, 'tags')
      .flatMap((tag) => tag.split(/,\s*/))
      .filter(Boolean);
    const sentence = cell(row, 'sentence');
    const translation = cell(row, 'translation');
    return {
      japanese: written,
      reading,
      meanings: first
        ? [
            { meaning: first, ...(answers.length ? { acceptedAnswers: answers } : {}) },
            ...rest.map((meaning) => ({ meaning })),
          ]
        : [],
      ...(tags.length ? { tags } : {}),
      ...(cell(row, 'notes') ? { notes: cell(row, 'notes') } : {}),
      ...(sentence && translation ? { examples: [{ japanese: sentence, translation }] } : {}),
    };
  });
}

/** Rows whose sentence is left out because it has no translation. */
export const droppedSentences = (list: WordList) => {
  const at = (role: ListRole) => list.roles.indexOf(role);
  if (at('sentence') < 0) return 0;
  return (list.header ? list.cells.slice(1) : list.cells).filter(
    (row) => row[at('sentence')] && !row[at('translation')],
  ).length;
};
