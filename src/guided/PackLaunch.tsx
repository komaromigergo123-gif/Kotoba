import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../app/context';
import { Button, Dialog } from '../components/ui';
import { db } from '../db/database';
import { finishSession } from '../practice/engine';
import { packSessionId, sessionHref, sessionResumeAction } from './activity';

export function usePackLaunch() {
  const { packs, sessions, run } = useApp();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<{ sessionId: string; start: () => Promise<string> }>();
  const interrupted = sessions.find((session) => session.status === 'active' && !session.guided);
  const paused = sessions.find(
    (session) => session.id === conflict?.sessionId && session.status === 'active',
  );
  const activity =
    paused?.config.mode === 'assessment'
      ? 'assessment'
      : paused?.config.mode === 'exam'
        ? 'exam'
        : 'practice';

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
      setConflict({ sessionId: interrupted.id, start });
      return;
    }
    void launch(start);
  }

  const conflictDialog = (
    <Dialog
      open={!!conflict && !!paused}
      onOpenChange={() => setConflict(undefined)}
      title={`Interrupted ${activity}`}
    >
      {paused && conflict && (
        <>
          <p>
            {paused.config.packIds
              .map((id) => packs.find((p) => p.id === id)?.name ?? 'Deleted pack')
              .join(', ') || 'Whole collection'}{' '}
            · {paused.index + 1} / {paused.questions.length} questions. Submitted answers and
            progress are saved.
          </p>
          <div className="dialog-actions">
            <Button onClick={() => navigate(sessionHref(paused))}>
              {activity === 'practice'
                ? 'Resume interrupted practice'
                : sessionResumeAction(paused)}
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                if (
                  !confirm(
                    `Finish the interrupted ${activity} and start this pack? Submitted answers remain in history.`,
                  )
                )
                  return;
                setConflict(undefined);
                void launch(() =>
                  db.transaction('rw', db.tables, async () => {
                    if ((await db.sessions.get(paused.id))?.status === 'active')
                      await finishSession(paused.id);
                    return conflict.start();
                  }),
                );
              }}
            >
              Finish interrupted {activity} &amp; start pack
            </Button>
            <Button variant="ghost" onClick={() => setConflict(undefined)}>
              Keep paused
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );

  return { busy, launch, launchPack, conflictDialog };
}
