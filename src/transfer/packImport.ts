import { uniqueTags } from '../domain/tags';
import { db } from '../db/database';
import {
  meaningAnswers,
  WORD_ANSWERS_ID,
  meaningsOf,
  translationKey,
  translationReviewKey,
} from '../domain/meanings';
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
import { MAX_IMPORT_BYTES, importTooLarge } from './limits';
import {
  combinePackEntries,
  packEntrySchema,
  packIdentity,
  readPackJSON,
  toPackEntry,
  toPackExample,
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
  /** Explicit existing sense index (in word.meanings order) for an ambiguous imported sense. */
  senseMap?: Record<number, number>;
}
export interface PackPreview {
  name: string;
  description: string;
  rows: ImportRow[];
  library: Word[];
  /** Library sentences, used to show which authored content each action adds. */
  examples: Example[];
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
  examples: Example[] = [],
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
    examples,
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
      const ambiguous = entry.meanings.some((sense) => senseMatches(target, sense).length > 1);
      return {
        ...row,
        entry,
        candidates,
        targetId: target.id,
        status: ambiguous
          ? 'review'
          : matched.length === imported.length
            ? 'existing'
            : uncertain
              ? 'review'
              : 'meaning',
        note: ambiguous
          ? 'Several existing meanings match. Choose the meaning each imported meaning updates.'
          : uncertain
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

export function previewPackJSON(json: string, library: Word[], examples: Example[] = []) {
  return reviewPack(readPackJSON(json), library, examples);
}

const readLibrary = () => Promise.all([db.words.toArray(), db.examples.toArray()]);

/** Pasted pack JSON: size and entry limits apply before the library is read. */
export async function previewPackText(json: string) {
  const source = readPackJSON(json);
  const [library, examples] = await readLibrary();
  return reviewPack(source, library, examples);
}

export async function previewPackFile(file: File) {
  if (file.size > MAX_IMPORT_BYTES) throw importTooLarge();
  if (file.name.toLowerCase().endsWith('.json')) return previewPackText(await file.text());
  const workbook = await readImport(file);
  if (workbook.errors.length) throw new Error(workbook.errors.join(' '));
  const [library, examples] = await readLibrary();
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
  return reviewPack({ name: file.name.replace(/\.[^.]+$/, ''), vocabulary }, library, examples);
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

type Sense = { meaning: string; acceptedAnswers?: string[] };
const answerKeys = (sense: Sense) =>
  [sense.meaning, ...(sense.acceptedAnswers ?? [])].map(translationKey);

/** Existing senses (indexes in word.meanings order) sharing an exact normalized answer (A35). */
export function senseMatches(word: Word, sense: Sense) {
  const incoming = new Set(answerKeys(sense));
  return meaningsOf(word).flatMap((existing, index) =>
    answerKeys(existing).some((answer) => incoming.has(answer)) ? [index] : [],
  );
}

function stable(value: unknown): string {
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

/** Substantive authored content of a sentence for one word, including its sense, target and blanks. */
function exampleKey(example: Example, word: Word) {
  const sense = example.meaningId
    ? (meaningsOf(word).find((item) => item.id === example.meaningId)?.meaning ?? example.meaningId)
    : null;
  return stable({
    ...toPackExample(example, example.targetVocabularyId === word.id),
    sense: sense === null ? null : translationKey(sense),
  });
}

export interface MergePlan {
  word: Word;
  examples: Example[];
  /** Imported sense indexes matching several existing senses without an explicit choice. */
  ambiguous: number[];
  /** Imported sentences belonging to meanings this action does not add. */
  omitted: number;
  added: { examples: number; answers: number; meanings: number; tags: number };
}

/**
 * Plans how an entry applies to an existing word: matched senses gain missing accepted answers and
 * examples, new senses are added only when requested, and identical authored sentences are not
 * duplicated. Legacy meanings without a sense ID get one when content links to them.
 */
export function planExisting(
  original: Word,
  entry: PackEntry,
  live: Example[],
  options: { add: boolean; senseMap?: Record<number, number> },
): MergePlan {
  const meanings = [...original.meanings];
  const details = (original.meaningDetails ?? []).map((d) => ({
    ...d,
    acceptedAnswers: [...d.acceptedAnswers],
  }));
  const added = { examples: 0, answers: 0, meanings: 0, tags: 0 };
  const examples: Example[] = [];
  const ambiguous: number[] = [];
  let omitted = 0;
  const current = () =>
    ({ ...original, meanings, meaningDetails: details.length ? details : undefined }) as Word;
  const keys = new Set(live.map((example) => exampleKey(example, original)));
  const detailAt = (index: number) => {
    let detail = details.find((d) => d.id !== WORD_ANSWERS_ID && d.meaning === meanings[index]);
    if (!detail) {
      detail = { id: uid(), meaning: meanings[index], acceptedAnswers: [] };
      details.push(detail);
    }
    return detail;
  };
  const offer = (item: PackExample, senseIndex?: number) => {
    const meaningId = senseIndex === undefined ? undefined : 'pending';
    const candidate = importExample(item, original.id, meaningId);
    const key = stable({
      ...toPackExample(candidate, candidate.targetVocabularyId === original.id),
      sense: senseIndex === undefined ? null : translationKey(meanings[senseIndex]),
    });
    if (keys.has(key)) return;
    keys.add(key);
    examples.push(
      senseIndex === undefined ? candidate : { ...candidate, meaningId: detailAt(senseIndex).id },
    );
    added.examples++;
  };
  for (const [i, sense] of entry.meanings.entries()) {
    const matches = senseMatches(original, sense);
    const chosen =
      options.senseMap?.[i] !== undefined && matches.includes(options.senseMap[i])
        ? options.senseMap[i]
        : matches.length === 1
          ? matches[0]
          : undefined;
    if (chosen === undefined && matches.length > 1) {
      ambiguous.push(i);
      continue;
    }
    if (chosen === undefined) {
      if (!options.add) {
        omitted += sense.examples?.length ?? 0;
        continue;
      }
      const id = uid();
      meanings.push(sense.meaning);
      details.push({ id, meaning: sense.meaning, acceptedAnswers: sense.acceptedAnswers ?? [] });
      added.meanings++;
      for (const item of sense.examples ?? []) offer(item, meanings.length - 1);
      continue;
    }
    const existing = meaningsOf(current())[chosen];
    const known = new Set(answerKeys(existing));
    const missing = [sense.meaning, ...(sense.acceptedAnswers ?? [])].filter((answer) => {
      const key = translationKey(answer);
      if (known.has(key)) return false;
      known.add(key);
      return true;
    });
    if (missing.length) {
      const detail = detailAt(chosen);
      detail.acceptedAnswers = [...detail.acceptedAnswers, ...missing];
      added.answers += missing.length;
    }
    for (const item of sense.examples ?? []) offer(item, chosen);
  }
  for (const item of entry.examples ?? []) offer(item);
  const tags = entry.tags?.length ? uniqueTags([...original.tags, ...entry.tags]) : original.tags;
  added.tags = tags.length - original.tags.length;
  const changed =
    added.answers ||
    added.meanings ||
    added.tags ||
    details.length !== (original.meaningDetails ?? []).length;
  return {
    word: changed
      ? wordSchema.parse({
          ...original,
          meanings,
          meaningDetails: details,
          tags,
          updatedAt: now(),
        })
      : original,
    examples,
    ambiguous,
    omitted,
    added,
  };
}

const exampleIndex = new WeakMap<Example[], Map<string, Example[]>>();
function examplesFor(examples: Example[], wordId: string) {
  let index = exampleIndex.get(examples);
  if (!index) {
    index = new Map();
    for (const example of examples)
      for (const id of example.vocabularyIds) {
        const list = index.get(id);
        if (list) list.push(example);
        else index.set(id, [example]);
      }
    exampleIndex.set(examples, index);
  }
  return index.get(wordId) ?? [];
}

/** Plain summary of what the chosen action applies to an existing word. */
export function describeAction(row: ImportRow, preview: Pick<PackPreview, 'library' | 'examples'>) {
  const word = preview.library.find((w) => w.id === row.targetId);
  if (!row.entry || !word || !['link', 'add', 'add-and-link'].includes(row.action)) return;
  const plan = planExisting(word, row.entry, examplesFor(preview.examples, word.id), {
    add: row.action !== 'link',
    senseMap: row.senseMap,
  });
  const parts = [
    plan.added.meanings && `${plan.added.meanings} meanings`,
    plan.added.answers && `${plan.added.answers} accepted answers`,
    plan.added.examples && `${plan.added.examples} sentences`,
    plan.added.tags && `${plan.added.tags} tags`,
  ].filter(Boolean);
  return {
    plan,
    word,
    text: [
      parts.length ? `Adds ${parts.join(', ')}.` : 'No content changes.',
      plan.omitted ? `${plan.omitted} sentences for meanings not added are not imported.` : '',
    ]
      .filter(Boolean)
      .join(' '),
  };
}

/** Durable receipt key for one source in one destination (A35). */
async function receiptKey(preview: PackPreview, name: string, folderId?: string) {
  const text = JSON.stringify([
    name,
    preview.description,
    folderId ?? '',
    preview.rows.map((row) => [row.raw, !!row.excluded]),
  ]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return (
    'pack-import:' +
    Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  );
}
interface Receipt {
  packId: string;
  folderId: string | null;
  name: string;
  /** Word each preview row resolved to, or null when skipped or excluded. */
  words: (string | null)[];
}

export async function importPack(preview: PackPreview, folderId?: string) {
  return (await importPackWithReceipt(preview, folderId)).packId;
}

export async function importPackWithReceipt(preview: PackPreview, folderId?: string) {
  const name = preview.name.trim();
  if (!name) throw new Error('Enter a pack name.');
  if (preview.rows.some((row) => row.status === 'invalid' && !row.excluded))
    throw new Error('Correct or exclude invalid rows first.');
  const key = await receiptKey(preview, name, folderId);
  return db.transaction(
    'rw',
    [db.packs, db.words, db.examples, db.folders, db.metadata],
    async () => {
      if (folderId && !(await db.folders.get(folderId)))
        throw new Error('This folder was removed. Choose another destination.');
      const active = preview.rows;
      const entries = active.map((row) => row.raw);
      const library = await db.words.toArray();
      const rechecked = reviewPack({ name, vocabulary: entries }, library).rows;
      const stable = new Map(library.map((word) => [word.id, word]));
      // An exact repeat of a still-valid earlier import into the same destination reuses its pack.
      const stored = await db.metadata.get(key);
      const receipt = stored ? (JSON.parse(stored.value) as Receipt) : undefined;
      const pack = receipt && (await db.packs.get(receipt.packId));
      if (
        receipt &&
        pack &&
        (pack.folderId ?? null) === (folderId ?? null) &&
        pack.name === name &&
        receipt.words.length === active.length &&
        receipt.words.every((id) => !id || stable.get(id)?.packIds.includes(pack.id)) &&
        active.every((row, i) => {
          if (row.excluded || row.action === 'skip') return true;
          return (
            row.action === 'link' &&
            !!row.entry &&
            row.targetId === receipt.words[i] &&
            stable.has(row.targetId)
          );
        })
      ) {
        const live = await db.examples.toArray();
        const unchanged = active.every((row, i) => {
          if (row.excluded || row.action === 'skip' || !row.entry) return true;
          const word = stable.get(receipt.words[i]!)!;
          const plan = planExisting(
            word,
            packEntrySchema.parse(entries[i]),
            examplesFor(live, word.id),
            { add: false, senseMap: row.senseMap },
          );
          return plan.word === word && !plan.examples.length && !plan.ambiguous.length;
        });
        if (unchanged) return { packId: pack.id, reused: true };
      }
      const liveExamples = await db.examples.toArray();
      const packId = uid();
      const changed = new Map<string, Word>();
      const examples: Example[] = [];
      const order = new Set<string>();
      const resolved: (string | null)[] = active.map(() => null);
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
          resolved[i] = id;
          for (const example of general ?? []) examples.push(importExample(example, id));
          continue;
        }
        const original = row.targetId && stable.get(row.targetId);
        if (!original || !row.candidates.some((word) => word.id === original.id))
          throw new Error('Choose an existing entry.');
        const word = changed.get(original.id) ?? original;
        const adding = row.action === 'add' || row.action === 'add-and-link';
        if (adding && !canAddMeaning(row, word))
          throw new Error(
            'Choose an entry with the same written form and reading and a new meaning.',
          );
        const plan = planExisting(
          word,
          entry,
          [
            ...examplesFor(liveExamples, word.id),
            ...examples.filter((e) => e.vocabularyIds.includes(word.id)),
          ],
          { add: adding, senseMap: row.senseMap },
        );
        if (plan.ambiguous.length)
          throw new Error(
            `Choose the existing meaning for each ambiguous imported meaning (entry ${i + 1}).`,
          );
        examples.push(...plan.examples);
        let next = plan.word;
        if (row.action === 'link' || row.action === 'add-and-link') {
          next = { ...next, packIds: [...new Set([...next.packIds, packId])] };
          order.add(next.id);
          resolved[i] = next.id;
        }
        changed.set(next.id, next);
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
      await db.metadata.put({
        key,
        value: JSON.stringify({
          packId,
          folderId: folderId ?? null,
          name,
          words: resolved,
        } satisfies Receipt),
      });
      return { packId, reused: false };
    },
  );
}
