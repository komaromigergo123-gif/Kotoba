import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../app/context';
import { Button, Dialog } from '../components/ui';
import { db } from '../db/database';
import type { Session } from '../domain/models';
import { finishSession } from '../practice/engine';
import { packSessionId, sessionHref, sessionResumeAction } from './activity';
import { finishGroup } from './service';

/** What a confirmed switch starts, named in the dialog's action and question. */
export type SwitchTarget = 'pack' | 'difficult' | 'exam' | 'practice';
const targetText: Record<SwitchTarget, { action: string; question: string }> = {
  pack: { action: 'start pack', question: 'start this pack' },
  difficult: {
    action: 'practice difficult words',
    question: 'practice this pack’s difficult words',
  },
  exam: { action: 'open exam', question: 'open the final exam' },
  practice: { action: 'start practice', question: 'start this practice' },
};

const examSession = (session: Session) =>
  !!session.config.mode && session.config.mode !== 'practice';

/**
 * Ends the session in the way its own Finish control does, inside the caller's transaction:
 * guided group practice finishes the group early (exact remaining questions kept), an exam is
 * submitted with its saved answers, and any other session is finished with its answers kept.
 */
async function finishForSwitch(session: Session) {
  const current = await db.sessions.get(session.id);
  if (current?.status !== 'active') return;
  if (current.guided?.phase === 'practice')
    await finishGroup(current.guided.packId, current.guided.groupId, 'practice');
  else await finishSession(current.id);
}

export function usePackLaunch() {
  const { packs, sessions, run } = useApp();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<{
    sessionId: string;
    target: SwitchTarget;
    start: () => Promise<string>;
  }>();
  // Confirmation step shown inside the conflict dialog rather than a second, stacked dialog.
  const [finishing, setFinishing] = useState(false);
  const finishButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (finishing) finishButton.current?.focus();
  }, [finishing]);
  useEffect(() => {
    if (!conflict) setFinishing(false);
  }, [conflict]);
  const interrupted = sessions.find((session) => session.status === 'active' && !session.guided);
  const paused = sessions.find(
    (session) => session.id === conflict?.sessionId && session.status === 'active',
  );
  const exam = !!paused && examSession(paused);
  const activity = paused?.guided
    ? 'pack practice'
    : paused?.officialExam
      ? 'final exam'
      : paused?.config.mode === 'assessment'
        ? 'assessment'
        : paused?.config.mode === 'exam'
          ? 'exam'
          : 'practice';
  const target = targetText[conflict?.target ?? 'pack'];

  async function launch(start: () => Promise<string>) {
    setBusy(true);
    try {
      await run(async () => navigate(await start()));
    } finally {
      setBusy(false);
    }
  }

  function launchPack(packId: string, ordinary: boolean, start: () => Promise<string>) {
    if (busy) return;
    if (ordinary && interrupted && packSessionId(interrupted) !== packId) {
      setConflict({ sessionId: interrupted.id, target: 'pack', start });
      return;
    }
    void launch(start);
  }

  /**
   * A pack's secondary activity (difficult words, retake exam). Any paused ordinary practice or
   * exam, of this pack or another, would block it: the learner resumes it, or confirms finishing
   * it first. `blocking` adds a session of the pack itself that must end too (the entrance of a
   * new exam opens only when the pack has no active session).
   */
  function switchActivity(target: SwitchTarget, start: () => Promise<string>, blocking?: Session) {
    if (busy) return;
    const conflicting = interrupted ?? blocking;
    if (conflicting) {
      setConflict({ sessionId: conflicting.id, target, start });
      return;
    }
    void launch(start);
  }

  const conflictDialog = (
    <Dialog
      open={!!conflict && !!paused}
      onOpenChange={() => setConflict(undefined)}
      title={`Interrupted ${activity}`}
      className={finishing ? 'confirm-dialog confirm-step' : undefined}
    >
      {paused && conflict && finishing && (
        <>
          <p>
            {exam ? (
              <>
                Submit the {activity} in progress and {target.question}? Saved answers are scored
                now and unanswered questions receive no credit
                {paused.officialExam ? ', so an incomplete exam cannot pass.' : '.'}
              </>
            ) : paused.guided?.phase === 'practice' ? (
              <>
                Finish this group early and {target.question}? Unfinished words remain available;
                submitted answers are kept.
              </>
            ) : (
              <>
                Finish the interrupted {activity} and {target.question}? Submitted answers remain in
                history.
              </>
            )}
          </p>
          <div className="dialog-actions">
            <Button variant="secondary" onClick={() => setFinishing(false)}>
              Cancel
            </Button>
            <Button
              ref={finishButton}
              disabled={busy}
              onClick={() => {
                setConflict(undefined);
                void launch(() =>
                  db.transaction('rw', db.tables, async () => {
                    await finishForSwitch(paused);
                    return conflict.start();
                  }),
                );
              }}
            >
              {exam ? 'Submit' : 'Finish'} &amp; {target.action}
            </Button>
          </div>
        </>
      )}
      {paused && conflict && !finishing && (
        <>
          <p>
            {paused.config.packIds
              .map((id) => packs.find((p) => p.id === id)?.name ?? 'Deleted pack')
              .join(', ') || 'Whole collection'}{' '}
            · {paused.index + 1} / {paused.questions.length} questions.{' '}
            {exam ? 'Saved answers are kept.' : 'Submitted answers and progress are saved.'}
          </p>
          <div className="dialog-actions">
            <Button onClick={() => navigate(sessionHref(paused))}>
              {activity === 'practice' || paused.guided
                ? 'Resume interrupted practice'
                : sessionResumeAction(paused)}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setFinishing(true)}>
              {exam ? 'Submit' : 'Finish'} interrupted {activity} &amp; {target.action}
            </Button>
            <Button variant="ghost" onClick={() => setConflict(undefined)}>
              Keep paused
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );

  return { busy, launch, launchPack, switchActivity, conflictDialog };
}
