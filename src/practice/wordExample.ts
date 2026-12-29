import { english, type Example, type Question, type Word } from '../domain/models';
import { contextualAnswers, meaningsOf, unresolvedSense } from '../domain/meanings';
import { contextualQuestion, englishPrompt } from './exerciseMode';

type Sense = Pick<ReturnType<typeof meaningsOf>[number], 'meaning'> &
  Partial<ReturnType<typeof meaningsOf>[number]>;

/**
 * The example shown with a word (v0.17.6). A word that has an example always shows one:
 *
 * 1. an example linked to the tested meaning;
 * 2. an example whose authored context gloss is that meaning or one of its accepted answers, or
 *    any unlinked example of a word with a single meaning;
 * 3. any other example of the word: unlinked ones, then those of another meaning, then sentences
 *    written for another word that contain this one.
 *
 * An example of tier 3 is never presented as the tested meaning's: `exampleCaption` names what it
 * shows. `pick` chooses among equally good examples; the first is taken without it.
 */
export function exampleFor(
  word: Word,
  examples: readonly Example[],
  sense?: Sense,
  pick: (count: number) => number = () => 0,
): Example | undefined {
  const own: Example[] = [];
  const mentioned: Example[] = [];
  for (const example of examples)
    if (example.targetVocabularyId === word.id) own.push(example);
    else if (example.vocabularyIds.includes(word.id))
      (example.targetVocabularyId ? mentioned : own).push(example);
  const linked = (example: Example) => !!example.meaningId && !unresolvedSense(word, example);
  const tiers = [
    ...(sense
      ? [
          own.filter((example) => !!sense.id && example.meaningId === sense.id),
          own.filter((example) => shows(word, example, sense)),
        ]
      : []),
    own.filter((example) => !linked(example)),
    own,
    mentioned,
  ];
  const tier = tiers.find((entries) => entries.length);
  return tier?.[tier.length > 1 ? pick(tier.length) : 0];
}
/** Whether an example is known to demonstrate `sense`. */
function shows(word: Word, example: Example, sense: Sense) {
  if (example.meaningId && !unresolvedSense(word, example)) return example.meaningId === sense.id;
  const glosses = example.contextMeanings ?? [];
  if (!glosses.length)
    return word.meanings.length === 1 && [undefined, word.id].includes(example.targetVocabularyId);
  const accepted = new Set([sense.meaning, ...(sense.acceptedAnswers ?? [])].map(english));
  return glosses.some((gloss) => accepted.has(english(gloss)));
}

/** The one meaning a question asks for; undefined when it asks for the word as a whole. */
export function testedSense(question: Question, word: Word): Sense | undefined {
  if (contextualQuestion(question)) return undefined;
  const senses = meaningsOf(word);
  if (englishPrompt(question))
    return (
      senses.find((sense) => !!sense.id && sense.id === question.meaningId) ??
      senses.find((sense) => english(sense.meaning) === english(question.prompt))
    );
  // The options show one meaning per word.
  return question.exercise === 'ja-en-choice' ? senses[0] : undefined;
}

/**
 * What an example demonstrates when it is not known to be the tested meaning: the other meaning's
 * name, or that it is only a general example. Undefined when nothing needs to be said.
 */
export function exampleCaption(question: Question, word: Word, example: Example | undefined) {
  const sense = example && testedSense(question, word);
  if (!example || !sense || shows(word, example, sense)) return undefined;
  const other =
    example.targetVocabularyId === word.id || !example.targetVocabularyId
      ? (meaningsOf(word).find((item) => item !== sense && shows(word, example, item))?.meaning ??
        (example.meaningId ? undefined : contextualAnswers(word, example)[0]))
      : undefined;
  return other ? `Example for “${other}”` : 'General example';
}

/** Gives a planned question an example of its word when the exercise did not choose one. */
export function attachExample(
  question: Question,
  word: Word,
  examples: readonly Example[],
  pick?: (count: number) => number,
) {
  if (!question.example && question.exercise !== 'matching')
    question.example = structuredClone(
      exampleFor(word, examples, testedSense(question, word), pick),
    );
  return question;
}
