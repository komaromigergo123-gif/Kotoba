import {
  meaningsOf,
  translationKey,
  WORD_ANSWERS_ID,
  wordAnswers,
  wordAnswersDetail,
} from '../domain/meanings';
import { exampleSchema, now, uid, wordSchema, type Example, type Word } from '../domain/models';
import { legacyDefinitions, shownNote } from '../domain/notes';
import { sameRecord } from '../domain/sameRecord';
import { uniqueTags } from '../domain/tags';
import {
  correctedEntry,
  entryParts,
  stable,
  toPackEntry,
  toPackExample,
  type PackEntry,
  type PackExample,
} from './packFormat';

/** A note never makes a sentence different: a shared pack may leave out a hidden one. */
const withoutNote = (example: PackExample): PackExample => ({
  ...example,
  explanation: undefined,
  explanationHidden: undefined,
});

/** Substantive authored content of a sentence for one word: its sense, target and blanks. */
export function exampleKey(example: Example, word: Word, meaning?: string) {
  const sense =
    meaning ??
    // For any other word of the sentence, the sense is not part of its content.
    (example.meaningId && example.targetVocabularyId === word.id
      ? (meaningsOf(word).find((item) => item.id === example.meaningId)?.meaning ??
        example.meaningId)
      : null);
  return stable({
    ...withoutNote(toPackExample(example, example.targetVocabularyId === word.id)),
    sense: sense === null ? null : translationKey(sense),
  });
}

export function importExample(item: PackExample, wordId: string, meaningId?: string): Example {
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

export interface CorrectionChange {
  what: string;
  before?: string;
  after?: string;
}
export interface Correction {
  word: Word;
  /** Changed and added sentences. */
  put: Example[];
  /** Sentences the file no longer has. */
  remove: string[];
  changes: CorrectionChange[];
  /** Why the learner must decide: these are never applied unasked. */
  review: string[];
  /** Corrections of content that was since removed in Kotoba, and so stays removed. */
  omitted: number;
}

const list = (values: string[] | undefined) => values?.join(' / ') || undefined;
const reasons = {
  edited: 'You changed this in Kotoba after the file was exported.',
  form: 'The spelling or reading changes. Your progress stays with this word.',
  replaced: 'A meaning is replaced by a different one. Your progress stays with this word.',
  removed: 'A meaning is removed. Your progress stays with this word.',
};

/**
 * Applies an exported entry that was corrected outside Kotoba to the word it came from (v0.17.7,
 * D54). Each part (the word's own fields, a meaning, a sentence) changes only when the file differs
 * from what was exported, so content added or edited in Kotoba since then stays. When both sides
 * changed the same part, or a correction changes what the word asks for, the learner decides.
 * The word, its meanings and its sentences keep their IDs, and with them all progress.
 */
export function planCorrection(original: Word, entry: PackEntry, saved: Example[]): Correction {
  const ref = entry.ref!;
  if (!correctedEntry(entry))
    return { word: original, put: [], remove: [], changes: [], review: [], omitted: 0 };
  const file = entryParts(entry);
  const live = [true, false].map(
    (hiddenNotes) => toPackEntry(original, saved, { hiddenNotes, refs: true }).ref!,
  );
  const changes: CorrectionChange[] = [];
  const review = new Set<string>();
  let omitted = 0;
  let word: Word = { ...original };
  let generalDetails = wordAnswersDetail(wordAnswers(original));

  if (file.word !== ref.word) {
    const definitions = legacyDefinitions(original);
    const shown = shownNote(original.notes, original.notesHidden, original, definitions);
    const next: Word = {
      ...word,
      japanese: entry.japanese,
      reading: entry.reading,
      readings: entry.readings ?? [],
      acceptedJapanese: entry.acceptedJapanese ?? [],
      tags: uniqueTags(entry.tags ?? []),
      source: entry.source ?? '',
      // A hidden note may only have been left out of the file.
      ...(entry.notes
        ? entry.notes === original.notes.trim() && entry.notesHidden === undefined
          ? {}
          : { notes: entry.notes, notesHidden: entry.notesHidden }
        : shown
          ? { notes: '', notesHidden: undefined }
          : {}),
    };
    const general = entry.wordAnswers ?? [];
    const before = changes.length;
    const compare = (what: string, a: string | undefined, b: string | undefined) => {
      if ((a ?? '') !== (b ?? '')) changes.push({ what, before: a, after: b });
    };
    compare('Japanese', original.japanese, next.japanese);
    compare('Reading', original.reading, next.reading);
    if (changes.length > before) review.add(reasons.form);
    compare('Other readings', list(original.readings), list(next.readings));
    compare('Other spellings', list(original.acceptedJapanese), list(next.acceptedJapanese));
    compare('Source', original.source || undefined, next.source || undefined);
    compare('Tags', list(original.tags), list(next.tags));
    compare('Note', original.notes || undefined, next.notes || undefined);
    if (stable(general) !== stable(wordAnswers(original))) {
      compare('Accepted answers', list(wordAnswers(original)), list(general));
      generalDetails = wordAnswersDetail(general);
    }
    if (changes.length > before && !live.some((part) => part.word === ref.word))
      review.add(reasons.edited);
    word = next;
  }

  // Meanings, with the detail each one has or gets when content needs its ID.
  type Sense = { meaning: string; detail?: NonNullable<Word['meaningDetails']>[number] };
  const senses: Sense[] = meaningsOf(original).map((sense) => ({
    meaning: sense.meaning,
    detail: sense.id
      ? { ...original.meaningDetails!.find((item) => item.id === sense.id)! }
      : undefined,
  }));
  const liveKeys = meaningsOf(original).map((sense, i) => sense.id ?? `#${i}`);
  const find = (key: string) => {
    const at = liveKeys.indexOf(key);
    if (at >= 0) return at;
    // A meaning without an ID at export may have one now, or another position.
    return liveKeys.findIndex(
      (liveKey) =>
        !(liveKey in ref.meanings) &&
        live[0].meanings[liveKey] === ref.meanings[key] &&
        key.startsWith('#'),
    );
  };
  const detailOf = (sense: Sense) =>
    (sense.detail ??= { id: uid(), meaning: sense.meaning, acceptedAnswers: [] });
  const placed = new Map<PackEntry['meanings'][number], Sense>();
  const kept = new Set<Sense>();
  const answers = (sense: { meaning: string; acceptedAnswers?: string[] }) =>
    [sense.meaning, ...(sense.acceptedAnswers ?? [])].map(translationKey);
  for (const item of entry.meanings) {
    const known = item.ref !== undefined && item.ref in ref.meanings ? item.ref : undefined;
    if (known !== undefined) {
      const at = find(known);
      const sense = senses[at];
      if (!sense) {
        if (file.meanings.get(known) !== ref.meanings[known]) omitted++;
        continue;
      }
      placed.set(item, sense);
      kept.add(sense);
      if (file.meanings.get(known) === ref.meanings[known]) continue;
      const old = {
        meaning: sense.meaning,
        acceptedAnswers: sense.detail?.acceptedAnswers ?? [],
        acceptedJapanese: sense.detail?.acceptedJapanese ?? [],
        promptHint: sense.detail?.promptHint,
      };
      const next = {
        meaning: item.meaning,
        acceptedAnswers: item.acceptedAnswers ?? [],
        acceptedJapanese: item.acceptedJapanese ?? [],
        promptHint: item.promptHint,
      };
      if (stable(old) === stable(next)) continue;
      const label = (value: typeof old) =>
        [
          list([value.meaning, ...value.acceptedAnswers]),
          value.acceptedJapanese.length && `Japanese: ${list(value.acceptedJapanese)}`,
          value.promptHint && `Prompt hint: ${value.promptHint}`,
        ]
          .filter(Boolean)
          .join(' · ');
      changes.push({ what: 'Meaning', before: label(old), after: label(next) });
      const before = new Set(answers(old));
      if (!answers(next).some((answer) => before.has(answer))) review.add(reasons.replaced);
      if (live[0].meanings[liveKeys[at]] !== ref.meanings[known]) review.add(reasons.edited);
      sense.meaning = next.meaning;
      const detail = detailOf(sense);
      sense.detail = {
        ...detail,
        meaning: next.meaning,
        acceptedAnswers: next.acceptedAnswers,
        acceptedJapanese: next.acceptedJapanese.length ? next.acceptedJapanese : undefined,
        promptHint: next.promptHint,
      };
      continue;
    }
    const same = senses.find(
      (sense) => translationKey(sense.meaning) === translationKey(item.meaning),
    );
    if (same) {
      placed.set(item, same);
      kept.add(same);
      continue;
    }
    const added: Sense = {
      meaning: item.meaning,
      detail: {
        id: uid(),
        meaning: item.meaning,
        acceptedAnswers: item.acceptedAnswers ?? [],
        ...(item.acceptedJapanese?.length ? { acceptedJapanese: item.acceptedJapanese } : {}),
        ...(item.promptHint ? { promptHint: item.promptHint } : {}),
      },
    };
    senses.push(added);
    placed.set(item, added);
    kept.add(added);
    changes.push({ what: 'New meaning', after: item.meaning });
  }
  const dropped = new Set<Sense>();
  const stated = new Set(entry.meanings.flatMap((item) => item.ref ?? []));
  for (const key of Object.keys(ref.meanings)) {
    const sense = stated.has(key) ? undefined : senses[find(key)];
    if (!sense || kept.has(sense)) continue;
    // A word keeps a meaning, also when the file's other ones were removed here since.
    if (senses.length - dropped.size === 1) {
      omitted++;
      continue;
    }
    dropped.add(sense);
    changes.push({ what: 'Meaning', before: sense.meaning });
    review.add(reasons.removed);
  }
  let ordered = senses.filter((sense) => !dropped.has(sense));
  // The first meaning is the main one, so a new order in the file is a correction too.
  const order = entry.meanings.flatMap((item) =>
    item.ref !== undefined && item.ref in ref.meanings ? item.ref : [],
  );
  if (stable(order) !== stable(Object.keys(ref.meanings).filter((key) => order.includes(key)))) {
    const listed = [...placed.values()];
    const next = [...listed, ...ordered.filter((sense) => !listed.includes(sense))];
    if (next.some((sense, i) => sense !== ordered[i])) {
      changes.push({
        what: 'Order of meanings',
        before: list(ordered.map((sense) => sense.meaning)),
        after: list(next.map((sense) => sense.meaning)),
      });
      ordered = next;
    }
  }

  // Sentences.
  const byId = new Map(saved.map((example) => [example.id, example]));
  const put: Example[] = [];
  const remove: string[] = [];
  const present = new Set(saved.map((example) => exampleKey(example, original)));
  const listed = new Set<string>();
  const sentence = (item: PackExample, sense?: Sense) => {
    const id = item.ref;
    if (id !== undefined && id in ref.examples) {
      listed.add(id);
      if (file.examples.get(id) === ref.examples[id]) return;
      const old = byId.get(id);
      if (!old) {
        omitted++;
        return;
      }
      // A sentence about another word is corrected with that word.
      if (old.targetVocabularyId && old.targetVocabularyId !== original.id) return;
      const {
        explanation: _note,
        explanationHidden: _hidden,
        tiles,
        ...content
      } = importExample(item, original.id, sense && detailOf(sense).id);
      const shown = shownNote(
        old.explanation,
        old.explanationHidden,
        original,
        legacyDefinitions(original, old),
      );
      const note = item.explanation
        ? item.explanation === old.explanation?.trim() && item.explanationHidden === undefined
          ? { explanation: old.explanation, explanationHidden: old.explanationHidden }
          : { explanation: item.explanation, explanationHidden: item.explanationHidden }
        : shown
          ? {}
          : { explanation: old.explanation, explanationHidden: old.explanationHidden };
      const next = exampleSchema.parse({
        ...content,
        ...note,
        tiles: old.japanese === item.japanese ? (old.tiles ?? tiles) : undefined,
        id,
        vocabularyIds: old.vocabularyIds,
      });
      if (stable(next) === stable(old)) return;
      put.push(next);
      changes.push({
        what: 'Sentence',
        before: `${old.japanese} ${old.translation}`,
        after: `${next.japanese} ${next.translation}`,
      });
      if (!live.some((part) => part.examples[id] === ref.examples[id])) review.add(reasons.edited);
      return;
    }
    const added = importExample(item, original.id, sense && detailOf(sense).id);
    const key = exampleKey(added, original, sense?.meaning);
    if (present.has(key)) return;
    present.add(key);
    put.push(added);
    changes.push({ what: 'New sentence', after: `${added.japanese} ${added.translation}` });
  };
  for (const item of entry.meanings) {
    const sense = placed.get(item);
    for (const example of item.examples ?? []) {
      if (sense) sentence(example, sense);
      else if (example.ref) listed.add(example.ref);
    }
  }
  for (const example of entry.examples ?? []) sentence(example);
  for (const id of Object.keys(ref.examples)) {
    const old = listed.has(id) ? undefined : byId.get(id);
    if (!old || (old.targetVocabularyId && old.targetVocabularyId !== original.id)) continue;
    const others = old.vocabularyIds.filter((wordId) => wordId !== original.id);
    if (others.length && !old.targetVocabularyId)
      put.push(exampleSchema.parse({ ...old, vocabularyIds: others }));
    else remove.push(id);
    changes.push({ what: 'Sentence', before: `${old.japanese} ${old.translation}` });
    if (!live.some((part) => part.examples[id] === ref.examples[id])) review.add(reasons.edited);
  }

  word.meanings = ordered.map((sense) => sense.meaning);
  // Details of no current meaning are left alone; they belong to older data (A33).
  const owned = new Set(senses.flatMap((sense) => sense.detail?.id ?? []));
  const details = [
    ...ordered.flatMap((sense) => sense.detail ?? []),
    ...(original.meaningDetails ?? []).filter(
      (item) => item.id !== WORD_ANSWERS_ID && !owned.has(item.id),
    ),
    ...generalDetails,
  ];
  word.meaningDetails = details.length || original.meaningDetails ? details : undefined;
  const changed = changes.length > 0 && !sameRecord(word, original);
  return {
    word: changed ? wordSchema.parse({ ...word, updatedAt: now() }) : original,
    put,
    remove,
    changes,
    review: [...review],
    omitted,
  };
}
