import { describe, expect, it } from 'vitest';
import { defaultConfig, type Config } from '../domain/models';
import { exercises, registry } from './exercises';
import { examSectionNames } from '../progression/policy';
import { packExercises } from '../progression/skills';
import {
  PRACTICE_EXERCISES,
  automaticExercises,
  difficultPracticeConfig,
  exercisePreferences,
  globalDifficultConfig,
  quickPractice,
  usesAutomaticExercises,
} from './quickPractice';

// v0.16.1: adaptive practice uses every suitable exercise unless the learner restricts it.
describe('automatic exercise preferences (v0.16.1)', () => {
  const saved = (change: Partial<Config>): Config => ({ ...defaultConfig, ...change });

  it('lists the nine selectable exercises, the same set packs use', () => {
    expect(PRACTICE_EXERCISES).toHaveLength(9);
    expect([...PRACTICE_EXERCISES].sort()).toEqual([...packExercises].sort());
  });

  it('reads a fresh library as automatic exercises', () => {
    const quick = quickPractice(defaultConfig);
    expect(usesAutomaticExercises(quick)).toBe(true);
    expect(quick.adaptive).toBe(true);
  });

  it('repairs an empty or retired-only saved list without writing it', () => {
    // The schema forbids an empty list, but stored rows are read without validation.
    const empty = saved({ exercises: [] as unknown as Config['exercises'] });
    expect(usesAutomaticExercises(quickPractice(empty))).toBe(true);
    const retired = saved({ exercises: ['introduction'] });
    expect(usesAutomaticExercises(quickPractice(retired))).toBe(true);
    expect(empty.exercises).toEqual([]);
  });

  it('reads the former adaptive default as automatic, but keeps it when manual', () => {
    const former = saved({
      adaptive: true,
      exercises: [
        'reading',
        'matching',
        'ja-en-choice',
        'en-ja-choice',
        'ja-en-type',
        'word-building',
      ],
    });
    expect(usesAutomaticExercises(exercisePreferences(former))).toBe(true);
    const manual = { ...former, adaptive: false };
    expect(exercisePreferences(manual).exercises).toHaveLength(6);
    expect(usesAutomaticExercises(exercisePreferences(manual))).toBe(false);
  });

  it('keeps intentional restrictions, adaptive or not', () => {
    for (const adaptive of [true, false]) {
      const restricted = saved({ adaptive, exercises: ['mental', 'reading'] });
      const read = quickPractice(restricted);
      expect(read.exercises).toEqual(['mental', 'reading']);
      expect(read.adaptive).toBe(adaptive);
      expect(usesAutomaticExercises(read)).toBe(false);
    }
  });

  it('starts global difficult words from automatic exercises and the whole library', () => {
    const narrowed = saved({ adaptive: false, exercises: ['matching'], packIds: ['pack-a'] });
    const global = globalDifficultConfig(narrowed);
    expect(global.packIds).toEqual([]);
    expect(global.count).toBe(10);
    expect(global.isolated).toBe(true);
    expect(global.introducedOnly).toBeUndefined();
    expect(usesAutomaticExercises(global)).toBe(true);
    const packs = globalDifficultConfig(narrowed, ['pack-b']);
    expect(packs.packIds).toEqual(['pack-b']);
    expect(packs.introducedOnly).toBe(true);
    // A setup restriction is kept when explicitly launched.
    const custom = difficultPracticeConfig({ ...narrowed, adaptive: true }, []);
    expect(custom.exercises).toEqual(['matching']);
  });

  it('automaticExercises keeps every other preference', () => {
    const base = saved({ objective: 'comprehension', count: 33 });
    expect(automaticExercises(base)).toMatchObject({ objective: 'comprehension', count: 33 });
  });
});

describe('learner-facing exercise names (v0.16.1)', () => {
  it('renames four exercises without changing identifiers', () => {
    expect(registry['ja-en-type'].name).toBe('Type the meaning');
    expect(registry.reading.name).toBe('Type the reading');
    expect(registry.mental.name).toBe('Flashcards');
    expect(registry['sentence-choice'].name).toBe('Sentence completion (multiple choice)');
    expect(registry['sentence-completion'].name).toBe('Sentence completion');
    expect(examSectionNames['ja-en-type']).toBe('Type the meaning');
    expect(examSectionNames.reading).toBe('Type the reading');
    const names = exercises.map(({ name }) => name).join(' ');
    expect(names).not.toMatch(/Mental recall|Meaning recall|Kanji reading|Scaffolded/);
  });
});
