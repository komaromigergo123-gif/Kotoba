import { folderHref } from '../pages/packFolders';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../app/context';
import { db } from '../db/database';
import { Button, Empty, ActionDialog } from '../components/ui';
import { currentGroup, recoverLearning } from './lifecycle';
import { groupEvidence, orderedMembers } from './policy';
import { learningProgress, startLearning } from './service';

export function LearningOverviewPage() {
  const { packId = '' } = useParams();
  const { packs, words, sessions, attempts, attemptsBySession, run } = useApp();
  const saved = useLiveQuery(() => db.packLearning.get(packId), [packId]);
  const navigate = useNavigate();
  const pack = packs.find((p) => p.id === packId);
  if (!pack)
    return (
      <Empty title="Pack unavailable">
        <Link to="/packs">Return to packs</Link>
      </Empty>
    );
  const members = orderedMembers(words, packId, pack.wordOrder);
  const learning = recoverLearning(saved, members, sessions);
  const current = currentGroup(learning);
  const progress = learningProgress(learning, members, attempts, attemptsBySession);
  const byId = new Map(words.map((w) => [w.id, w]));
  const assigned = new Set(learning?.groups.flatMap((g) => g.wordIds));
  return (
    <div className="stack">
      <div className="page-heading heading-actions">
        <div>
          <h1>{pack.name}</h1>
          <p>Learning overview</p>
        </div>
        <Link to={folderHref(pack.folderId)}>Back to packs</Link>
        <Button
          disabled={!members.length}
          onClick={() =>
            run(async () => {
              await startLearning(packId);
              navigate(`/packs/${packId}/learn`);
            })
          }
        >
          {current ? 'Resume learning' : 'Start learning'}
        </Button>
      </div>
      <p>
        {members.length} words · {progress.introduced} introduced · {progress.completed} finished
        practice · {progress.remaining} to introduce
      </p>
      <p className="muted">
        Workflow progress records introduction and practice, not mastery or retention.
      </p>
      {learning?.groups.map((g, index) => {
        const evidence = groupEvidence(
          g,
          g.sessionIds.flatMap((id) => attemptsBySession.get(id) ?? []),
        );
        const checks = new Set(
          g.sessionIds.filter((id) =>
            sessions.some((s) => s.id === id && s.guided?.phase === 'check'),
          ),
        );
        const session = sessions.find(
          (s) =>
            s.guided?.groupId === g.id && (s.status === 'active' || s.id === g.resumeSessionId),
        );
        return (
          <section className="panel stack group-overview" key={g.id}>
            <h2>
              Group {index + 1}
              {g.id === current?.id ? ' · Current' : ''} ·{' '}
              {g.phase === 'complete'
                ? g.checkSkipped
                  ? 'Complete · recall check skipped'
                  : 'Complete'
                : g.phase === 'discover'
                  ? 'Introduction unfinished'
                  : g.phase === 'practice'
                    ? 'Practice unfinished'
                    : 'Recall check unfinished'}
            </h2>
            {session && (
              <p>
                {session.index} / {session.questions.length} questions advanced
                {session.feedback ? ' · Answer review saved' : ''}
              </p>
            )}
            <ActionDialog title={`Group ${index + 1} vocabulary`} label="View words">
              {() => (
                <ul>
                  {g.wordIds.map((id) => {
                    const word = byId.get(id);
                    return (
                      <li key={id}>
                        <span lang="ja">{word?.japanese ?? 'Deleted vocabulary'}</span>
                        {word ? ` · ${word.meanings.join('; ')}` : ''} ·{' '}
                        {evidence.practiced.has(id)
                          ? `Practiced · ${evidence.evidence.some((a) => a.vocabularyId === id && checks.has(a.sessionId)) ? 'Recall check recorded' : g.checkSkipped ? 'Recall check skipped' : 'Recall check unfinished'}`
                          : g.introduced[id]
                            ? 'Introduced · practice unfinished'
                            : 'Not introduced'}
                        {word?.archived
                          ? ' · Archived'
                          : word && !word.packIds.includes(packId)
                            ? ' · Removed from pack'
                            : ''}
                      </li>
                    );
                  })}
                </ul>
              )}
            </ActionDialog>
          </section>
        );
      })}
      <p>{members.filter((w) => !assigned.has(w.id)).length} words not yet assigned to a group.</p>
    </div>
  );
}
