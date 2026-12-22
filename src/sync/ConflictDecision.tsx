import { useCallback, useEffect, useState } from 'react';
import { Button } from '../components/ui';
import { db } from '../db/database';
import { GENERATION_KEY, generationOf } from '../study/generation';
import { readSyncState, reviewConflict, type ConflictReview } from './engine';
import type { Side } from './merge';
import { conflictSnapshot } from './recovery';
import { syncNow } from './service';

/**
 * The decision an open conflict needs (v0.17.0). When both versions can be combined, only the
 * things both devices changed are listed, each with both values and nothing preselected; whole
 * versions stay available below. Versions that cannot be combined offer only the whole choice.
 */
export function ConflictDecision({
  owner,
  onWhole,
  onDownload,
}: {
  owner: string;
  onWhole: (side: Side) => void;
  onDownload: () => void;
}) {
  const [review, setReview] = useState<ConflictReview>();
  const [separateLedgers, setSeparateLedgers] = useState(false);
  const [choices, setChoices] = useState<Record<string, Side>>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const read = useCallback(async () => {
    const stored = (await readSyncState())?.conflict;
    const remote = stored && (await conflictSnapshot(stored));
    const generation = (await db.metadata.get(GENERATION_KEY))?.value ?? null;
    // A37: with separate study-time ledgers a choice keeps one of them whole.
    setSeparateLedgers(!!remote && generationOf(remote) !== generation);
    setReview(await reviewConflict(owner));
  }, [owner]);
  useEffect(() => {
    let current = true;
    read().catch(() => {
      if (current) setProblem('The two versions could not be compared. Choose one of them.');
    });
    return () => {
      current = false;
    };
  }, [read]);
  const conflicts = review?.conflicts;
  const undecided = conflicts?.filter((c) => !choices[c.id]).length ?? 0;
  const all = (side: Side) =>
    setChoices(Object.fromEntries((conflicts ?? []).map((c) => [c.id, side])));
  async function combine() {
    if (!review) return;
    setBusy(true);
    setProblem('');
    try {
      await syncNow('combine', {
        owner,
        library: review.library,
        conflictRevision: review.revision,
        choices,
      });
      // Still open: something changed meanwhile, so the differences are read again.
      if ((await readSyncState())?.conflict) {
        setProblem('Something changed in the meantime. Review the differences again.');
        await read();
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack sync-decision">
      {conflicts ? (
        <>
          <p>
            {conflicts.length
              ? 'This device and another one changed the same things. Choose what to keep; everything else from both devices is combined.'
              : 'The changes from both devices can be combined without losing anything.'}
          </p>
          {conflicts.length > 1 && (
            <div className="settings-actions">
              <Button variant="ghost" disabled={busy} onClick={() => all('local')}>
                Select all from this device
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => all('remote')}>
                Select all from your account
              </Button>
            </div>
          )}
          {!!conflicts.length && (
            <ul className="sync-differences">
              {conflicts.map((conflict) => (
                <li key={conflict.id}>
                  <fieldset disabled={busy}>
                    <legend>
                      <strong lang="ja">{conflict.subject}</strong>
                      <small>{conflict.field}</small>
                    </legend>
                    {(['local', 'remote'] as const).map((side) => (
                      <label key={side} data-chosen={choices[conflict.id] === side || undefined}>
                        <input
                          type="radio"
                          name={conflict.id}
                          checked={choices[conflict.id] === side}
                          onChange={() => setChoices({ ...choices, [conflict.id]: side })}
                        />
                        <span>
                          <small>{side === 'local' ? 'This device' : 'Your account'}</small>
                          <span>{conflict[side]}</span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                </li>
              ))}
            </ul>
          )}
          <div className="settings-actions">
            <Button disabled={busy || !!undecided} onClick={() => void combine()}>
              Combine changes
            </Button>
          </div>
          {!!undecided && (
            <p className="muted" role="status">
              {undecided} {undecided === 1 ? 'choice' : 'choices'} left. Both versions stay saved on
              this device.
            </p>
          )}
          {problem && <p role="alert">{problem}</p>}
          <h3>Or continue with one whole version</h3>
        </>
      ) : review || problem ? (
        <p>
          {problem ||
            'This device and your account have different versions of your library that can’t be combined.'}{' '}
          Choose the one to continue with. Both stay saved on this device, and you can download them
          first.
        </p>
      ) : (
        <p role="status">Comparing the two versions…</p>
      )}
      {separateLedgers && (
        <p>
          Study time was reset or replaced separately on each side. The chosen version keeps only
          its own study time.
        </p>
      )}
      <ul className="sync-choices">
        <li>
          <strong>Keep this device’s version</strong>: your account and other devices receive this
          device’s library.
        </li>
        <li>
          <strong>Use account version</strong>: this device’s library is replaced by the one in your
          account.
        </li>
      </ul>
      <div className="settings-actions">
        <Button variant="secondary" disabled={busy} onClick={() => onWhole('local')}>
          Keep this device’s version
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => onWhole('remote')}>
          Use account version
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onDownload}>
          Download both versions
        </Button>
      </div>
    </div>
  );
}
