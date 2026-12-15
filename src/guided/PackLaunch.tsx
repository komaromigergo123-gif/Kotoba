import { useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../app/context';
import { Button, Dialog } from '../components/ui';
import { db } from '../db/database';
import type { Session } from '../domain/models';
import { finishSession } from '../practice/engine';
import { packSessionId, sessionActivityName, sessionHref } from './activity';
import { continuePack, examEntranceHref } from './continuePack';
import { startsOrdinaryPackSession, type PackNext } from './progression';
import { finishGroup } from './service';

const actions = {
  pack: 'start pack practice',
  guided: 'continue learning',
  difficult: 'practice difficult words',
  exam: 'open the Final exam',
  'begin-exam': 'begin the new exam',
  practice: 'start new practice',
  mistakes: 'practice mistakes',
};
export type SwitchTarget = keyof typeof actions;

type Launch = {
  target: SwitchTarget;
  start: () => Promise<string>;
  examPackId?: string;
  guidedPackId?: string;
  onError?: (error: unknown) => void;
};

async function finishForSwitch(session: Session) {
  if (session.guided?.phase === 'practice')
    await finishGroup(session.guided.packId, session.guided.groupId, 'practice');
  else await finishSession(session.id);
}

export function usePackLaunch() {
  const { packs, run } = useApp();
  const navigate = useNavigate();
  const descriptionId = useId();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<{ sessions: Session[]; launch: Launch }>();
  const [finishing, setFinishing] = useState(false);

  function close() {
    setConflict(undefined);
    setFinishing(false);
  }

  async function perform(launch: Launch, confirmedIds: string[] = []) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const attempt = async (): Promise<{ href: string } | { sessions: Session[] }> => {
        // Read inside the write transaction so a stale subscription or another tab cannot
        // skip the dialog, finish a different session, or leave a failed switch half done.
        const result = await db.transaction('rw', db.tables, async () => {
          const active = await db.sessions.where('status').equals('active').toArray();
          const blocking = active
            .filter((s) =>
              s.guided
                ? s.guided.packId === launch.examPackId && s.guided.phase !== 'check'
                : !launch.guidedPackId || packSessionId(s) === launch.guidedPackId,
            )
            .sort((a, b) => Number(!!a.guided) - Number(!!b.guided));
          if (blocking.some((s) => !confirmedIds.includes(s.id))) return { sessions: blocking };
          for (const session of blocking) await finishForSwitch(session);
          return { href: await launch.start() };
        });
        return result;
      };
      const result = await run(
        launch.onError
          ? async () => {
              try {
                return await attempt();
              } catch (error) {
                launch.onError?.(error);
              }
            }
          : attempt,
      );
      if (result && 'sessions' in result) {
        setFinishing(false);
        setConflict({ sessions: result.sessions, launch });
      } else if (result) {
        close();
        navigate(result.href, { replace: launch.target === 'begin-exam' });
      } else {
        close();
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function switchActivity(
    target: SwitchTarget,
    start: () => Promise<string>,
    examPackId?: string,
    onError?: (error: unknown) => void,
  ) {
    void perform({ target, start, examPackId, onError });
  }

  function launchPack(packId: string, next: PackNext, active?: Session) {
    if (active) {
      navigate(sessionHref(active));
      return;
    }
    const ordinary = startsOrdinaryPackSession(next);
    const target = next === 'exam' ? 'exam' : ordinary ? 'pack' : 'guided';
    void perform({
      target,
      start: () =>
        next === 'exam' ? Promise.resolve(examEntranceHref(packId)) : continuePack(packId, false),
      examPackId: next === 'exam' ? packId : undefined,
      // Guided learning can run beside ordinary practice elsewhere, but the pack
      // cannot open its next group while it still has its own ordinary session.
      guidedPackId: ordinary ? undefined : packId,
    });
  }

  const [session] = conflict?.sessions ?? [];
  // Only a guided group practice is named as such; another ordinary session is not (v0.15.3).
  const guided = conflict?.sessions.slice(1).find((item) => item.guided);
  const packId = session && packSessionId(session);
  const pack = packs.find(({ id }) => id === packId);
  const exam = !!session?.config.mode && session.config.mode !== 'practice';
  const activity = session ? sessionActivityName(session) : 'practice';
  const action = actions[conflict?.launch.target ?? 'practice'];
  const finishLabel = `${exam ? 'Submit exam' : 'Finish session'}${guided ? ' and finish group' : ''} and ${action}`;
  const conflictDialog = (
    <Dialog
      open={!!conflict}
      onOpenChange={close}
      busy={busy}
      title={`Ongoing ${activity}`}
      describedBy={descriptionId}
      className={finishing ? 'confirm-dialog confirm-step' : undefined}
    >
      {session && conflict && (
        <>
          <p id={descriptionId}>
            {finishing ? (
              exam ? (
                <>
                  Saved answers will be scored now. Unanswered questions receive no credit.
                  {session.officialExam && ' An incomplete Final exam cannot pass.'}
                </>
              ) : session.guided?.phase === 'practice' ? (
                'Submitted answers will be kept. You can return to the remaining questions from the pack.'
              ) : (
                'Submitted answers and progress will be kept.'
              )
            ) : exam ? (
              <>
                You have a {activity} in progress{pack ? ` for ${pack.name}` : ''}.
              </>
            ) : (
              <>You have an unfinished practice session{pack ? ` in ${pack.name}` : ''}.</>
            )}
            {guided && (
              <>
                {' '}
                There is also unfinished group practice in this pack. Finishing the group keeps its
                answers and remaining questions.
              </>
            )}
          </p>
          <div className="dialog-actions">
            {finishing ? (
              <>
                <Button variant="secondary" disabled={busy} onClick={() => setFinishing(false)}>
                  Cancel
                </Button>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void perform(
                      conflict.launch,
                      conflict.sessions.map(({ id }) => id),
                    )
                  }
                >
                  {finishLabel}
                </Button>
              </>
            ) : (
              <>
                <Button onClick={() => setFinishing(true)}>{finishLabel}</Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    close();
                    navigate(sessionHref(session));
                  }}
                >
                  Resume {activity}
                </Button>
                <Button variant="ghost" onClick={close}>
                  Cancel
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </Dialog>
  );

  return { busy, launchPack, switchActivity, conflictDialog };
}
