import { refinementFixture } from './refinement-fixture';
import { wordSchema, type Example } from '../src/domain/models';
import { expect, type Page } from './fixtures';

const timestamp = '2026-01-01T12:00:00.000Z';
const entries = [
  ['friend', '友達', 'ともだち', 'friend'],
  ['japan', '日本', 'にほん', 'Japan'],
  ['cooking', '料理', 'りょうり', 'cooking'],
  ['today', '今日', 'きょう', 'today'],
  ['rain', '雨', 'あめ', 'rain'],
  ['station', '駅', 'えき', 'station'],
  ['adult', '大人', 'おとな', 'adult'],
  ['speak', '話す', 'はなす', 'speak'],
] as const;
export const longSentence =
  '昨日は朝から雨が降っていたので、友達と駅の近くの店で日本料理を食べてから、大人も子供も一緒に今日の予定について長い間話しました。';

/** A synthetic library for sentence furigana (v0.14.9, D22): words whose readings tile its sentences. */
export function furiganaFixture() {
  const fixture = refinementFixture();
  fixture.words.push(
    ...entries.map(([id, japanese, reading, meaning]) =>
      wordSchema.parse({
        id: `synthetic-${id}`,
        japanese,
        reading,
        meanings: [meaning],
        partOfSpeech: id === 'speak' ? 'verb' : 'noun',
        tags: ['synthetic'],
        packIds: ['synthetic-pack'],
        createdAt: timestamp,
        updatedAt: timestamp,
        familiarity: 'familiar',
      }),
    ),
  );
  const ids = (...names: string[]) => names.map((name) => `synthetic-${name}`);
  const eat: Example = {
    id: 'synthetic-eat-example',
    japanese: '今日は友達と日本料理を食べました。',
    translation: 'Today I ate Japanese food with a friend.',
    vocabularyIds: ids('eat', 'today', 'friend', 'japan', 'cooking'),
    targetVocabularyId: 'synthetic-eat',
    targetSurface: '食べ',
    contextMeanings: ['eat'],
    segments: [
      { text: '今日は友達と日本料理を', blank: false, acceptedAnswers: [] },
      { text: '食べ', blank: true, acceptedAnswers: ['食べ', 'たべ'] },
      { text: 'ました。', blank: false, acceptedAnswers: [] },
    ],
    distractors: ['飲み'],
  };
  const [before, after] = longSentence.split('話し');
  const speak: Example = {
    id: 'synthetic-speak-example',
    japanese: longSentence,
    translation:
      'It had been raining since the morning, so after eating Japanese food with a friend at a shop near the station, adults and children talked together for a long time about today’s plans.',
    vocabularyIds: ids('speak', 'rain', 'friend', 'station', 'japan', 'cooking', 'adult', 'today'),
    targetVocabularyId: 'synthetic-speak',
    targetSurface: '話し',
    segments: [
      { text: before, blank: false, acceptedAnswers: [] },
      { text: '話し', blank: true, acceptedAnswers: ['話し', 'はなし'] },
      { text: after, blank: false, acceptedAnswers: [] },
    ],
  };
  fixture.examples = [eat, speak];
  fixture.attempts = [];
  fixture.sessions = [];
  return fixture;
}

/** Waits until no sentence in the scope is waiting for its analyzer readings (D22). */
export async function settled(page: Page, scope: string) {
  await expect(page.locator(`${scope} .sentence-text`).first()).toBeAttached();
  await expect(page.locator(`${scope} .sentence-text[data-furigana='pending']`)).toHaveCount(0);
}

/**
 * Ruby pairs in reading order, as base[reading], once the scope's readings have settled. A
 * reading left plain (a learned word or one read beside the sentence, v0.14.11) is base(reading):
 * it keeps its room but is not visible until the learner shows it.
 */
export async function ruby(page: Page, scope: string) {
  await settled(page, scope);
  return page.locator(`${scope} ruby.sentence-ruby`).evaluateAll((nodes) =>
    nodes.map((node) => {
      const rt = node.querySelector('rt');
      const shown = !rt || getComputedStyle(rt).visibility !== 'hidden';
      const reading = rt?.textContent;
      return `${node.firstChild?.textContent}${shown ? `[${reading}]` : `(${reading})`}`;
    }),
  );
}

/** The smallest reading size in px within the scope: readings never drop below 12 px. */
export async function smallestReading(page: Page, scope: string) {
  return page
    .locator(`${scope} ruby.sentence-ruby rt`)
    .evaluateAll((nodes) =>
      Math.min(...nodes.map((n) => parseFloat(getComputedStyle(n).fontSize))),
    );
}
