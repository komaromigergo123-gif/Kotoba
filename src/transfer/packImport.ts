import { uniqueTags } from '../domain/tags';
import { db } from '../db/database';
import { meaningAnswers, translationKey, translationReviewKey } from '../domain/meanings';
import {
  exampleSchema,
  japanese,
  now,
  uid,
  wordSchema,
  type Example,
  type Word,
} from '../domain/models';
import { readImport } from './files';
import {
  combinePackEntries,
  packEntrySchema,
  packIdentity,
  readPackJSON,
  toPackEntry,
  type PackEntry,
  type PackExample,
} from './packFormat';

type Status = 'new' | 'existing' | 'meaning' | 'review' | 'invalid';
export type ImportAction = 'create' | 'skip' | 'link' | 'add' | 'add-and-link';
export interface ImportRow {
  raw: unknown;
  entry?: PackEntry;
  status: Status;
  note?: string;
  candidates: Word[];
  action: ImportAction;
  targetId?: string;
  excluded?: boolean;
  withinFile?: boolean;
}
export interface PackPreview {
  name: string;
  description: string;
  rows: ImportRow[];
  library: Word[];
}

const form = (word: { japanese: string }) => japanese(word.japanese);
const signature = (word: Word) =>
  JSON.stringify([
    word.id,
    word.japanese,
    word.reading,
    word.archived,
    word.meanings,
    word.meaningDetails,
  ]);

export function reviewPack(
  source: { name: string; description?: string; vocabulary: unknown[] },
  library: Word[],
): PackPreview {
  const byForm = new Map<string, Word[]>();
  for (const word of library) {
    const matches = byForm.get(form(word));
    if (matches) matches.push(word);
    else byForm.set(form(word), [word]);
  }
  const seen = new Set<string>();
  const seenTranslations = new Map<string, Set<string>>();
  return {
    name: source.name,
    description: source.description ?? '',
    library,
    rows: source.vocabulary.map((raw): ImportRow => {
      const row = { raw, candidates: [], action: 'skip' } as const;
      const parsed = packEntrySchema.safeParse(raw);
      if (!parsed.success)
        return {
          ...row,
          candidates: [],
          status: 'invalid',
          note:
            typeof raw === 'object' &&
            raw &&
            'spreadsheetRow' in raw &&
            'error' in raw &&
            typeof raw.error === 'string'
              ? raw.error
              : parsed.error.issues
                  .map((issue) => `${issue.path.join('.') || 'Entry'} — ${issue.message}`)
                  .join(' '),
        };
      const entry = parsed.data;
      const imported = entry.meanings.map((sense) => [
        ...new Set([sense.meaning, ...(sense.acceptedAnswers ?? [])].map(translationKey)),
      ]);
      if (
        new Set(entry.meanings.map((sense) => translationKey(sense.meaning))).size < imported.length
      )
        return {
          ...row,
          entry,
          candidates: [],
          status: 'invalid',
          note: 'Combine repeated meanings within this entry.',
        };
      const sameForm = byForm.get(form(entry)) ?? [];
      const key = packIdentity(entry);
      const entryAnswers = new Set(imported.flat());
      const comparable = new Set([...entryAnswers].map(translationReviewKey));
      const formAnswers = (word: Word) => meaningAnswers(word).map(translationKey);
      const candidates = sameForm.filter(
        (word) =>
          packIdentity(word) === key ||
          word.archived ||
          formAnswers(word).some((answer) => comparable.has(translationReviewKey(answer))),
      );
      const seenIdentity = seen.has(key);
      const earlierForm = seenTranslations.get(form(entry)) ?? new Set<string>();
      const earlierOverlap = [...entryAnswers].some((answer) =>
        earlierForm.has(translationReviewKey(answer)),
      );
      seen.add(key);
      for (const answer of entryAnswers) earlierForm.add(translationReviewKey(answer));
      seenTranslations.set(form(entry), earlierForm);
      if (seenIdentity || earlierOverlap)
        return {
          ...row,
          entry,
          candidates,
          status: 'review',
          withinFile: seenIdentity,
          note: seenIdentity
            ? 'Same form and reading earlier in this file. Combine it there or exclude this row.'
            : 'Same written form and similar English with a different reading earlier in this file.',
        };
      if (!candidates.length) return { ...row, entry, candidates, status: 'new', action: 'create' };
      const target = candidates.length === 1 ? candidates[0] : undefined;
      if (!target || target.archived || packIdentity(target) !== key)
        return {
          ...row,
          entry,
          candidates,
          status: 'review',
          targetId: target?.id,
          note: target?.archived
            ? 'Archived entry. Existing archive status is preserved.'
            : 'Multiple entries or a different reading need review.',
        };
      const current = new Set(formAnswers(target));
      const matched = imported.filter((sense) => sense.some((answer) => current.has(answer)));
      const uncertain = imported.some((sense) =>
        sense.some((answer) =>
          [...current].some(
            (existing) =>
              existing !== answer &&
              translationReviewKey(existing) === translationReviewKey(answer),
          ),
        ),
      );
      return {
        ...row,
        entry,
        candidates,
        targetId: target.id,
        status: matched.length === imported.length ? 'existing' : uncertain ? 'review' : 'meaning',
        note: uncertain
          ? 'Check whether the English translations describe the same meaning.'
          : undefined,
      };
    }),
  };
}

export function combineNewRows(preview: PackPreview) {
  const groups = new Map<string, number>();
  const combined = preview.rows.map((row) => ({ ...row }));
  for (const [index, row] of combined.entries()) {
    if (!row.entry || row.excluded) continue;
    const key = packIdentity(row.entry);
    if (row.status === 'new') groups.set(key, index);
    const first = groups.get(key);
    if (!row.withinFile || first === undefined) continue;
    const [entry] = combinePackEntries([combined[first].entry!, row.entry]);
    combined[first] = { ...combined[first], entry, raw: entry };
    combined[index] = { ...row, excluded: true };
  }
  return { ...preview, rows: combined };
}

export function previewPackJSON(json: string, library: Word[]) {
  return reviewPack(readPackJSON(json), library);
}

export async function previewPackFile(file: File) {
  const library = await db.words.toArray();
  if (file.name.toLowerCase().endsWith('.json')) {
    return previewPackJSON(await file.text(), library);
  }
  const workbook = await readImport(file);
  if (workbook.errors.length) throw new Error(workbook.errors.join(' '));
  const byWordId = new Map<string, Example[]>();
  for (const example of workbook.examples)
    for (const id of example.vocabularyIds) {
      const list = byWordId.get(id);
      if (list) list.push(example);
      else byWordId.set(id, [example]);
    }
  const vocabulary = workbook.rows.map((row) =>
    row.word
      ? toPackEntry(row.word, byWordId.get(row.word.id) ?? [])
      : { spreadsheetRow: row.row, error: row.error },
  );
  return reviewPack({ name: file.name.replace(/\.[^.]+$/, ''), vocabulary }, library);
}

export function canAddMeaning(
  row: ImportRow,
  word = row.candidates.find((w) => w.id === row.targetId),
) {
  return !!(
    row.entry &&
    word &&
    packIdentity(row.entry) === packIdentity(word) &&
    row.entry.meanings.some((sense) => missingMeaning(word, sense))
  );
}

function missingMeaning(word: Word, sense: PackEntry['meanings'][number]) {
  const current = new Set(meaningAnswers(word).map(translationKey));
  return ![sense.meaning, ...(sense.acceptedAnswers ?? [])].some((answer) =>
    current.has(translationKey(answer)),
  );
}

function importExample(item: PackExample, wordId: string, meaningId?: string): Example {
  const contextual = !!(meaningId || item.targetSurface);
  return exampleSchema.parse({
    ...item,
    id: uid(),
    vocabularyIds: [wordId],
    segments: item.segments ?? [],
    targetVocabularyId: contextual ? wordId : undefined,
    meaningId,
  });
}

function addMeanings(word: Word, senses: PackEntry['meanings'], examples: Example[]) {
  const details = [...(word.meaningDetails ?? [])];
  const meanings = [...word.meanings];
  for (const sense of senses) {
    const id = uid();
    meanings.push(sense.meaning);
    details.push({ id, meaning: sense.meaning, acceptedAnswers: sense.acceptedAnswers ?? [] });
    for (const example of sense.examples ?? []) examples.push(importExample(example, word.id, id));
  }
  return wordSchema.parse({ ...word, meanings, meaningDetails: details, updatedAt: now() });
}

export async function importPack(preview: PackPreview, folderId?: string) {
  const name = preview.name.trim();
  if (!name) throw new Error('Enter a pack name.');
  if (preview.rows.some((row) => row.status === 'invalid' && !row.excluded))
    throw new Error('Correct or exclude invalid rows first.');
  return db.transaction('rw', [db.packs, db.words, db.examples, db.folders], async () => {
    if (folderId && !(await db.folders.get(folderId)))
      throw new Error('This folder was removed. Choose another destination.');
    const active = preview.rows;
    const entries = active.map((row) => row.raw);
    const library = await db.words.toArray();
    const rechecked = reviewPack({ name, vocabulary: entries }, library).rows;
    const stable = new Map(library.map((word) => [word.id, word]));
    const packId = uid();
    const changed = new Map<string, Word>();
    const examples: Example[] = [];
    const order = new Set<string>();
    for (const [i, row] of active.entries()) {
      if (row.action === 'skip' || row.excluded) continue;
      const entry = packEntrySchema.parse(entries[i]);
      const live = rechecked[i];
      if (
        live.status !== row.status ||
        live.withinFile ||
        JSON.stringify(live.candidates.map(signature).sort()) !==
          JSON.stringify(row.candidates.map(signature).sort())
      )
        throw new Error('The library or import selection changed. Review the pack again.');
      if (row.action === 'create') {
        if (row.status !== 'new' && row.status !== 'review')
          throw new Error('Existing entries can be linked or given an additional meaning.');
        const id = uid();
        const timestamp = now();
        const { meanings, examples: general, ...writtenForm } = entry;
        const word = addMeanings(
          {
            ...wordSchema.parse({
              ...writtenForm,
              id,
              meanings: [meanings[0].meaning],
              createdAt: timestamp,
              updatedAt: timestamp,
              packIds: [packId],
            }),
            meanings: [],
          },
          meanings,
          examples,
        );
        changed.set(id, word);
        order.add(id);
        for (const example of general ?? []) examples.push(importExample(example, id));
        continue;
      }
      const original = row.targetId && stable.get(row.targetId);
      if (!original || !row.candidates.some((word) => word.id === original.id))
        throw new Error('Choose an existing entry.');
      let word = changed.get(original.id) ?? original;
      if (row.action === 'add' || row.action === 'add-and-link') {
        if (!canAddMeaning(row, word))
          throw new Error(
            'Choose an entry with the same written form and reading and a new meaning.',
          );
        word = addMeanings(
          word,
          entry.meanings.filter((sense) => missingMeaning(word, sense)),
          examples,
        );
      }
      if (row.action === 'link' || row.action === 'add-and-link') {
        word = { ...word, packIds: [...new Set([...word.packIds, packId])] };
        order.add(word.id);
      }
      if (entry.tags?.length) word = { ...word, tags: uniqueTags([...word.tags, ...entry.tags]) };
      changed.set(word.id, word);
    }
    await db.packs.add({
      id: packId,
      name,
      description: preview.description,
      folderId,
      starter: false,
      wordOrder: [...order],
    });
    await db.words.bulkPut([...changed.values()]);
    await db.examples.bulkAdd(examples);
    return packId;
  });
}
