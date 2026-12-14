import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, ClipboardCheck } from 'lucide-react';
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

/** What each section asks for; shared by the entrance and the section transitions. */
export const examSectionTasks: Record<string, string> = {
  'ja-en-type': 'Type the English meaning of each word.',
  'word-building': 'Build each word from character tiles.',
  reading: 'Type the kana reading of each word.',
  'sentence-completion': 'Type the missing expression in each sentence.',
};

type Plan = { seed: number; sections: ExamState['sections']; contents: string };

/**
 * The entrance of a new final exam (D14): the plan shown here, from the generated questions, is
 * the exam that begins. The learner explicitly resolves any ongoing session before it starts.
 */
export function ExamEntrancePage() {
  const { packId = '' } = useParams();
  const { packs, words, examples, sessions, settings } = useApp();
  const { attemptsBySession, attemptsByWord } = useAttemptHistory();
  const saved = useLiveQuery(() => db.packLearning.get(packId), [packId]);
  const { busy, conflictDialog, switchActivity } = usePackLaunch();
  // Phones hide the global navigation here like other learning screens; Begin exam and Return to
  // pack stay in a footer at the bottom of the screen (PA-18).
  useImmersiveLearning();
  const [plan, setPlan] = useState<Plan>();
  const [error, setError] = useState('');
  const [previewError, setPreviewError] = useState('');
  // Each preview request; a failed Begin exam or Try again asks for a fresh plan.
  const [request, setRequest] = useState(0);
  const pack = packs.find((p) => p.id === packId);
  const members = pack ? orderedMembers(words, packId, pack.wordOrder) : [];
  const evidence = members.flatMap((word) => attemptsByWord.get(word.id) ?? []);
  const stage =
    pack &&
    packProgression(packId, members, saved, sessions, evidence, examples, attemptsBySession);
  const contents = stage?.exams.contents;
  const ready = !!stage?.unlocked;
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
      <header className="exam-entrance-heading">
        <span className="exam-entrance-icon" aria-hidden="true">
          <ClipboardCheck size={26} />
        </span>
        <div>
          <h1>Final exam</h1>
          <p className="muted">{pack.name}</p>
        </div>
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
            <p className="exam-plan-total">
              {shown ? (
                <>
                  <strong>{total}</strong> {total === 1 ? 'question' : 'questions'} ·{' '}
                  {shown.sections.length} {shown.sections.length === 1 ? 'section' : 'sections'} ·
                  Time limit: <strong>{examLimitText(examLimit(shown.sections))}</strong>
                </>
              ) : previewError ? (
                'The exam could not be prepared.'
              ) : (
                'Preparing the exam…'
              )}
            </p>
            {shown && (
              <ol className="exam-plan-sections">
                {shown.sections.map((section, index) => (
                  <li key={section.exercise}>
                    <span className="exam-plan-number" aria-hidden="true">
                      {index + 1}
                    </span>
                    <div>
                      <strong>{examSectionNames[section.exercise]}</strong>
                      <span className="muted">{examSectionTasks[section.exercise]}</span>
                    </div>
                    <span className="exam-plan-count">
                      {section.count} {section.count === 1 ? 'question' : 'questions'}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <ul className="exam-plan-rules">
              <li>No feedback until you submit the exam.</li>
              <li>Skip, revisit and edit answers before submitting.</li>
              <li>
                Pass with {EXAM_PASS_PERCENT}% or more. Unanswered questions receive no credit.
              </li>
              <li>
                One shared timer. Only Save &amp; exit pauses it. The exam submits automatically
                when time runs out.
              </li>
            </ul>
          </section>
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
