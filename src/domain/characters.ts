const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });
export const characters = (text: string) =>
  Array.from(segmenter.segment(text), ({ segment }) => segment);

export function canBuild(tiles: string[], answer: string) {
  const remaining = new Map<string, number>();
  for (const tile of tiles) remaining.set(tile, (remaining.get(tile) ?? 0) + 1);
  const parts = characters(answer);
  return (
    parts.length > 0 &&
    parts.every((part) => {
      const count = remaining.get(part) ?? 0;
      if (!count) return false;
      remaining.set(part, count - 1);
      return true;
    })
  );
}
