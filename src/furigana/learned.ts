/**
 * Fully learned words for sentence furigana (v0.14.11). A word is fully learned when its
 * individual progression (preparation, `preparationSkills`) is 100% in any pack that holds it, or
 * over the whole active library when it belongs to no pack, independent of the pack being studied
 * and of exam completion. Derived on demand from the attempts; nothing is stored.
 */
import { useMemo } from 'react';
import { useApp, useAttemptHistory } from '../app/context';
import type { Attempt, Example, Word } from '../domain/models';
import type { ObservedSkills } from '../progression/observedSkills';
import { packExerciseEligibility, preparationSkills } from '../progression/skills';
import type { IdentityWord } from './identity';

/** A word's answers, or the skills its saved history already derived from them (v0.17.7). */
type Evidence = Attempt[] | ObservedSkills;
type Eligibility = ReturnType<typeof packExerciseEligibility>;

// Eligibility per pool, built once per words array, and each word's result per evidence array, so
// an answer recomputes only the words whose attempts changed.
const pools = new WeakMap<readonly Word[], Map<string, Eligibility>>();
const results = new WeakMap<readonly Example[], WeakMap<Eligibility, WeakMap<Evidence, boolean>>>();
const noAttempts: Attempt[] = [];

export function learnedWords(
  words: readonly Word[],
  examples: readonly Example[],
  evidenceByWord: Pick<ReadonlyMap<string, Evidence>, 'get'>,
): Set<string> {
  let byPool = pools.get(words);
  if (!byPool) pools.set(words, (byPool = new Map()));
  const active = words.filter((w) => !w.archived);
  const members = new Map<string, Word[]>();
  for (const word of active)
    for (const pack of word.packIds.length ? word.packIds : ['']) {
      const list = members.get(pack);
      if (list) list.push(word);
      else members.set(pack, [word]);
    }
  const eligibility = (pack: string) => {
    let found = byPool!.get(pack);
    if (!found) byPool!.set(pack, (found = packExerciseEligibility(members.get(pack) ?? [])));
    return found;
  };
  const authored = new Map<string, Example[]>();
  for (const example of examples)
    if (example.targetVocabularyId) {
      const list = authored.get(example.targetVocabularyId);
      if (list) list.push(example);
      else authored.set(example.targetVocabularyId, [example]);
    }
  const learned = new Set<string>();
  for (const word of active) {
    const evidence = evidenceByWord.get(word.id) ?? noAttempts;
    // Flashcards always apply. No other exercise (including retired IDs) can complete
    // this skill. Full eligibility is unnecessary until the word has a recall attempt.
    if (
      Array.isArray(evidence)
        ? !evidence.some((a) => a.exercise === 'mental')
        : !evidence.completed.includes('mental')
    )
      continue;
    const done = (word.packIds.length ? word.packIds : ['']).some((pack) => {
      const eligible = eligibility(pack);
      let byEligibility = results.get(examples);
      if (!byEligibility) results.set(examples, (byEligibility = new WeakMap()));
      let byEvidence = byEligibility.get(eligible);
      if (!byEvidence) byEligibility.set(eligible, (byEvidence = new WeakMap()));
      let complete = byEvidence.get(evidence);
      if (complete === undefined) {
        const progress = preparationSkills(
          word,
          Array.isArray(evidence) ? evidence : { skills: evidence },
          authored.get(word.id) ?? [],
          eligible,
        );
        complete = progress.applicable > 0 && progress.percent >= 100;
        byEvidence.set(evidence, complete);
      }
      return complete;
    });
    if (done) learned.add(word.id);
  }
  return learned;
}

// One result shared by every sentence on the page for the same library and history.
let last:
  | {
      words: readonly Word[];
      examples: readonly Example[];
      skills: ReadonlyMap<string, ObservedSkills>;
      learned: Set<string>;
    }
  | undefined;

const none = new Set<string>();
/** The IDs of fully learned words, following answers, edits, restores and synchronization. */
export function useLearnedWords(enabled: boolean): ReadonlySet<string> {
  const { words, examples } = useApp();
  const { skills } = useAttemptHistory(enabled);
  return useMemo(() => {
    if (!enabled) return none;
    if (last?.words !== words || last.examples !== examples || last.skills !== skills)
      last = {
        words,
        examples,
        skills,
        learned: learnedWords(words, examples, skills),
      };
    return last.learned;
  }, [enabled, words, examples, skills]);
}

/**
 * Fully learned words to read without furigana (v0.14.11), resolved per written form and reading:
 * a form held by several words is plain only when all of them are learned, unless the sentence
 * names one of them, which then decides.
 */
let lastLearned: { words: readonly Word[]; learned: ReadonlySet<string> } | undefined;
let learnedList: IdentityWord[] = [];
export function learnedForms(words: readonly Word[], learned: ReadonlySet<string>) {
  if (lastLearned?.words === words && lastLearned.learned === learned) return learnedList;
  const byForm = new Map<string, Word[]>();
  for (const word of words) {
    if (word.archived) continue;
    const key = `${word.japanese}\u0000${word.reading}`;
    const same = byForm.get(key);
    if (same) same.push(word);
    else byForm.set(key, [word]);
  }
  learnedList = [...byForm.values()].flatMap((same) =>
    same.every((w) => learned.has(w.id)) ? [same[0]] : [],
  );
  lastLearned = { words, learned };
  return learnedList;
}
