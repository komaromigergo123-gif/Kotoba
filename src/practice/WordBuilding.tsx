import { useLayoutEffect, useRef } from 'react';
import { Button } from '../components/ui';

const tileLabel = (tile: string) => (tile.trim() ? tile : 'Space');
const tileText = (tile: string) => (tile.trim() ? tile : '␣');

export function WordBuilding({
  tiles,
  selected,
  disabled,
  onSelect,
  onRemove,
  onClear,
  onCheck,
}: {
  tiles: string[];
  selected: number[];
  disabled: boolean;
  onSelect: (index: number) => void;
  onRemove: (index: number) => void;
  onClear: () => void;
  onCheck: () => void;
}) {
  const answer = useRef<HTMLDivElement>(null);
  const previousCount = useRef(0);
  useLayoutEffect(() => {
    if (answer.current && selected.length > previousCount.current)
      answer.current.scrollLeft = answer.current.scrollWidth;
    previousCount.current = selected.length;
  }, [selected.length]);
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
              {tileText(tiles[index])}
            </Button>
          ))}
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
              {tileText(tile)}
            </Button>
          );
        })}
      </div>
      <div className="word-building-actions">
        <Button type="button" disabled={disabled || !selected.length} onClick={onCheck}>
          Check answer
        </Button>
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
