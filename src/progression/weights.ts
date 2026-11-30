import { independent, type Attempt, type ExerciseId } from '../domain/models';
import { dimension } from '../analytics/metrics';

// Configurable engineering hypotheses, not a validated memory model.
export const PREPARATION_WEIGHTS: Partial<Record<ExerciseId, number>> = {
  matching: 5,
  'ja-en-choice': 5,
  'en-ja-choice': 5,
  'sentence-choice': 5,
  reading: 15,
  'ja-en-type': 20,
  'en-ja-type': 25,
  'context-meaning': 20,
  'sentence-completion': 25,
};
export const PREPARATION_SELECTION: Partial<Record<ExerciseId, number>> = {
  'ja-en-type': 20,
  'en-ja-type': 20,
  mental: 20,
  reading: 15,
  matching: 10,
  'ja-en-choice': 5,
  'context-meaning': 5,
  'sentence-completion': 5,
};
export const RECOGNITION_CAP = 25;
export function contribution(a: Attempt) {
  if (
    a.hint ||
    a.readingAssisted ||
    a.audioAssisted ||
    a.equivalent ||
    a.phase === 'corrective' ||
    a.phase === 'followup' ||
    a.phase === 'introduction'
  )
    return 0;
  if (a.exercise === 'mental' && a.assessment) {
    // The inherent mental reveal is expected; never invent historical assistance metadata.
    if (
      a.readingAssisted !== false ||
      a.known !== undefined ||
      !['self-assessed', 'revealed'].includes(a.result)
    )
      return 0;
    const exercise = { meaning: 'ja-en-type', production: 'en-ja-type', reading: 'reading' }[
      a.recallDirection ?? 'meaning'
    ] as ExerciseId;
    const weight = PREPARATION_WEIGHTS[exercise]!;
    return a.assessment === 'knew' ? weight : a.assessment === 'partial' ? weight / 2 : 0;
  }
  return independent(a) ? (PREPARATION_WEIGHTS[a.exercise] ?? 0) : 0;
}
export function weightedPreparation(attempts: Attempt[]) {
  const observations = new Map<string, number>();
  const checked = attempts.filter((a) => a.progressionPolicy !== 'weighted-v1' && independent(a));
  // Preserve readiness already earned under v0.7.0–2 without rewriting any evidence.
  const legacyReady =
    checked.some((a) => dimension(a) === 'meaning') &&
    checked.some((a) => dimension(a) === 'production') &&
    new Set(
      checked
        .filter((a) => ['meaning', 'production'].includes(dimension(a)))
        .map((a) => a.sessionId),
    ).size >= 2;
  for (const a of [...attempts].sort((a, b) => a.timestamp.localeCompare(b.timestamp))) {
    if (
      a.phase === 'corrective' ||
      a.phase === 'followup' ||
      a.phase === 'introduction' ||
      a.exercise === 'introduction'
    )
      continue;
    // One initial observation per skill/session. Failed or revealed answers cannot be
    // washed away by a new question or a mental rating in the same session.
    const key = `${a.sessionId}/${dimension(a)}`;
    if (!observations.has(key)) observations.set(key, contribution(a));
  }
  let recognition = 0,
    recall = 0;
  for (const [key, weight] of observations)
    if (key.endsWith('/recognition')) recognition += weight;
    else recall += weight;
  return {
    percent: legacyReady ? 100 : Math.min(100, Math.min(RECOGNITION_CAP, recognition) + recall),
  };
}
