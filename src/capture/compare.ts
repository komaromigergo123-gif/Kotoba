import { english, type Example, type Word } from '../domain/models';
import {
  acceptedAnswersOf,
  meaningAnswers,
  wordAnswers,
  wordAnswersDetail,
  senseDetails,
} from '../domain/meanings';

/**
 * Add word found an entry with the same written form and reading (v0.17.0, issue #22 52A). What
 * was typed is compared with it field by field; the learner chooses which additions to keep, and
 * nothing saved is removed. A value that would replace a saved one starts unselected.
 */
export type AdditionField =
  'meaning' | 'answer' | 'variant' | 'reading' | 'tag' | 'note' | 'source' | 'sentence';
export interface Addition {
  key: string;
  field: AdditionField;
  text: string;
  /** The saved value this one replaces. */
  replaces?: string;
}

export const additionLabels: Record<AdditionField, string> = {
  meaning: 'Meaning',
  answer: 'Accepted answer',
  variant: 'Japanese variant',
  reading: 'Alternate reading',
  tag: 'Tag',
  note: 'Note',
  source: 'Source',
  sentence: 'Sentence',
};

const sameEnglish = (a: string, b: string) => english(a) === english(b);

/** What the typed word has that the existing entry does not, in the editor's order. */
export function additionsTo(existing: Word, typed: Word, sentences: Example[] = []): Addition[] {
  const known = meaningAnswers(existing);
  const list = (field: AdditionField, values: string[]) =>
    values.map((text): Addition => ({ key: `${field}:${text}`, field, text }));
  const single = (field: 'note' | 'source', saved: string, value: string): Addition[] =>
    value.trim() && value.trim() !== saved.trim()
      ? [
          {
            key: field,
            field,
            text: value.trim(),
            ...(saved.trim() ? { replaces: saved.trim() } : {}),
          },
        ]
      : [];
  return [
    ...list(
      'meaning',
      typed.meanings.filter((m) => !existing.meanings.some((other) => sameEnglish(other, m))),
    ),
    ...list(
      'answer',
      acceptedAnswersOf(typed).filter((a) => !known.some((other) => sameEnglish(other, a))),
    ),
    ...list(
      'variant',
      typed.acceptedJapanese.filter(
        (v) => v !== existing.japanese && !existing.acceptedJapanese.includes(v),
      ),
    ),
    ...list(
      'reading',
      typed.readings.filter((r) => r !== existing.reading && !existing.readings.includes(r)),
    ),
    ...list(
      'tag',
      typed.tags.filter((tag) => !existing.tags.includes(tag)),
    ),
    ...single('note', existing.notes, typed.notes),
    ...single('source', existing.source, typed.source),
    ...sentences.map((example): Addition => ({
      key: `sentence:${example.id}`,
      field: 'sentence',
      text: example.japanese,
    })),
  ];
}

/** Additions that lose nothing start selected. */
export const defaultAdditions = (additions: Addition[]) =>
  additions.filter((addition) => !addition.replaces).map(({ key }) => key);

const hintOf = (word: Word, meaning: string) => {
  const hint = senseDetails(word).find((s) => s.meaning === meaning)?.promptHint;
  return hint ? { promptHint: hint } : {};
};

/** The existing entry with the chosen additions; its identity, senses and links are kept. */
export function mergeAdditions(
  existing: Word,
  typed: Word,
  additions: Addition[],
  selected: readonly string[],
): Word {
  const chosen = additions.filter(({ key }) => selected.includes(key));
  const of = (field: AdditionField) =>
    chosen.filter((a) => a.field === field).map(({ text }) => text);
  const has = (field: AdditionField) => chosen.some((a) => a.field === field);
  const meanings = of('meaning');
  // A kept meaning's own accepted answer that was saved as an answer only becomes the meaning.
  const answers = [...wordAnswers(existing), ...of('answer')].filter(
    (a) => !meanings.some((m) => sameEnglish(m, a)),
  );
  const senses = [
    ...senseDetails(existing),
    // Only a word that already tells its senses apart gets one for a new meaning.
    ...(senseDetails(existing).length
      ? meanings.map((meaning) => ({
          id: senseDetails(typed).find((s) => s.meaning === meaning)?.id ?? crypto.randomUUID(),
          meaning,
          acceptedAnswers: [],
          ...hintOf(typed, meaning),
        }))
      : []),
  ];
  const details = [...senses, ...wordAnswersDetail(answers)];
  const changesEnglish = meanings.length > 0 || has('answer');
  return {
    ...existing,
    meanings: [...existing.meanings, ...meanings],
    ...(changesEnglish && (details.length || existing.meaningDetails)
      ? { meaningDetails: details }
      : {}),
    acceptedJapanese: [...existing.acceptedJapanese, ...of('variant')],
    readings: [...existing.readings, ...of('reading')],
    tags: [...existing.tags, ...of('tag')],
    ...(has('note')
      ? {
          notes: typed.notes.trim(),
          ...(typed.notesHidden === undefined ? {} : { notesHidden: typed.notesHidden }),
        }
      : {}),
    ...(has('source') ? { source: typed.source.trim() } : {}),
  };
}
