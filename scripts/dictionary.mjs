// Build-time only. JMdict © Electronic Dictionary Research and Development Group.
// The resulting indexes are adaptations under CC BY-SA 4.0. See docs/licensing.md.
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { readRow } from '@johnmorrisdotca/jisho/words';
import { dictionaryKey, dictionaryVersion, shard } from '../src/dictionary/shard.ts';

const source = new URL('../node_modules/@johnmorrisdotca/jisho/dist/data/words/', import.meta.url);
const { MANIFEST } = await import(new URL('manifest.data.js', source));
if (MANIFEST.release !== dictionaryVersion) throw Error('Update the JMdict date and attribution.');
const files = (await readdir(source)).filter((f) => /^x?r\d+\.data\.js$/.test(f));
// In this distribution the supplemental pieces replace entire readings, including all
// their homophones. Keep the original senses without applying a content filter.
const supplements = new Set();
const buckets = new Map();
let count = 0;
for (const file of files.sort().reverse()) {
  const { PIECE } = await import(new URL(file, source));
  for (const line of PIECE.rows) {
    const { forms, reading, senses, common } = readRow(line);
    if (file.startsWith('x')) supplements.add(reading);
    else {
      count++;
      if (supplements.has(reading)) continue;
    }
    const meanings = senses.map((s) => s.glosses.join(', ')).filter(Boolean);
    const entry = { spelling: forms.join('・') || reading, reading, meanings };
    for (const key of new Set([reading, ...forms].map(dictionaryKey))) {
      const path = shard(key);
      if (!buckets.has(path)) buckets.set(path, Object.create(null));
      const matches = (buckets.get(path)[key] ??= []);
      if (common) matches.unshift(entry);
      else matches.push(entry);
    }
  }
}
if (count !== MANIFEST.rowCount || !supplements.size) throw Error('Incomplete JMdict data');
await mkdir(`public/jmdict/${dictionaryVersion}`, { recursive: true });
for (const [path, entries] of buckets) await writeFile('public/' + path, JSON.stringify(entries));
console.log(`Prepared JMdict ${dictionaryVersion} in ${buckets.size} on-demand files`);
