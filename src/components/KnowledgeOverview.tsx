import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp, useAttemptHistory } from '../app/context';
import { Button, ActionDialog } from './ui';
import type { Objective } from '../domain/models';
import { startSession } from '../practice/engine';

export function KnowledgeOverview() {
  const { words, settings, run } = useApp();
  const { metrics } = useAttemptHistory();
  const [objective, setObjective] = useState<Objective>('comprehension');
  const navigate = useNavigate();
  const active = words.filter((w) => !w.archived);
  const counts = new Map<string, number>();
  for (const word of active) {
    const label = metrics.get(word.id)?.objectives[objective].label ?? 'Not assessed';
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return (
    <section className="panel stack">
      <h2>Knowledge in your current library</h2>
      <label>
        Learning objective
        <select
          aria-label="Statistics knowledge objective"
          value={objective}
          onChange={(e) => setObjective(e.target.value as Objective)}
        >
          <option value="comprehension">Comprehension</option>
          <option value="production">Production</option>
          <option value="balanced">Balanced</option>
        </select>
      </label>
      <p>
        {['Not assessed', 'Needs practice', 'Developing', 'Familiar', 'Strong evidence']
          .map((label) => `${label}: ${counts.get(label) ?? 0}`)
          .join(' · ')}
      </p>
      <Button
        variant="secondary"
        disabled={
          !active.some((w) => metrics.get(w.id)?.objectives[objective].label === 'Needs practice')
        }
        onClick={() =>
          run(async () => {
            const wordIds = active
              .filter((w) => metrics.get(w.id)?.objectives[objective].label === 'Needs practice')
              .map((w) => w.id);
            const session = await startSession({
              ...settings.config,
              objective,
              selection: 'random',
              packIds: [],
              wordIds,
              adaptive: true,
              mode: 'practice',
              feedbackMode: 'immediate',
            });
            navigate(`/practice?session=${session.id}`);
          })
        }
      >
        Practice weaknesses for this objective
      </Button>
      <ActionDialog title="How knowledge labels work">
        <p>
          Recent evidence is evaluated separately for each skill, without time decay. Familiar needs
          at least 3 eligible checks and 75% recorded accuracy, with at most 25% difficulty
          evidence. Strong skill evidence needs 4 successful skill/session observations across at
          least 3 sessions, 85% accuracy and at most 15% difficulty evidence. Objective Strong
          requires 6 observations and 4 initial recall successes across 3 sessions. Successful
          meaning recall in 3 sessions is required for Comprehension, Japanese production in 3
          sessions for Production, and both for Balanced. Recognition alone, corrections and mental
          recall ratings never establish Strong. Untested skills remain Not assessed.
        </p>
        <p>
          These thresholds and selection weights are conservative engineering hypotheses, not memory
          probabilities. Mental recall ratings preserve their outcome and assistance details.
        </p>
      </ActionDialog>
    </section>
  );
}
