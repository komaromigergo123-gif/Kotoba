import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PronunciationService, chooseVoice, localJapaneseVoices } from './speech';
import { audioEligibility, audioIsAssistance, vocabularySpeech } from './policy';
import { readingKey } from '../practice/readings';
import { recordAudioAssistance } from './assistance';
import { db } from '../db/database';
import {
  defaultConfig,
  defaultSettings,
  defaultPronunciation,
  eligibleIndependent,
  type Session,
} from '../domain/models';
import { starterWords } from '../domain/starter';
import { registry, seeded } from '../practice/exercises';
import { startSession, submitAnswer } from '../practice/engine';
import { difficulty, wordMetrics, summarize } from '../analytics/metrics';
import { attempt } from '../test-fixtures';
import { createBackup, validateBackup } from '../backup/snapshot';
import { restoreBackup } from '../backup/restore';

const voice = (voiceURI: string, lang = 'ja-JP', localService = true) =>
  ({ voiceURI, name: voiceURI, lang, localService, default: false }) as SpeechSynthesisVoice;
const words = starterWords()
  .slice(0, 8)
  .map((w) => ({ ...w, packIds: [] }));
const config = {
  ...defaultConfig,
  adaptive: false,
  exercises: ['ja-en-type'] as const,
  count: 1,
  maxRetries: 0,
};
class Utterance {
  voice?: SpeechSynthesisVoice;
  lang = '';
  rate = 1;
  onstart?: () => void;
  onend?: () => void;
  onerror?: (e: { error: string }) => void;
  constructor(public text: string) {}
}
function mockSpeech(initial = [voice('local')]) {
  let voices = initial;
  const events = new EventTarget();
  const speak = vi.fn();
  const synth = {
    getVoices: () => voices,
    speak,
    cancel: vi.fn(),
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
  const service = new PronunciationService(
    synth as unknown as SpeechSynthesis,
    Utterance as unknown as typeof SpeechSynthesisUtterance,
  );
  return {
    service,
    synth,
    utterance: () => speak.mock.calls.at(-1)![0] as Utterance,
    voices: (next: SpeechSynthesisVoice[]) => {
      voices = next;
      events.dispatchEvent(new Event('voiceschanged'));
    },
  };
}
describe('offline speech synthesis', () => {
  it('selects actual local Japanese voices only and falls back when a saved voice disappears', () => {
    const voices = [
      voice('english', 'en-US'),
      voice('remote', 'ja-JP', false),
      voice('a', 'ja'),
      voice('b', 'ja_JP'),
    ];
    expect(localJapaneseVoices(voices).map((v) => v.voiceURI)).toEqual(['a', 'b']);
    expect(chooseVoice(voices, 'b')?.voiceURI).toBe('b');
    expect(chooseVoice(voices, 'missing')?.voiceURI).toBe('a');
    expect(chooseVoice(voices.slice(0, 2), '')).toBeUndefined();
  });
  it('handles unsupported synthesis, empty voices and asynchronous availability changes', () => {
    expect(new PronunciationService().play('水', 'w', defaultPronunciation)).toBe(false);
    const m = mockSpeech([]);
    const listener = vi.fn();
    m.service.subscribe(listener);
    expect(m.service.play('水', 'w', defaultPronunciation)).toBe(false);
    m.voices([voice('loaded')]);
    expect(listener).toHaveBeenCalled();
    expect(m.service.play('みず', 'w', defaultPronunciation)).toBe(true);
    m.voices([]);
    expect(m.synth.cancel).toHaveBeenCalledTimes(1);
    m.service.dispose();
  });
  it('uses one authored primary reading, never concatenates alternatives, and keeps sentences intact', () => {
    expect(vocabularySpeech({ japanese: '生物', reading: 'せいぶつ' })).toBe('せいぶつ');
    expect(vocabularySpeech({ japanese: '生物', reading: 'なまもの' })).toBe('なまもの');
    expect(vocabularySpeech({ japanese: 'ゲーム', reading: 'ゲーム' })).toBe('ゲーム');
    const m = mockSpeech();
    m.service.play('パンを食べます。', 'sentence', defaultPronunciation);
    expect(m.utterance().text).toBe('パンを食べます。');
  });
  it('applies voice/rate preferences, cancels repeated playback and ignores stale events', () => {
    const m = mockSpeech([voice('a'), voice('b')]);
    const start = vi.fn();
    m.service.play(
      'みず',
      '1',
      { ...defaultPronunciation, voiceURI: 'b', rate: 0.7 },
      undefined,
      start,
    );
    const old = m.utterance();
    expect(old.voice?.voiceURI).toBe('b');
    expect(old.rate).toBe(0.7);
    m.service.play('みず', '2', defaultPronunciation);
    old.onstart?.();
    expect(start).not.toHaveBeenCalled();
    expect(m.synth.cancel).toHaveBeenCalledTimes(1);
    m.utterance().onstart?.();
    expect(m.service.snapshot().active).toBe('2');
    m.service.cancel();
    expect(m.service.snapshot().active).toBe('');
    expect(m.synth.cancel).toHaveBeenCalledTimes(2);
  });
  it('records start only after a successful event and rechecks eligibility immediately before it', () => {
    const m = mockSpeech(),
      start = vi.fn();
    let allowed = true;
    m.service.play('みず', 'w', defaultPronunciation, () => allowed, start);
    expect(start).not.toHaveBeenCalled();
    allowed = false;
    m.utterance().onstart?.();
    expect(start).not.toHaveBeenCalled();
    m.service.play('みず', 'w', { ...defaultPronunciation, enabled: false });
    expect(m.synth.speak).toHaveBeenCalledTimes(1);
    m.service.play('みず', 'w', defaultPronunciation, undefined, start);
    m.utterance().onerror?.({ error: 'synthesis-failed' });
    expect(start).not.toHaveBeenCalled();
    expect(m.service.snapshot().error).toContain('Playback failed');
    m.synth.speak.mockImplementationOnce(() => {
      throw new Error('unavailable');
    });
    expect(m.service.play('みず', 'w', defaultPronunciation)).toBe(false);
  });
  it('continues optional word/sentence autoplay once on end, but never after cancellation', () => {
    const m = mockSpeech(),
      sentence = vi.fn();
    m.service.play('みず', 'w', defaultPronunciation, undefined, undefined, sentence);
    const utterance = m.utterance();
    utterance.onend?.();
    utterance.onend?.();
    expect(sentence).toHaveBeenCalledTimes(1);
    m.service.play('みず', 'w', defaultPronunciation, undefined, undefined, sentence);
    const stale = m.utterance();
    m.service.cancel();
    stale.onend?.();
    expect(sentence).toHaveBeenCalledTimes(1);
  });
});

function session(
  exercise: Session['questions'][number]['exercise'],
  direction?: 'meaning' | 'production' | 'reading',
): Session {
  const cfg = { ...config, exercises: [exercise], mentalDirection: direction };
  const q = registry[exercise].generate(words[0], words, seeded(1), cfg, 4);
  return {
    id: 'audio',
    status: 'active',
    config: cfg,
    questions: [q],
    index: 0,
    resolved: [],
    hintedQuestionIds: [],
    startedAt: words[0].createdAt,
    seed: 1,
    planned: q.targets.length,
  };
}
describe('central answer protection', () => {
  it.each(['reading', 'en-ja-type', 'sentence-completion', 'sentence-choice'] as const)(
    'protects hidden answers for %s through every audio entry point',
    (exercise) => {
      // Context generation needs an authored example; the policy only needs the renderer ID.
      const s = session('ja-en-type');
      s.questions[0].exercise = exercise;
      for (const kind of ['word', 'sentence', 'option'] as const)
        expect(audioEligibility(s, s.questions[0], words[0].id, kind)).toBe(false);
      s.resolved = [words[0].id];
      expect(audioEligibility(s, s.questions[0], words[0].id, 'word')).toBe(true);
    },
  );
  it('protects mental answers until reveal while preserving audio for old meaning-only prompts', () => {
    for (const direction of ['meaning', 'reading', 'production'] as const) {
      const s = session('mental', direction),
        q = s.questions[0];
      expect(audioEligibility(s, q, q.targets[0].id, 'word')).toBe(false);
      s.mentalRevealedIds = [q.id];
      expect(audioEligibility(s, q, q.targets[0].id, 'word')).toBe(true);
    }
    const legacy = session('mental', 'meaning');
    const question = legacy.questions[0];
    question.recallDirection = 'meaning';
    expect(audioEligibility(legacy, question, question.targets[0].id, 'word')).toBe(true);
    for (const exercise of [
      'matching',
      'ja-en-choice',
      'context-meaning',
      'en-ja-choice',
    ] as const) {
      const s = session('ja-en-type');
      s.questions[0].exercise = exercise;
      expect(
        audioEligibility(
          s,
          s.questions[0],
          words[0].id,
          exercise === 'en-ja-choice' ? 'option' : 'word',
        ),
      ).toBe(true);
    }
  });
  it('classifies pre-answer playback by the tested skill for every exercise (F02)', () => {
    const meaning = ['matching', 'ja-en-choice', 'ja-en-type', 'context-meaning'] as const;
    const revealing = [
      'en-ja-choice',
      'en-ja-type',
      'word-building',
      'reading',
      'sentence-completion',
      'sentence-choice',
    ] as const;
    for (const exercise of [...meaning, ...revealing]) {
      const s = session('ja-en-type');
      s.questions[0].exercise = exercise;
      expect(audioIsAssistance(s, s.questions[0], words[0].id)).toBe(
        !(meaning as readonly string[]).includes(exercise),
      );
      s.resolved = [words[0].id];
      expect(audioIsAssistance(s, s.questions[0], words[0].id)).toBe(false);
    }
    const legacy = session('mental', 'meaning');
    legacy.questions[0].recallDirection = 'meaning';
    expect(audioIsAssistance(legacy, legacy.questions[0], words[0].id)).toBe(false);
    for (const direction of [undefined, 'reading', 'production'] as const) {
      const s = session('mental', direction);
      s.questions[0].recallDirection = direction;
      expect(audioIsAssistance(s, s.questions[0], words[0].id)).toBe(true);
    }
    const intro = session('introduction');
    expect(audioIsAssistance(intro, intro.questions[0], words[0].id)).toBe(false);
  });
  it('blocks protected checks and all deferred exam playback, including after submission', () => {
    for (const mode of ['assessment', 'exam'] as const) {
      const s = session('ja-en-type');
      s.config = { ...s.config, mode, feedbackMode: 'deferred' };
      expect(audioEligibility(s, s.questions[0], words[0].id, 'word')).toBe(false);
      s.resolved = [words[0].id];
      expect(audioEligibility(s, s.questions[0], words[0].id, 'word')).toBe(false);
    }
    const s = session('mental');
    s.config.guidedCheck = true;
    expect(audioEligibility(s, s.questions[0], words[0].id, 'word')).toBe(false);
    s.mentalRevealedIds = [s.questions[0].id];
    expect(audioEligibility(s, s.questions[0], words[0].id, 'word')).toBe(true);
  });
});

describe('audio evidence and backups', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await db.words.bulkPut(words);
    await db.settings.put(defaultSettings);
  });
  it('persists assistance before an answer without changing correctness and excludes independent credit', async () => {
    // English → Japanese option audio speaks candidate answers, so it is assistance (F02).
    const s = await startSession({ ...config, exercises: ['en-ja-choice'] }),
      q = s.questions[0];
    await recordAudioAssistance(s.id, q.id, q.targets[0].id, 'option');
    expect((await db.sessions.get(s.id))?.audioAssistedKeys).toHaveLength(1);
    const a = (await submitAnswer(s.id, q.targets[0].id, q.targets[0].id, {
      hint: false,
      durationMs: 1,
    }))!;
    expect(a.result).toBe('correct');
    expect(a.audioAssisted).toBe(true);
    expect(eligibleIndependent(a)).toBe(false);
    expect(wordMetrics([a]).profiles.recognition.difficulties).toBe(1);
    expect(summarize([a]).assistedRate).toBe(1);
  });
  it('keeps independent meaning recall when the visible Japanese prompt is pronounced (F02)', async () => {
    const s = await startSession({ ...config, exercises: ['ja-en-type'] }),
      q = s.questions[0];
    await recordAudioAssistance(s.id, q.id, q.targets[0].id, 'word');
    expect((await db.sessions.get(s.id))?.audioAssistedKeys).toBeUndefined();
    const a = (await submitAnswer(s.id, q.targets[0].id, q.expected[0], {
      hint: false,
      durationMs: 1,
      audioAssisted: true,
    }))!;
    expect(a.result).toBe('correct');
    expect(a.audioAssisted).toBe(false);
    expect(eligibleIndependent(a)).toBe(true);
  });
  it('classifies an interrupted pre-F02 meaning recall key by the current rule', async () => {
    const s = await startSession({ ...config, exercises: ['ja-en-type'] }),
      q = s.questions[0];
    await db.sessions.update(s.id, { audioAssistedKeys: [readingKey(q.id, q.targets[0].id)] });
    const a = (await submitAnswer(s.id, q.targets[0].id, q.expected[0], {
      hint: false,
      durationMs: 1,
    }))!;
    expect(a.audioAssisted).toBe(false);
    expect(eligibleIndependent(a)).toBe(true);
  });
  it('never penalizes post-answer playback or allows stale/protected assistance writes', async () => {
    const s = await startSession({ ...config, exercises: ['reading'] }),
      q = s.questions[0];
    await recordAudioAssistance(s.id, q.id, q.targets[0].id, 'word');
    const a = (await submitAnswer(s.id, q.targets[0].id, q.expected[0], {
      hint: false,
      durationMs: 1,
    }))!;
    await recordAudioAssistance(s.id, q.id, q.targets[0].id, 'word');
    expect(a.audioAssisted).toBe(false);
    expect(eligibleIndependent(a)).toBe(true);
    expect((await db.sessions.get(s.id))?.audioAssistedKeys).toBeUndefined();
  });
  it('saves a successful in-memory start with the answer even if its intermediate persistence failed', async () => {
    const s = await startSession({ ...config, exercises: ['en-ja-choice'] }),
      q = s.questions[0];
    const a = (await submitAnswer(s.id, q.targets[0].id, q.targets[0].id, {
      hint: false,
      durationMs: 1,
      audioAssisted: true,
    }))!;
    expect(a.audioAssisted).toBe(true);
    expect((await db.attempts.get(a.id))?.audioAssisted).toBe(true);
    expect((await db.sessions.get(s.id))?.feedback?.id).toBe(a.id);
    expect(eligibleIndependent(a)).toBe(false);
  });
  it('keeps audio-assisted self-report and old unknown metadata distinct; difficulty cannot establish Strong', () => {
    const a = attempt(1, {
      exercise: 'mental',
      assessment: 'knew',
      result: 'self-assessed',
      readingAssisted: false,
      audioAssisted: true,
    });
    const assessed = wordMetrics([a]).profiles.meaning.self;
    expect(assessed.otherAssisted.known).toBe(1);
    expect(assessed.unassisted.total).toBe(0);
    expect(difficulty(a)).toBe(true);
    const old = attempt(2, { exercise: 'mental', assessment: 'knew', result: 'self-assessed' });
    expect(wordMetrics([old]).profiles.meaning.self.unknownAssistance.total).toBe(1);
  });
  it('round trips optional preferences, interrupted assistance and historical data in full backups', async () => {
    const s = await startSession({ ...config, exercises: ['en-ja-choice'] });
    await recordAudioAssistance(s.id, s.questions[0].id, s.questions[0].targets[0].id, 'option');
    expect((await db.sessions.get(s.id))?.audioAssistedKeys).toHaveLength(1);
    await db.settings.update('user', {
      pronunciation: { ...defaultPronunciation, voiceURI: 'saved', rate: 0.8, autoWord: true },
    });
    const b = validateBackup(await createBackup());
    await restoreBackup(b);
    expect((await db.settings.get('user'))?.pronunciation).toEqual(b.settings[0].pronunciation);
    expect((await db.sessions.get(s.id))?.audioAssistedKeys).toEqual(
      b.sessions[0].audioAssistedKeys,
    );
    const old = {
      ...b,
      version: 1,
      sessions: [],
      settings: [{ ...defaultSettings }],
      packLearning: [],
    };
    expect(validateBackup(old).settings[0].pronunciation).toBeUndefined();
  });
});
