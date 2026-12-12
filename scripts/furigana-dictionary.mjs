// Generates the furigana dictionary files (v0.14.9, D22) under public/furigana/<id>/ from the
// pinned Lindera IPADIC release archive, or checks the committed files with --check.
//
//   node scripts/furigana-dictionary.mjs           download, verify, extract and compress
//   node scripts/furigana-dictionary.mjs --check   verify the committed files (no network)
//
// The archive is verified by SHA-256 before use. Each file is compressed with Node's gzip at
// level 9, which writes no name or time, so the output is byte-for-byte reproducible.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import JSZip from 'jszip';

const version = '7.1.0';
const id = `ipadic-${version}`;
const source = `https://github.com/lindera/lindera/releases/download/v${version}/lindera-ipadic-${version}.zip`;
const archiveSha256 = '14cabff5f9c900a58472b3a174e7e8d25d8afb37a85a8c60de25a155544b29fa';
const files = [
  'metadata.json',
  'dict.trie',
  'dict.valsidx',
  'dict.vals',
  'dict.wordsidx',
  'dict.words',
  'matrix.mtx',
  'char_def.bin',
  'unk.bin',
];
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const out = path.join(root, 'public', 'furigana', id);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

if (process.argv.includes('--check')) {
  const manifest = JSON.parse(await readFile(path.join(out, 'manifest.json'), 'utf8'));
  let failed = false;
  for (const name of files) {
    const gz = await readFile(path.join(out, `${name}.gz`));
    const raw = gunzipSync(gz);
    const entry = manifest.files[name];
    if (
      sha256(gz) !== entry.gzipSha256 ||
      sha256(raw) !== entry.sha256 ||
      raw.length !== entry.size
    ) {
      console.error(`${name}: does not match manifest.json`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
  console.log(`${id}: ${files.length} files match manifest.json`);
} else {
  const response = await fetch(source);
  if (!response.ok) throw new Error(`${source}: HTTP ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (sha256(archive) !== archiveSha256) throw new Error('The archive does not match its SHA-256.');
  const zip = await JSZip.loadAsync(archive);
  await mkdir(out, { recursive: true });
  const manifest = { id, source, archiveSha256, files: {} };
  for (const name of files) {
    const raw = await zip.file(`lindera-ipadic/${name}`).async('nodebuffer');
    const gz = gzipSync(raw, { level: 9 });
    await writeFile(path.join(out, `${name}.gz`), gz);
    manifest.files[name] = {
      size: raw.length,
      sha256: sha256(raw),
      gzipSize: gz.length,
      gzipSha256: sha256(gz),
    };
  }
  await writeFile(
    path.join(out, 'NOTICE.txt'),
    await zip.file('lindera-ipadic/NOTICE.txt').async('nodebuffer'),
  );
  await writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  // The analyzer's own licence travels with the files it reads (MIT).
  await writeFile(
    path.join(root, 'public', 'furigana', 'lindera-wasm-LICENSE.txt'),
    await readFile(path.join(root, 'node_modules', 'lindera-wasm', 'LICENSE')),
  );
  const total = Object.values(manifest.files).reduce((sum, f) => sum + f.gzipSize, 0);
  console.log(`${id}: ${files.length} files, ${(total / 1e6).toFixed(1)} MB compressed`);
}
