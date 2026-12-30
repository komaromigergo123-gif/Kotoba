import {
  acceptedAnswersOf,
  senseDetails,
  wordAnswers,
  wordAnswersDetail,
  WORD_ANSWERS_ID,
} from '../domain/meanings';
import type { Example, Pack, PackFolder, Word } from '../domain/models';
import { packPath } from '../domain/packLabels';

/**
 * Spreadsheet updates of existing entries (v0.17.0, decision 48). A file states only the values
 * it holds: an omitted column and a blank cell (also an empty JSON list) keep the saved value,
 * unless the learner explicitly chose to clear that field for blank cells.
 */
export interface WordFields {
  japanese?: string;
  reading?: string;
  readings?: string[];
  meanings?: string[];
  meaningDetails?: NonNullable<Word['meaningDetails']>;
  acceptedJapanese?: string[];
  tags?: string[];
  notes?: string;
  notesHidden?: boolean;
  source?: string;
}

/** Columns a learner can clear for blank cells, with their learner-facing names. */
export const clearableColumns = {
  notes: 'Notes',
  source: 'Source',
  tags: 'Tags',
  readings: 'Alternate readings',
  accepted_japanese: 'Accepted Japanese',
  meaning_details: 'Accepted English answers',
} as const;
export type ClearableColumn = keyof typeof clearableColumns;
export const isBlankCell = (value: string | undefined) =>
  !value?.trim() || /^\[\s*\]$/.test(value.trim());

/** What the saved entry would lose if this column's blank cell were cleared. */
export function savedValue(word: Word, column: ClearableColumn): string[] {
  switch (column) {
    case 'notes':
      return word.notes.trim() ? [word.notes] : [];
    case 'source':
      return word.source.trim() ? [word.source] : [];
    case 'tags':
      return word.tags;
    case 'readings':
      return word.readings;
    case 'accepted_japanese':
      return word.acceptedJapanese;
    case 'meaning_details':
      return acceptedAnswersOf(word);
  }
}

function mergeDetails(old: Word, fields: WordFields, meanings: string[], clear: boolean) {
  const kept = new Set(meanings);
  const saved = senseDetails(old);
  if (clear && !fields.meaningDetails) {
    // Sense identities stay, so linked sentences keep their meaning.
    const details = saved
      .filter((detail) => kept.has(detail.meaning))
      .map((detail) => ({ ...detail, acceptedAnswers: [] }));
    return details.length ? details : undefined;
  }
  const dropped = saved.filter((detail) => !kept.has(detail.meaning));
  // Answers of a meaning the file removes stay accepted for the word, as in the word editor.
  const answers = [...new Set([...wordAnswers(old), ...dropped.flatMap((d) => d.acceptedAnswers)])];
  if (!fields.meaningDetails) {
    if (!dropped.length) return old.meaningDetails;
    const details = [
      ...saved.filter((detail) => kept.has(detail.meaning)),
      ...wordAnswersDetail(answers),
    ];
    return details.length ? details : undefined;
  }
  const byMeaning = new Map(saved.map((detail) => [detail.meaning, detail]));
  const savedIds = new Set(saved.map((detail) => detail.id));
  const incoming = fields.meaningDetails
    .filter((detail) => detail.id !== WORD_ANSWERS_ID)
    .map((detail) => {
      const own = saved.find((item) => item.id === detail.id) ?? byMeaning.get(detail.meaning);
      const id = own && !savedIds.has(detail.id) ? own.id : detail.id;
      // A file from before v0.17.5 does not state these; Always accept added them (v0.17.6).
      const acceptedJapanese = detail.acceptedJapanese ?? own?.acceptedJapanese;
      // Nor does one from before v0.18.0 state a prompt hint.
      const promptHint = detail.promptHint ?? own?.promptHint;
      return {
        ...detail,
        id,
        ...(acceptedJapanese && { acceptedJapanese }),
        ...(promptHint && { promptHint }),
      };
    });
  const stated = new Set(incoming.map((detail) => detail.meaning));
  const ids = new Set(incoming.map((detail) => detail.id));
  const wordLevel = fields.meaningDetails.find((detail) => detail.id === WORD_ANSWERS_ID);
  return [
    ...incoming,
    ...saved.filter((d) => kept.has(d.meaning) && !stated.has(d.meaning) && !ids.has(d.id)),
    ...(wordLevel
      ? [wordLevel]
      : wordAnswersDetail(
          answers.filter((answer) => !incoming.some((d) => d.acceptedAnswers.includes(answer))),
        )),
  ];
}

/** The saved entry with the file's values applied; everything the file leaves out is kept. */
export function mergeWord(old: Word, fields: WordFields, clear: ReadonlySet<string>): Word {
  const pick = <T>(value: T | undefined, column: string, saved: T, empty: T) =>
    value !== undefined ? value : clear.has(column) ? empty : saved;
  const meanings = fields.meanings ?? old.meanings;
  const notes = pick(fields.notes, 'notes', old.notes, '');
  return {
    ...old,
    japanese: fields.japanese ?? old.japanese,
    reading: fields.reading ?? old.reading,
    readings: pick(fields.readings, 'readings', old.readings, []),
    meanings,
    meaningDetails: mergeDetails(old, fields, meanings, clear.has('meaning_details')),
    acceptedJapanese: pick(fields.acceptedJapanese, 'accepted_japanese', old.acceptedJapanese, []),
    tags: pick(fields.tags, 'tags', old.tags, []),
    notes,
    // A saved Hide note choice survives a changed note, so a file never reveals a hidden note.
    notesHidden: fields.notesHidden ?? old.notesHidden,
    source: pick(fields.source, 'source', old.source, ''),
  };
}

export interface RowChanges {
  removed: string[];
  added: string[];
  changed: string[];
}
const hints = (word: Word) =>
  senseDetails(word).flatMap((d) => (d.promptHint ? `${d.meaning}: ${d.promptHint}` : []));
const list = (label: string, values: string[]) => `${label}: ${values.join(', ')}`;

/** Learner-facing differences between the saved entry and what the import would store. */
export function describeChanges(old: Word, next: Word, linked: Example[] = []): RowChanges {
  const result: RowChanges = { removed: [], added: [], changed: [] };
  const lists: [string, string[], string[]][] = [
    ['Meanings', old.meanings, next.meanings],
    [
      'Accepted English answers',
      acceptedAnswersOf(old).filter((answer) => !next.meanings.includes(answer)),
      acceptedAnswersOf(next),
    ],
    ['Prompt hints', hints(old), hints(next)],
    ['Accepted Japanese', old.acceptedJapanese, next.acceptedJapanese],
    ['Alternate readings', old.readings, next.readings],
    ['Tags', old.tags, next.tags],
  ];
  for (const [label, before, after] of lists) {
    const gone = before.filter((value) => !after.includes(value));
    const fresh = after.filter((value) => !before.includes(value));
    if (gone.length) result.removed.push(list(label, gone));
    if (fresh.length) result.added.push(list(label, fresh));
    if (!gone.length && !fresh.length && before.join('\n') !== after.join('\n') && label !== 'Tags')
      if (before.length === after.length) result.changed.push(`${label}: order`);
  }
  const scalars: [string, string, string][] = [
    ['Japanese', old.japanese, next.japanese],
    ['Reading', old.reading, next.reading],
    ['Notes', old.notes, next.notes],
    ['Source', old.source, next.source],
  ];
  for (const [label, before, after] of scalars) {
    if (before === after) continue;
    if (!after.trim()) result.removed.push(`${label}: “${before}”`);
    else if (!before.trim()) result.added.push(`${label}: “${after}”`);
    else result.changed.push(`${label}: “${before}” → “${after}”`);
  }
  if (next.notes.trim() && old.notes.trim() && old.notesHidden !== next.notesHidden)
    result.changed.push(next.notesHidden ? 'Note becomes hidden' : 'Note becomes visible');
  const senses = new Set((next.meaningDetails ?? []).map((detail) => detail.id));
  const orphaned = linked.filter(
    (example) =>
      example.targetVocabularyId === old.id &&
      example.meaningId &&
      (old.meaningDetails ?? []).some((detail) => detail.id === example.meaningId) &&
      !senses.has(example.meaningId),
  ).length;
  if (orphaned)
    result.removed.push(
      `Meaning link of ${orphaned} ${orphaned === 1 ? 'sentence' : 'sentences'} (the text is kept; choose a meaning again)`,
    );
  return result;
}

/** A pack name in a file, resolved without guessing between packs that share a name. */
export function resolvePackName(
  name: string,
  packs: Pack[],
  folders: PackFolder[],
  member: readonly string[] = [],
): { ids: string[]; candidates: Pack[] } {
  const named = packs.filter((pack) => pack.name === name);
  const matches = named.length ? named : packs.filter((pack) => packPath(pack, folders) === name);
  if (matches.length < 2) return { ids: matches.map((pack) => pack.id), candidates: matches };
  const own = matches.filter((pack) => member.includes(pack.id));
  return { ids: own.map((pack) => pack.id), candidates: matches };
}
