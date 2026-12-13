import { ShortcutKey } from './ShortcutKey';
import { useLayoutEffect, useRef } from 'react';
import { Button } from '../components/ui';
import { FooterSlot } from './ExerciseFooter';

const tileLabel = (tile: string) => (tile.trim() ? tile : 'Space');
const tileText = (tile: string) => (tile.trim() ? tile : '␣');

export function WordBuilding({
  tiles,
  selected,
  submitted,
  result,
  disabled,
  onSelect,
  onRemove,
  onClear,
  onCheck,
  submitLabel,
}: {
  tiles: string[];
  selected: number[];
  /** The checked answer, shown locked in place of the tiles after submission. */
  submitted?: string[];
  result?: string;
  disabled: boolean;
  onSelect: (index: number) => void;
  onRemove: (index: number) => void;
  onClear: () => void;
  /** Absent in a sectioned exam, whose navigation saves the answer instead (D14). */
  onCheck?: () => void;
  submitLabel?: string;
}) {
  const answer = useRef<HTMLDivElement>(null);
  const previousCount = useRef(0);
  useLayoutEffect(() => {
    if (answer.current && selected.length > previousCount.current)
      answer.current.scrollLeft = answer.current.scrollWidth;
    previousCount.current = selected.length;
  }, [selected.length]);
  if (submitted)
    return (
      <div className="word-building">
        <div
          className="word-building-answer"
          data-result={result}
          role="group"
          aria-label="Your answer"
        >
          <div className="word-building-answer-tiles">
            {submitted.map((tile, index) => (
              <span key={index} className="word-building-submitted" lang="ja">
                <span className="word-building-character">{tileText(tile)}</span>
              </span>
            ))}
          </div>
        </div>
      </div>
    );
  return (
    <div className="word-building">
      <div
        ref={answer}
        className="word-building-answer"
        role="group"
        aria-label="Constructed answer"
      >
        <div className="word-building-answer-tiles">
          {selected.map((index) => (
            <Button
              key={index}
              variant="secondary"
              lang="ja"
              aria-label={`Remove ${tileLabel(tiles[index])}`}
              disabled={disabled}
              onClick={() => onRemove(index)}
            >
              <span className="word-building-character">{tileText(tiles[index])}</span>
            </Button>
          ))}
          <ShortcutKey action="removeTile" active={!disabled && !!selected.length} />
        </div>
      </div>
      <div className="word-building-tiles" role="group" aria-label="Character tiles">
        {tiles.map((tile, index) => {
          const used = selected.includes(index);
          return (
            <Button
              key={index}
              variant="secondary"
              lang="ja"
              aria-label={tile.trim() ? undefined : 'Space'}
              aria-disabled={disabled || used}
              disabled={disabled}
              onClick={() => onSelect(index)}
            >
              <span className="word-building-character">{tileText(tile)}</span>
              <ShortcutKey action={`tile${index + 1}`} active={!disabled && !used && index < 10} />
            </Button>
          );
        })}
      </div>
      <div className="word-building-actions">
        {/* On phones Check answer sits in the action footer (v0.14.11). */}
        {onCheck && (
          <FooterSlot>
            <Button
              type="button"
              data-practice-primary
              disabled={disabled || !selected.length}
              onClick={onCheck}
            >
              {submitLabel} <ShortcutKey action="submit" active={!disabled && !!selected.length} />
            </Button>
          </FooterSlot>
        )}
        <Button
          type="button"
          variant="ghost"
          disabled={disabled || !selected.length}
          onClick={onClear}
        >
          Clear answer
        </Button>
      </div>
    </div>
  );
}
