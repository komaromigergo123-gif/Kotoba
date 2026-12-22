import { useId, useState } from 'react';
import type { Example, Word } from '../domain/models';
import { acceptedAnswersOf } from '../domain/meanings';
import {
  additionLabels,
  additionsTo,
  defaultAdditions,
  mergeAdditions,
  type Addition,
} from '../capture/compare';
import { Button } from './ui';

export interface DuplicateChoice {
  existing: Word;
  /** The existing entry with the chosen additions. */
  merged: Word;
  /** The new sentences to keep, by ID. */
  sentences: string[];
}

/**
 * What the existing entry has beside what was typed (v0.17.0, issue #22 52A): every addition with
 * its own checkbox, so it is clear what survives before anything is saved.
 */
export function DuplicateComparison({
  existing,
  typed,
  sentences,
  busy,
  onUse,
  onEditExisting,
}: {
  existing: Word;
  typed: Word;
  sentences: Example[];
  busy: boolean;
  onUse: (choice: DuplicateChoice) => void;
  onEditExisting?: () => void;
}) {
  const id = useId();
  const additions = additionsTo(existing, typed, sentences);
  const [selected, setSelected] = useState(() => defaultAdditions(additions));
  const kept = additions.filter(({ key }) => selected.includes(key));
  const toggle = ({ key }: Addition) =>
    setSelected(selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key]);
  const saved: [string, string, boolean?][] = [
    ['Meanings', existing.meanings.join(' / ')],
    ['Accepted answers', acceptedAnswersOf(existing).join(' / ')],
    ['Japanese variants', existing.acceptedJapanese.join(' / '), true],
    ['Alternate readings', existing.readings.join(' / '), true],
    ['Tags', existing.tags.join(', ')],
    ['Note', existing.notes.trim()],
    ['Source', existing.source.trim()],
  ];
  const use = existing.archived ? 'Restore existing entry' : 'Use existing entry';
  return (
    <section className="candidate" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>
        <span lang="ja">
          {existing.japanese} · {existing.reading}
        </span>
        {existing.archived && <span className="muted"> · Archived</span>}
      </h3>
      <dl className="candidate-saved">
        {saved
          .filter(([, text]) => text)
          .map(([label, text, ja]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd lang={ja ? 'ja' : undefined}>{text}</dd>
            </div>
          ))}
      </dl>
      {additions.length ? (
        <fieldset className="candidate-additions">
          <legend>Add from what you typed</legend>
          {additions.map((addition) => (
            <label key={addition.key} className="check-line">
              <input
                type="checkbox"
                checked={selected.includes(addition.key)}
                onChange={() => toggle(addition)}
              />
              <span>
                <span className="muted">
                  {additionLabels[addition.field]}
                  {addition.replaces ? ' (replaces the saved one)' : ''}:
                </span>{' '}
                <span
                  lang={
                    ['variant', 'reading', 'sentence'].includes(addition.field) ? 'ja' : undefined
                  }
                >
                  {addition.text}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="muted field-hint">It already has everything you typed.</p>
      )}
      <div className="inline">
        <Button
          type="button"
          disabled={busy}
          onClick={() =>
            onUse({
              existing,
              merged: mergeAdditions(existing, typed, additions, selected),
              sentences: kept
                .filter(({ field }) => field === 'sentence')
                .map(({ key }) => key.slice('sentence:'.length)),
            })
          }
        >
          {kept.length
            ? `${use} with ${kept.length} ${kept.length === 1 ? 'addition' : 'additions'}`
            : use}
        </Button>
        {onEditExisting && (
          <Button type="button" variant="ghost" onClick={onEditExisting}>
            Edit existing entry
          </Button>
        )}
      </div>
    </section>
  );
}
