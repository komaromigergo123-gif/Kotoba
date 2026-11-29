import type { Word, Attempt } from '../domain/models';
import type { metricsByWord } from './metrics';
import { wordMetrics } from './metrics';

export function learningDashboard(
  words: Word[],
  attempts: Attempt[],
  metrics: ReturnType<typeof metricsByWord>,
  range: string,
  now = Date.now(),
  historicalIds?: Set<string> | null,
) {
  const ids = historicalIds === undefined ? new Set(words.map((w) => w.id)) : historicalIds;
  const cutoff = range === 'all' ? -Infinity : now - Number(range) * 86400000;
  const evidence = attempts.filter(
    (a) => (!ids || ids.has(a.vocabularyId)) && Date.parse(a.timestamp) >= cutoff,
  );
  const empty = wordMetrics([]);
  const categories = new Map<string, number>(
    ['Unpracticed', 'Learning', 'Struggling', 'Familiar', 'Strong'].map((s) => [s, 0]),
  );
  for (const w of words) {
    const status = (metrics.get(w.id) ?? empty).status;
    categories.set(status, (categories.get(status) ?? 0) + 1);
  }
  const days = new Map<string, Set<string>>();
  for (const a of evidence) {
    const date = a.timestamp.slice(0, 10);
    let group = days.get(date);
    if (!group) {
      group = new Set();
      days.set(date, group);
    }
    group.add(a.vocabularyId);
  }
  const seen = new Set<string>();
  const history = [...days]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, group]) => {
      for (const id of group) seen.add(id);
      return { date, encountered: seen.size };
    });
  return {
    evidence,
    history,
    strong: categories.get('Strong') ?? 0,
    distribution: [...categories].map(([label, count]) => ({ label, count })),
  };
}
