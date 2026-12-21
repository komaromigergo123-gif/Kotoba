/**
 * The blank picker's selection (v0.16.8, owner issue #20): the first tap sets the starting
 * character and every further tap selects from it to the tapped character, in either direction,
 * longer or shorter, so し → ば → ら → く gives し, しば, しばら, しばらく and し → く gives the
 * same range. Dragging selects from where it began. Start over clears the starting point. The
 * range is always contiguous and tied to character positions, so a repeated text keeps its
 * occurrence.
 */
export interface PickerState {
  /** The starting character (index into `characters`). */
  anchor?: number;
  /** First and last selected character, inclusive. */
  span?: [number, number];
}

export interface PickerCharacter {
  text: string;
  /** Offset of the character in the sentence (UTF-16 code units). */
  start: number;
}

/** The sentence's characters (surrogate pairs kept whole) with their offsets. */
export function pickerCharacters(japanese: string): PickerCharacter[] {
  const list: PickerCharacter[] = [];
  let offset = 0;
  for (const text of japanese) {
    list.push({ text, start: offset });
    offset += text.length;
  }
  return list;
}

export function pickerTap(state: PickerState, index: number): PickerState {
  if (state.anchor === undefined) return { anchor: index, span: [index, index] };
  return {
    anchor: state.anchor,
    span: [Math.min(state.anchor, index), Math.max(state.anchor, index)],
  };
}

/** A drag from `from` across to `to`. */
export function pickerDrag(from: number, to: number): PickerState {
  return { anchor: from, span: [Math.min(from, to), Math.max(from, to)] };
}

/** The sentence offsets `[start, end)` of a span of characters. */
export function pickerSpan(
  characters: PickerCharacter[],
  span: [number, number] | undefined,
): [number, number] | undefined {
  if (!span) return undefined;
  const first = characters[span[0]];
  const last = characters[span[1]];
  if (!first || !last) return undefined;
  return [first.start, last.start + last.text.length];
}

/** The characters covering sentence offsets `[start, end)` (an existing blank). */
export function spanOf(
  characters: PickerCharacter[],
  range: [number, number] | undefined,
): [number, number] | undefined {
  if (!range) return undefined;
  const inside = characters
    .map((char, i) => (char.start >= range[0] && char.start < range[1] ? i : -1))
    .filter((i) => i >= 0);
  return inside.length ? [inside[0], inside[inside.length - 1]] : undefined;
}

/** A range without surrounding whitespace; undefined when nothing but whitespace remains. */
export function trimRange(
  text: string,
  [from, to]: [number, number],
): [number, number] | undefined {
  let a = from;
  let b = to;
  while (a < b && /\s/u.test(text[a])) a++;
  while (b > a && /\s/u.test(text[b - 1])) b--;
  return a === b ? undefined : [a, b];
}
