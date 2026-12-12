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

export function examDuration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  return (
    (hours ? hours + 'h ' : '') + (Math.floor(seconds / 60) % 60) + 'm ' + (seconds % 60) + 's'
  );
}

export function timingSummary(t?: ExamTiming) {
  if (!t) return 'Untimed';
  if (t.state !== 'finished') return;
  return (
    (t.expired ? 'Time expired · ' : '') +
    'Time taken: ' +
    examDuration(t.elapsedMs) +
    ' / ' +
    examDuration(t.limitMs)
  );
}
