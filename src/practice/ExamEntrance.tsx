import { Back } from '../components/Back';
import { useEffect, useId, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, ChevronDown, TriangleAlert } from 'lucide-react';
import { effectiveDifficulty } from '../analytics/metrics';
import { useApp, useAttemptHistory } from '../app/context';
import { Button, ButtonLink, Empty } from '../components/ui';
import { db } from '../db/database';
import type { ExamState } from '../domain/models';
import { sessionHref } from '../guided/activity';
import { startOfficialExam } from '../guided/continuePack';
import { usePackLaunch } from '../guided/PackLaunch';
import { orderedMembers } from '../guided/policy';
import { packProgression } from '../guided/progression';
import { EXAM_PASS_PERCENT, examSectionNames } from '../progression/policy';
import { examLimit, examLimitText } from './examTiming';
import { useImmersiveLearning } from './useImmersiveLearning';
import { previewOfficialExam } from './engine';
import { ShortcutKey } from './ShortcutKey';
import { useShortcuts } from './shortcuts';

type Plan = { seed: number; sections: ExamState['sections']; contents: string };

/**
 * The entrance of a new final exam (D14): the plan shown here, from the generated questions, is
 * the exam that begins. The learner explicitly resolves any ongoing session before it starts.
 */
export function ExamEntrancePage() {
  const { packId = '' } = useParams();
  const { packs, words, examples, sessions, settings, credits } = useApp();
  const { attemptsBySession, attemptsByWord, metrics } = useAttemptHistory();
  const saved = useLiveQuery(() => db.packLearning.get(packId), [packId]);
  const { busy, conflictDialog, switchActivity } = usePackLaunch();
  // Phones hide the global navigation here like other learning screens; Begin exam and Return to
  // pack stay in a footer at the bottom of the screen (PA-18).
  useImmersiveLearning();
  const [plan, setPlan] = useState<Plan>();
  const [error, setError] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [rulesOpen, setRulesOpen] = useState(false);
  const rulesId = useId();
  // Each preview request; a failed Begin exam or Try again asks for a fresh plan.
  const [request, setRequest] = useState(0);
  const pack = packs.find((p) => p.id === packId);
  const members = pack ? orderedMembers(words, packId, pack.wordOrder) : [];
  const evidence = members.flatMap((word) => attemptsByWord.get(word.id) ?? []);
  const stage =
    pack &&
    packProgression(
      packId,
      members,
      saved,
      sessions,
      evidence,
      examples,
      attemptsBySession,
      credits,
    );
  const contents = stage?.exams.contents;
  const ready = !!stage?.unlocked;
  // Difficulty never blocks a prepared pack; before the first pass it is worth knowing (16A).
  const difficult = stage?.exams.learned
    ? 0
    : members.filter((word) => effectiveDifficulty(word, metrics.get(word.id))).length;
  useEffect(() => {
    if (!ready || !contents || plan?.contents === contents) return;
    let current = true;
    setPreviewError('');
    previewOfficialExam(settings.config, packId, members, contents).then(
      (preview) => current && setPlan({ ...preview, contents }),
      (e: unknown) =>
        current && setPreviewError(e instanceof Error ? e.message : 'Could not prepare the exam'),
    );
    return () => {
      current = false;
    };
  }, [ready, contents, packId, request]);
  const shown = plan?.contents === contents ? plan : undefined;
  const canBegin = !!shown && !busy;
  function begin() {
    if (!shown) return;
    setError('');
    switchActivity(
      'begin-exam',
      async () =>
        sessionHref(
          await startOfficialExam(settings.config, packId, members, shown.contents, shown),
        ),
      packId,
      (e) => {
        setError(e instanceof Error ? e.message : 'Could not begin the exam');
        // A changed library or plan needs a fresh preview before the learner begins.
        setPlan(undefined);
        setRequest((n) => n + 1);
      },
    );
  }
  useShortcuts({ next: canBegin ? begin : undefined });
  if (!pack)
    return (
      <Empty title="Pack unavailable">
        <Link to="/packs">Return to Packs</Link>
      </Empty>
    );
  const total = shown?.sections.reduce((sum, section) => sum + section.count, 0) ?? 0;
  return (
    <div className="exam-entrance stack">
      <Back parent={`/packs/${packId}`} />
      <header className="exam-entrance-heading">
        <h1>Final exam</h1>
        <p className="muted">{pack.name}</p>
      </header>
      {!ready ? (
        <section className="panel stack">
          <p>Introduce and fully prepare every word in this pack before taking the final exam.</p>
          <ButtonLink variant="secondary" to={`/packs/${packId}`}>
            <ArrowLeft size={17} /> Return to pack
          </ButtonLink>
        </section>
      ) : (
        <>
          <section className="panel exam-plan stack" aria-label="Exam plan" aria-busy={!shown}>
            {shown ? (
              <>
                <dl className="exam-plan-metrics">
                  <div>
                    <dt>Questions</dt>
                    <dd>{total}</dd>
                  </div>
                  <div>
                    <dt>Time limit</dt>
                    <dd>{examLimitText(examLimit(shown.sections))}</dd>
                  </div>
                  <div>
                    <dt>Pass mark</dt>
                    <dd>{EXAM_PASS_PERCENT}%</dd>
                  </div>
                </dl>
                <ul className="exam-plan-sections" aria-label="Exercise types">
                  {shown.sections.map((section) => (
                    <li key={section.exercise}>{examSectionNames[section.exercise]}</li>
                  ))}
                </ul>
                <div className="exam-rules">
                  <Button
                    variant="ghost"
                    aria-expanded={rulesOpen}
                    aria-controls={rulesId}
                    onClick={() => setRulesOpen(!rulesOpen)}
                  >
                    Exam rules <ChevronDown size={16} aria-hidden="true" />
                  </Button>
                  <ul id={rulesId} className="exam-plan-rules" hidden={!rulesOpen}>
                    <li>Skip questions and return to edit answers before submitting.</li>
                    <li>Review feedback after submission.</li>
                    <li>Unanswered questions receive no credit.</li>
                    <li>
                      Save &amp; exit pauses the timer. So does leaving Kotoba: the question stays
                      covered until you resume.
                    </li>
                    <li>The exam submits automatically when time runs out.</li>
                  </ul>
                </div>
              </>
            ) : (
              !previewError && <p role="status">Preparing the exam…</p>
            )}
          </section>
          {difficult > 0 && (
            <p className="exam-difficult-warning" role="note">
              <TriangleAlert size={17} aria-hidden="true" />
              <span>
                {difficult === 1 ? '1 word is' : `${difficult} words are`} still difficult. You can
                take the exam now or practice {difficult === 1 ? 'it' : 'them'} first from the pack.
              </span>
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {previewError && (
            <p role="alert">
              {previewError}{' '}
              <Button
                variant="secondary"
                onClick={() => {
                  setPreviewError('');
                  setRequest((n) => n + 1);
                }}
              >
                Try again
              </Button>
            </p>
          )}
          <div className="exam-entrance-actions">
            <Button data-practice-primary disabled={!canBegin} onClick={begin}>
              Begin exam <ShortcutKey action="next" active={canBegin} />
            </Button>
            <ButtonLink variant="ghost" to={`/packs/${packId}`}>
              Return to pack
            </ButtonLink>
          </div>
        </>
      )}
      {conflictDialog}
    </div>
  );
}
