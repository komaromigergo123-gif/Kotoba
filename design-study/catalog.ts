export const designs = { A: 'Refined', B: 'Cadence', C: 'Paper', D: 'Playback' };
export type Design = keyof typeof designs;
export const screens = {
  home: 'Home',
  packs: 'Packs',
  overview: 'Pack overview',
  practice: 'Practice',
  exercise: 'Exercise',
  correct: 'Correct answer',
  incorrect: 'Incorrect answer',
  results: 'Session results',
  appearance: 'Appearance',
  library: 'Vocabulary',
  edit: 'Edit word',
  history: 'Exercise history',
  stats: 'Statistics',
};
export type Screen = keyof typeof screens;
export const activities = {
  intro: 'Vocabulary introduction',
  flash: 'Flashcards',
  ja: 'Japanese → English',
  en: 'English → Japanese',
  meaning: 'Type the meaning',
  reading: 'Type the reading',
  build: 'Word building',
  match: 'Matching pairs',
  sentence: 'Sentence completion',
  choice: 'Sentence with choices',
};
export type Kind = keyof typeof activities;
export const kinds = Object.keys(activities) as Kind[];
export type Route = { design: Design; screen: Screen; kind: Kind };
export const isExercise = (s: Screen) => ['exercise', 'correct', 'incorrect'].includes(s);
export function initial(): Route {
  const q = new URLSearchParams(location.search);
  function pick<T extends string>(key: string, options: Record<T, string>, fallback: T) {
    const v = q.get(key) as T;
    return Object.hasOwn(options, v) ? v : fallback;
  }
  return {
    design: pick('design', designs, 'A'),
    screen: pick('screen', screens, 'home'),
    kind: pick('kind', activities, 'ja'),
  };
}
