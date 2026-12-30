import { uniqueTags } from '../domain/tags';
import { z } from 'zod';
import { db } from '../db/database';
import { hiddenNotes, legacyDefinitions, legacyNoteShown, shownNote } from '../domain/notes';
import { readExclusions } from '../vocabulary/exclusionRows';
import {
  meaningAnswers,
  meaningsOf,
  senseDetails,
  translationKey,
  wordAnswers,
} from '../domain/meanings';
import { rowHash } from '../sync/rowHash';
import { japanese, type Example, type Pack, type Word } from '../domain/models';
import { download } from './download';
import { MAX_IMPORT_BYTES, checkImportEntries, checkImportText } from './limits';
import { utf8Length } from '../domain/utf8';

const text = z.string().trim().min(1);
const nonblank = z.string().regex(/\S/u);
const answers = z.array(text);
const segment = z.strictObject({ text: z.string(), blank: z.boolean(), acceptedAnswers: answers });
export const packExampleSchema = z
  .strictObject({
    japanese: nonblank,
    translation: nonblank,
    targetSurface: nonblank.optional(),
    contextMeanings: answers.optional(),
    segments: z.array(segment).optional(),
    distractors: answers.optional(),
    japaneseOnly: z.boolean().optional(),
    explanation: text.optional(),
    explanationHidden: z.boolean().optional(),
    ref: text.optional(),
  })
  .superRefine((item, ctx) => {
    const segments = item.segments ?? [];
    const blanks = segments.filter((part) => part.blank);
    const surface = item.targetSurface;
    if (surface && !item.japanese.includes(surface))
      ctx.addIssue({ code: 'custom', message: 'Target surface must occur in the sentence.' });
    if (
      segments.length &&
      (!surface ||
        segments.map((part) => part.text).join('') !== item.japanese ||
        blanks.length !== 1 ||
        blanks[0].text !== surface ||
        !blanks[0].acceptedAnswers.length)
    )
      ctx.addIssue({
        code: 'custom',
        message:
          'Segments must reconstruct the sentence with one target blank and accepted answers.',
      });
    if ((item.distractors?.length || item.japaneseOnly) && !segments.length)
      ctx.addIssue({ code: 'custom', message: 'Completion options require authored segments.' });
    if (item.distractors?.length) {
      const fold = (value: string) =>
        value
          .normalize('NFKC')
          .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
      const choices = item.distractors.map(fold);
      if (
        new Set(choices).size !== choices.length ||
        blanks.some((part) => part.acceptedAnswers.some((answer) => choices.includes(fold(answer))))
      )
        ctx.addIssue({
          code: 'custom',
          message: 'Distractors must be distinct from each other and accepted answers.',
        });
    }
  });
const meaning = z.strictObject({
  meaning: text,
  promptHint: text.optional(),
  acceptedAnswers: answers.optional(),
  acceptedJapanese: answers.optional(),
  examples: z.array(packExampleSchema).optional(),
  ref: text.optional(),
});
const baseline = z.record(z.string(), text);
/**
 * Where an exported entry came from (version 3, ZIP exports only): an opaque key of the word and
 * the hash of everything as it was exported. A file corrected outside Kotoba then updates the same
 * word, and content edited in Kotoba since the export is recognized instead of overwritten.
 */
const entryReference = z.strictObject({
  id: text,
  word: text,
  meanings: baseline,
  examples: baseline,
});

const activePackEntrySchema = z.strictObject({
  japanese: text,
  reading: text,
  readings: answers.optional(),
  wordAnswers: answers.optional(),
  source: z.string().optional(),
  acceptedJapanese: answers.optional(),
  tags: answers.optional(),
  meanings: z.array(meaning).min(1),
  examples: z.array(packExampleSchema).optional(),
  notes: text.optional(),
  notesHidden: z.boolean().optional(),
  ref: entryReference.optional(),
});
export const packEntrySchema = z.preprocess((value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const {
    jlpt: _level,
    partOfSpeech: _pos,
    part_of_speech: _column,
    ...entry
  } = value as Record<string, unknown>;
  return entry;
}, activePackEntrySchema);
/**
 * Version 2 (v0.17.0) adds word notes, Hide note choices and separate entries that share a written
 * form and reading. A pack that needs none of them is still written as version 1, so v0.16.9 and
 * earlier can read it; they refuse version 2 before any change. Version 3
 * (v0.17.7) preserves separate word and sense answer scopes, a source and, in ZIP archives, references
 * to the exported content. Version 4 (v0.18.0) adds the prompt hint of a meaning. A pack is written in the earliest version that holds it.
 */
export const packEnvelopeSchema = z.strictObject({
  format: z.literal('kotoba-pack'),
  version: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  name: text,
  description: z.string().optional(),
  vocabulary: z.array(z.unknown()),
});
export const nativePackSchema = packEnvelopeSchema.extend({ vocabulary: z.array(packEntrySchema) });
export type PackEntry = z.infer<typeof packEntrySchema>;
export type PackExample = z.infer<typeof packExampleSchema>;
export type NativePack = z.infer<typeof nativePackSchema>;

/** Reads native pack text: bytes are checked before parsing and entries before any review (A36). */
export function readPackJSON(value: string) {
  checkImportText(value);
  let data: unknown;
  try {
    data = JSON.parse(value.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('This file is not valid JSON. Nothing was imported.');
  }
  const header = data as { format?: unknown; version?: unknown } | null;
  if (header?.format === 'kotoba-pack' && typeof header.version === 'number' && header.version > 4)
    throw new Error('This pack was made with a newer Kotoba. Update Kotoba, then import it again.');
  const pack = packEnvelopeSchema.parse(data);
  checkImportEntries(pack.vocabulary.length);
  return pack;
}

export function toPackExample(example: Example, contextual: boolean): PackExample {
  return {
    japanese: example.japanese,
    translation: example.translation,
    ...(contextual
      ? {
          targetSurface: example.targetSurface,
          contextMeanings: example.contextMeanings?.length ? example.contextMeanings : undefined,
          segments: example.segments.some((part) => part.blank) ? example.segments : undefined,
          distractors: example.segments.some((part) => part.blank)
            ? example.distractors
            : undefined,
          japaneseOnly: example.segments.some((part) => part.blank)
            ? example.japaneseOnly
            : undefined,
          explanation: example.explanation?.trim() || undefined,
          explanationHidden: example.explanation?.trim() ? example.explanationHidden : undefined,
        }
      : {}),
  };
}

/**
 * The note as a pack carries it: hidden notes only on request, and the Hide note choice only
 * where a reader could not derive it (a hidden note, or a shown one the earlier filter hid).
 */
function sharedNote(
  text: string | undefined,
  hidden: boolean | undefined,
  word: Word,
  definitions: string[],
  hiddenNotes: boolean,
) {
  if (!text?.trim()) return {};
  const shown = shownNote(text, hidden, word, definitions);
  if (!shown) return hiddenNotes ? { note: text.trim(), hidden: true } : {};
  const derived = legacyNoteShown(text, word, definitions) === shown;
  return { note: shown, hidden: hidden === false && !derived ? false : undefined };
}

/** Canonical text of authored content: key order, absent values and empty lists do not matter. */
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .filter((k) => {
        const v = record[k];
        return v !== undefined && !(Array.isArray(v) && !v.length);
      })
      .map((k) => `${JSON.stringify(k)}:${stable(record[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/** The word a ZIP export describes, without stating its ID. Starter words share IDs, not dates. */
export const wordReference = (word: Pick<Word, 'id' | 'createdAt'>) =>
  rowHash(word.id, word.createdAt);

/** Hashes of an entry's independent parts: its own fields, each meaning and each sentence. */
export function entryParts(entry: PackEntry) {
  const { meanings, examples = [], ref: _ref, ...own } = entry;
  const part = (value: unknown) => rowHash('', stable(value));
  const sentence = ({ ref: _, ...item }: PackExample, sense: string) =>
    part({ ...item, sense: sense || undefined });
  const linked = new Map<string, string>();
  for (const item of examples) if (item.ref) linked.set(item.ref, sentence(item, ''));
  const senses = new Map<string, string>();
  for (const { examples: own = [], ref, ...sense } of meanings) {
    if (ref) senses.set(ref, part(sense));
    for (const item of own)
      if (item.ref) linked.set(item.ref, sentence(item, ref ?? sense.meaning));
  }
  return { word: part(own), meanings: senses, examples: linked };
}

/** Whether an entry of an archive was edited after its export. */
export function correctedEntry(entry: PackEntry) {
  if (!entry.ref) return true;
  const parts = entryParts(entry);
  const sentences = [
    ...(entry.examples ?? []),
    ...entry.meanings.flatMap((sense) => sense.examples ?? []),
  ];
  return (
    parts.word !== entry.ref.word ||
    entry.meanings.some((sense) => !sense.ref) ||
    sentences.some((item) => !item.ref) ||
    JSON.stringify([...parts.meanings]) !== JSON.stringify(Object.entries(entry.ref.meanings)) ||
    stable(Object.fromEntries(parts.examples)) !== stable(entry.ref.examples)
  );
}

export function toPackEntry(
  word: Word,
  examples: Example[],
  { hiddenNotes = true, refs = false }: { hiddenNotes?: boolean; refs?: boolean } = {},
): PackEntry {
  const shareExample = (example: Example, contextual: boolean): PackExample => {
    const {
      explanation: _note,
      explanationHidden: _hidden,
      ...item
    } = toPackExample(example, contextual);
    const { note, hidden } = sharedNote(
      example.explanation,
      example.explanationHidden,
      word,
      legacyDefinitions(word, example),
      hiddenNotes,
    );
    return {
      ...item,
      ...(note ? { explanation: note } : {}),
      ...(note && hidden !== undefined ? { explanationHidden: hidden } : {}),
      ...(refs ? { ref: example.id } : {}),
    };
  };
  const wordNote = sharedNote(
    word.notes,
    word.notesHidden,
    word,
    legacyDefinitions(word),
    hiddenNotes,
  );
  const references = examples.filter((example) => example.vocabularyIds.includes(word.id));
  const senses = meaningsOf(word);
  const linkedMeaning = (example: Example) => {
    if (example.targetVocabularyId !== word.id) return;
    if (example.meaningId) return senses.find((sense) => sense.id === example.meaningId)?.meaning;
    const matches = senses.filter((sense) =>
      example.contextMeanings?.some((answer) => answer === sense.meaning),
    );
    if (matches.length === 1) return matches[0].meaning;
  };
  const entry: PackEntry = {
    japanese: word.japanese,
    reading: word.reading,
    readings: word.readings,
    ...(word.source ? { source: word.source } : {}),
    acceptedJapanese: word.acceptedJapanese,
    ...(word.tags.length ? { tags: word.tags } : {}),
    ...(wordAnswers(word).length ? { wordAnswers: wordAnswers(word) } : {}),
    meanings: senses.map((sense, index) => ({
      meaning: sense.meaning,
      promptHint: senseDetails(word).find((detail) => detail.id === sense.id)?.promptHint,
      acceptedAnswers: sense.acceptedAnswers,
      acceptedJapanese: senseDetails(word).find((detail) => detail.id === sense.id)
        ?.acceptedJapanese,
      examples: references
        .filter((example) => linkedMeaning(example) === sense.meaning)
        .map((example) => shareExample(example, true)),
      ...(refs ? { ref: sense.id ?? `#${index}` } : {}),
    })),
    examples: references
      .filter((example) => !linkedMeaning(example))
      .map((example) => shareExample(example, example.targetVocabularyId === word.id)),
    ...(wordNote.note ? { notes: wordNote.note } : {}),
    ...(wordNote.hidden === undefined ? {} : { notesHidden: wordNote.hidden }),
  };
  if (!refs) return entry;
  const parts = entryParts(entry);
  return {
    ...entry,
    ref: {
      id: wordReference(word),
      word: parts.word,
      meanings: Object.fromEntries(parts.meanings),
      examples: Object.fromEntries(parts.examples),
    },
  };
}

export function packIdentity(entry: Pick<PackEntry, 'japanese' | 'reading'>) {
  return JSON.stringify([japanese(entry.japanese), japanese(entry.reading, true)]);
}

function uniqueExamples(examples: PackExample[]) {
  return [...new Map(examples.map((example) => [JSON.stringify(example), example])).values()];
}

export function combinePackEntries(entries: PackEntry[]) {
  const groups = new Map<string, PackEntry>();
  for (const entry of entries) {
    const key = packIdentity(entry);
    const previous = groups.get(key);
    const meanings = new Map(
      previous?.meanings.map((sense) => [translationKey(sense.meaning), sense]),
    );
    for (const sense of entry.meanings) {
      const key = translationKey(sense.meaning);
      const old = meanings.get(key);
      meanings.set(
        key,
        old
          ? {
              ...old,
              promptHint: old.promptHint ?? sense.promptHint,
              acceptedAnswers: [
                ...new Set([
                  ...(old.acceptedAnswers ?? []),
                  ...(sense.acceptedAnswers ?? []),
                  ...(old.meaning === sense.meaning ? [] : [sense.meaning]),
                ]),
              ],
              acceptedJapanese: [
                ...new Set([...(old.acceptedJapanese ?? []), ...(sense.acceptedJapanese ?? [])]),
              ],
              examples: uniqueExamples([...(old.examples ?? []), ...(sense.examples ?? [])]),
            }
          : sense,
      );
    }
    groups.set(key, {
      ...(previous ?? entry),
      wordAnswers: [...new Set([...(previous?.wordAnswers ?? []), ...(entry.wordAnswers ?? [])])],
      readings: [...new Set([...(previous?.readings ?? []), ...(entry.readings ?? [])])],
      acceptedJapanese: [
        ...new Set([...(previous?.acceptedJapanese ?? []), ...(entry.acceptedJapanese ?? [])]),
      ],
      tags: uniqueTags([...(previous?.tags ?? []), ...(entry.tags ?? [])]),
      examples: uniqueExamples([...(previous?.examples ?? []), ...(entry.examples ?? [])]),
      meanings: [...meanings.values()],
    });
  }
  return [...groups.values()];
}

export interface PackExportOptions {
  /** Include notes marked Hide note; they stay hidden after import. Off by default. */
  hiddenNotes?: boolean;
  /** Include archived words and words excluded from this pack. Off by default. */
  inactive?: boolean;
  /** State which word, meanings and sentences these are, so that corrections find them (D54). */
  refs?: boolean;
}

async function packMembers(id: string) {
  const [members, exclusions] = await Promise.all([
    db.words.where('packIds').equals(id).toArray(),
    readExclusions(db.metadata),
  ]);
  const ids = new Set(members.map((word) => word.id));
  const excluded = (
    await db.words.bulkGet(
      exclusions.flatMap((row) => (row.packId === id && !ids.has(row.wordId) ? [row.wordId] : [])),
    )
  ).flatMap((word) => word ?? []);
  return {
    active: members.filter((word) => !word.archived),
    archived: members.filter((word) => word.archived),
    excluded,
  };
}

/** What an export of this pack holds and leaves out, for the export dialog. */
export async function packExportSummary(id: string) {
  return db.transaction('r', [db.words, db.examples, db.metadata], async () => {
    const { active, archived, excluded } = await packMembers(id);
    const examples = await db.examples
      .where('vocabularyIds')
      .anyOf(active.map((word) => word.id))
      .distinct()
      .toArray();
    return {
      words: active.length,
      sentences: examples.length,
      archived: archived.length,
      excluded: excluded.length,
      hiddenNotes: hiddenNotes(active, examples),
    };
  });
}

export async function makeNativePack(
  id: string,
  { hiddenNotes: shareHidden = false, inactive = false, refs = false }: PackExportOptions = {},
  onMember?: (id: string) => void,
): Promise<NativePack> {
  return db.transaction('r', [db.packs, db.words, db.examples, db.metadata], async () => {
    const pack = await db.packs.get(id);
    if (!pack) throw new Error('This pack was removed.');
    const members = await packMembers(id);
    const words = [
      ...members.active,
      ...(inactive ? [...members.archived, ...members.excluded] : []),
    ];
    const order = new Map((pack.wordOrder ?? []).map((wordId, i) => [wordId, i]));
    const at = (word: Word) => order.get(word.id) ?? order.size;
    words.sort((a, b) => at(a) - at(b));
    if (onMember) for (const word of words) onMember(word.id);
    const examples = await db.examples
      .where('vocabularyIds')
      .anyOf(words.map((word) => word.id))
      .distinct()
      .toArray();
    const byWord = new Map<string, Example[]>();
    for (const example of examples)
      for (const wordId of example.vocabularyIds) {
        const entries = byWord.get(wordId);
        if (entries) entries.push(example);
        else byWord.set(wordId, [example]);
      }
    // Separately authored entries stay separate, each with its own meanings and sentences.
    const vocabulary = words.map((word) =>
      toPackEntry(word, byWord.get(word.id) ?? [], { hiddenNotes: shareHidden, refs }),
    );
    return nativePackSchema.parse({
      format: 'kotoba-pack',
      version: packVersion(vocabulary),
      name: pack.name,
      description: pack.description,
      vocabulary,
    });
  });
}

function packVersion(vocabulary: PackEntry[]) {
  if (vocabulary.some((entry) => entry.meanings.some((sense) => sense.promptHint))) return 4;
  if (
    vocabulary.some(
      (entry) =>
        entry.ref ||
        entry.source ||
        entry.wordAnswers?.length ||
        entry.meanings.some((sense) => sense.acceptedJapanese !== undefined),
    )
  )
    return 3;
  const examples = (entry: PackEntry) => [
    ...(entry.examples ?? []),
    ...entry.meanings.flatMap((sense) => sense.examples ?? []),
  ];
  return new Set(vocabulary.map(packIdentity)).size < vocabulary.length ||
    vocabulary.some(
      (entry) =>
        entry.notes !== undefined ||
        entry.notesHidden !== undefined ||
        examples(entry).some((example) => example.explanationHidden !== undefined),
    )
    ? 2
    : 1;
}

const PACK_FILE_STEM_LIMIT = 80;
/**
 * A portable export name: Unicode letters and digits are kept, so Japanese names stay
 * meaningful; separators and characters reserved by file systems become hyphens; the stem is
 * capped (in code points) so the `.kotoba.json` extension always survives the platform limit.
 */
export const packFileName = (name: string) => `${fileStem(name) || 'pack'}.kotoba.json`;
export function fileStem(name: string) {
  return [...name.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')]
    .slice(0, PACK_FILE_STEM_LIMIT)
    .join('')
    .replace(/^-+|-+$/g, '');
}

/** `kotoba-packs-2026-12-29.zip`, or named after the only folder it holds. */
export const archiveFileName = (folder: string, date = new Date()) =>
  `${fileStem(folder) || 'kotoba-packs'}-${[
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')}.zip`;

/**
 * Downloads a native pack. Readable indented JSON is used while it fits the import budget;
 * larger packs use compact JSON so the file stays importable (A36). Returns a warning when even
 * the compact file exceeds the budget; the export itself is never withheld.
 */
export async function exportPack(pack: Pack, options?: PackExportOptions) {
  const file = await makeNativePack(pack.id, options);
  let text = JSON.stringify(file, null, 2);
  if (utf8Length(text) > MAX_IMPORT_BYTES) text = JSON.stringify(file);
  download(text, packFileName(file.name), 'application/json');
  return utf8Length(text) > MAX_IMPORT_BYTES
    ? 'This pack file exceeds the 10 MB import limit. Split the pack before importing it again.'
    : undefined;
}

export async function exportExclusionList() {
  const words = await db.words.toArray();
  const vocabulary = words.map((word) => ({
    japanese: word.japanese,
    reading: word.reading,
    ...(word.readings.length ? { readings: word.readings } : {}),
    meanings: meaningAnswers(word),
  }));
  download(
    JSON.stringify(vocabulary, null, 2),
    'kotoba-vocabulary-exclusion.json',
    'application/json',
  );
}
