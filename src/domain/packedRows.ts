/**
 * Lossless text for rows that repeat most of their values (v0.17.7), such as one word's attempts:
 * each distinct field list and value is written once and rows refer to them by position. Text is
 * cloned out of IndexedDB far faster than thousands of objects, and is parsed only when needed.
 */
type Packed = { k: string[][]; v: unknown[]; r: number[][] };

export function packRows(rows: readonly object[]): string {
  const shapes = new Map<string, number>();
  const values = new Map<string, number>();
  const packed: Packed = { k: [], v: [], r: [] };
  for (const row of rows) {
    const fields = Object.entries(row).filter(([, value]) => value !== undefined);
    const names = fields.map(([name]) => name);
    const shapeKey = JSON.stringify(names);
    let shape = shapes.get(shapeKey);
    if (shape === undefined) {
      shapes.set(shapeKey, (shape = packed.k.length));
      packed.k.push(names);
    }
    const encoded = [shape];
    for (const [, value] of fields) {
      const text = JSON.stringify(value);
      let at = values.get(text);
      if (at === undefined) {
        values.set(text, (at = packed.v.length));
        packed.v.push(value);
      }
      encoded.push(at);
    }
    packed.r.push(encoded);
  }
  return JSON.stringify(packed);
}

/** The rows as they were packed. Equal nested values are shared, so rows must not be modified. */
export function unpackRows<T>(text: string): T[] {
  const { k, v, r } = JSON.parse(text) as Packed;
  return r.map(([shape, ...values]) => {
    const names = k[shape];
    if (names.length !== values.length) throw new Error('A packed row is damaged.');
    const row: Record<string, unknown> = {};
    names.forEach((name, i) => {
      if (values[i] >= v.length) throw new Error('A packed row is damaged.');
      row[name] = v[values[i]];
    });
    return row as T;
  });
}
