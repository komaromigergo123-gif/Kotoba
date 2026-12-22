import { Button } from './ui';

/**
 * Unsaved changes kept from before a reload (v0.17.0, issue #22 35A): restored as they were, or,
 * when the saved word or sentence has changed since, offered for the learner to decide.
 */
export function DraftNotice({
  subject,
  outdated,
  onKeep,
  onDiscard,
}: {
  subject: 'word' | 'sentence';
  outdated: boolean;
  onKeep: () => void;
  onDiscard: () => void;
}) {
  return (
    <div className="draft-notice" role="status">
      <p>
        {outdated
          ? `You have unsaved changes from before, but this ${subject} was changed since. Restoring them replaces what is shown here; nothing is saved until you save.`
          : 'Your unsaved changes were restored.'}
      </p>
      <div className="inline">
        <Button type="button" variant="secondary" onClick={onKeep}>
          {outdated ? 'Restore my changes' : 'Keep'}
        </Button>
        <Button type="button" variant="ghost" onClick={onDiscard}>
          {outdated ? 'Discard them' : 'Discard'}
        </Button>
      </div>
    </div>
  );
}
