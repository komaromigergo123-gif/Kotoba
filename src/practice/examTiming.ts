import type { ExamState, ExamTiming } from '../domain/models';
import type { OFFICIAL_EXAM_SECTIONS } from '../progression/policy';

export const timingPolicy = 'shared-v1';
const secondsPerQuestion: Record<(typeof OFFICIAL_EXAM_SECTIONS)[number], number> = {
  'ja-en-type': 10,
  reading: 15,
  'word-building': 20,
  'sentence-completion': 30,
};

export function examLimit(sections: ExamState['sections']) {
  return sections.reduce((ms, { exercise, count }) => {
    if (!(exercise in secondsPerQuestion)) throw new Error('Unsupported exam section.');
    return ms + 1000 * count * secondsPerQuestion[exercise as keyof typeof secondsPerQuestion];
  }, 0);
}

export function remaining(t: ExamTiming, at = Date.now()) {
  if (t.state === 'paused') return t.remainingMs;
  if (t.state === 'finished') return t.limitMs - t.elapsedMs;
  return Math.max(0, Math.min(t.limitMs, t.deadline - at));
}

export function countdown(ms: number) {
  const total = Math.ceil(ms / 1000);
  const fields = [Math.floor(total / 60) % 60, total % 60];
  if (total >= 3600) fields.unshift(Math.floor(total / 3600));
  return fields.map((n) => String(n).padStart(2, '0')).join(':');
}

/** A time limit in words: 3 min, 1 h 5 min, 2 min 30 s (PA-18). */
export function examLimitText(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = seconds % 60;
  return (
    [hours && `${hours} h`, minutes && `${minutes} min`, rest && `${rest} s`]
      .filter(Boolean)
      .join(' ') || '0 min'
  );
}

export function timingSummary(t?: ExamTiming) {
  if (!t) return 'Untimed';
  if (t.state !== 'finished') return;
  return (
    (t.expired ? 'Time expired · ' : '') +
    'Time taken: ' +
    examLimitText(t.elapsedMs) +
    ' / ' +
    examLimitText(t.limitMs)
  );
}
