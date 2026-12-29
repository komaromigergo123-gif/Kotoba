// Checks Kotoba packs before import (v0.17.6): missing or unclear example sentences and blanks.
// Reads the given files only. Nothing is changed, uploaded or sent.
// Usage: npm run check-pack -- my-pack.kotoba.json [more.kotoba.json …]
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';

const files = process.argv.slice(2);
if (!files.length) {
  console.error('Usage: npm run check-pack -- <pack.kotoba.json> […]');
  process.exit(2);
}
const server = await createServer({
  server: { middlewareMode: true, ws: false },
  appType: 'custom',
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true, include: [] },
});
let problems = 0;
try {
  const { packHints, packCoverage, hintText, importantHints } = await server.ssrLoadModule(
    '/src/transfer/packQuality.ts',
  );
  for (const file of files) {
    console.log(`\n${path.basename(file)}`);
    let vocabulary;
    try {
      ({ vocabulary } = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')));
      if (!Array.isArray(vocabulary)) throw new Error('no vocabulary list');
    } catch (error) {
      problems++;
      console.log(`  Not a readable pack: ${error.message}`);
      continue;
    }
    const c = packCoverage(vocabulary);
    console.log(
      `  ${c.entries} entries, ${c.meanings} meanings, ${c.examples} examples, ${c.completions} completion sentences, ${c.withoutExample} entries without an example`,
    );
    const hints = packHints(vocabulary);
    problems += hints.filter(({ kind }) => importantHints.has(kind)).length;
    for (const important of [true, false])
      for (const hint of hints.filter(({ kind }) => importantHints.has(kind) === important))
        console.log(
          `  ${important ? 'Fix ' : 'Idea'} ${hint.entry}. ${hint.word} ${hintText[hint.kind]}${hint.detail ? `: ${hint.detail}` : ''}`,
        );
  }
} finally {
  await server.close();
}
process.exitCode = problems ? 1 : 0;
