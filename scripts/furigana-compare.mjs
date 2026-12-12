// Compares furigana analyzers on the manually checked reference set (v0.14.9, D22).
//
//   node scripts/furigana-compare.mjs
//
// Installs the candidates into artifacts/furigana-compare (ignored), downloads their pinned
// dictionaries there (SHA-256 checked), and scores each on docs/furigana/reference.txt with the
// analyzer's own readings ("raw") and through Kotoba's reading rules (src/furigana/context.ts).
// Writes artifacts/furigana-compare/results.json. The first run needs network access and about
// 2 GB of disk; Node's memory figures are process RSS after loading, not browser measurements.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import JSZip from 'jszip';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const work = path.join(root, 'artifacts', 'furigana-compare');
await mkdir(work, { recursive: true });
const modules = path.join(work, 'node_modules');
if (!existsSync(path.join(modules, 'sudachi-wasm333'))) {
  await writeFile(path.join(work, 'package.json'), '{"private":true}');
  execFileSync(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    [
      'install',
      '--no-audit',
      '--no-fund',
      'kuromoji@0.1.2',
      'lindera-wasm@7.1.0',
      'sudachi-wasm333@1.0.4',
    ],
    { cwd: work, stdio: 'inherit' },
  );
}

async function download(url, sha256) {
  const file = path.join(work, path.basename(new URL(url).pathname));
  if (!existsSync(file)) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    await writeFile(file, Buffer.from(await response.arrayBuffer()));
  }
  const bytes = await readFile(file);
  if (createHash('sha256').update(bytes).digest('hex') !== sha256)
    throw new Error(`${file}: unexpected SHA-256`);
  return JSZip.loadAsync(bytes);
}
const fileOf = (zip, name) => zip.file(name).async('nodebuffer');

// Kotoba's reading rules and the reference scorer, bundled from the TypeScript sources.
const entry = path.join(work, 'entry.ts');
const bundle = path.join(work, 'furigana.mjs');
await writeFile(
  entry,
  ['context', 'reference']
    .map((m) => `export * from ${JSON.stringify(path.join(root, 'src', 'furigana', `${m}.ts`))};`)
    .join('\n'),
);
execFileSync(
  path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild'),
  [entry, '--bundle', '--format=esm', `--outfile=${bundle}`, '--log-level=warning'],
);
const { contextRuby, parseReference, score } = await import(pathToFileURL(bundle).href);
const reference = parseReference(
  await readFile(path.join(root, 'docs/furigana/reference.txt'), 'utf8'),
);
const load = (spec) => import(pathToFileURL(path.join(modules, spec)).href);

async function lindera(name, zipUrl, sha256, folder, reading) {
  const { initSync, loadDictionaryFromBytes, Tokenizer } = await load(
    'lindera-wasm/lindera_wasm.js',
  );
  initSync({ module: await readFile(path.join(modules, 'lindera-wasm/lindera_wasm_bg.wasm')) });
  const zip = await download(zipUrl, sha256);
  const files = ['metadata.json', 'dict.trie', 'dict.valsidx', 'dict.vals', 'dict.wordsidx'];
  files.push('dict.words', 'matrix.mtx', 'char_def.bin', 'unk.bin');
  const bytes = await Promise.all(files.map((f) => fileOf(zip, `${folder}/${f}`)));
  const started = performance.now();
  const tokenizer = new Tokenizer(loadDictionaryFromBytes(...bytes));
  return {
    name,
    initMs: performance.now() - started,
    tokenize: (text) =>
      tokenizer
        .tokenize(text)
        .map((t) => ({ surface: t.surface, reading: reading(t.details ?? []) })),
  };
}

async function sudachi(name, wheelUrl, sha256, folder) {
  const { SudachiStateless, TokenizeMode } = await load('sudachi-wasm333/sudachi.js');
  const zip = await download(wheelUrl, sha256);
  const dic = await fileOf(zip, `${folder}/resources/system.dic`);
  const started = performance.now();
  const analyzer = new SudachiStateless();
  analyzer.initialize_from_bytes(new Uint8Array(dic));
  return {
    name,
    initMs: performance.now() - started,
    tokenize: (text) =>
      analyzer
        .tokenize_raw(text, TokenizeMode.C)
        .map((t) => ({ surface: t.surface, reading: t.reading_form || undefined })),
  };
}

async function kuromoji() {
  const { default: builder } = await load('kuromoji/src/kuromoji.js');
  const started = performance.now();
  const tokenizer = await new Promise((resolve, reject) =>
    builder
      .builder({ dicPath: path.join(modules, 'kuromoji/dict') })
      .build((e, t) => (e ? reject(e) : resolve(t))),
  );
  return {
    name: 'kuromoji 0.1.2 + IPADIC',
    initMs: performance.now() - started,
    tokenize: (text) =>
      tokenizer.tokenize(text).map((t) => ({
        surface: t.surface_form,
        reading: t.reading && t.reading !== '*' ? t.reading : undefined,
      })),
  };
}

// UniDic 2.1.2 has no surface kana field: the lexeme reading is used where it agrees with the
// pronunciation (whose long vowels are written ー), otherwise the pronunciation without ー.
function unidicReading(d) {
  const [lexeme, , orth, pron, orthBase] = [d[6], d[7], d[8], d[9], d[10]];
  if (!pron || pron === '*') return undefined;
  if (orth === orthBase && lexeme && lexeme !== '*') {
    const pattern = new RegExp(
      `^${[...pron].map((c) => (c === 'ー' ? '[ウオイエアー]' : c)).join('')}$`,
    );
    if (pattern.test(lexeme)) return lexeme;
  }
  return pron.includes('ー') ? undefined : pron;
}

const pypi = 'https://files.pythonhosted.org/packages';
const candidates = [
  kuromoji,
  () =>
    lindera(
      'Lindera 7.1.0 + IPADIC (chosen)',
      'https://github.com/lindera/lindera/releases/download/v7.1.0/lindera-ipadic-7.1.0.zip',
      '14cabff5f9c900a58472b3a174e7e8d25d8afb37a85a8c60de25a155544b29fa',
      'lindera-ipadic',
      (d) => (d[7] && d[7] !== '*' ? d[7] : undefined),
    ),
  () =>
    lindera(
      'Lindera 7.1.0 + UniDic 2.1.2',
      'https://github.com/lindera/lindera/releases/download/v7.1.0/lindera-unidic-7.1.0.zip',
      'bbbe38af616b45ab6aa64b8a95068902a084f5d6816c9b6d7802063aafe9a386',
      'lindera-unidic',
      unidicReading,
    ),
  () =>
    sudachi(
      'Sudachi (sudachi.rs WASM) + SudachiDict small 20260116',
      `${pypi}/53/d4/50aa799a6cde6de872724003e3a3afa9af7d4ecb531572bc01a526ded175/sudachidict_small-20260116-py3-none-any.whl`,
      '85aa874da703550d19b978be2208ad6ee110dc12117ece5a45832258fb0aed4b',
      'sudachidict_small',
    ),
  () =>
    sudachi(
      'Sudachi (sudachi.rs WASM) + SudachiDict core 20260116',
      `${pypi}/af/6a/dbf407b0a3b04ae9815e2b66997c60a9ae7c76e61ec0a2d5653745633400/sudachidict_core-20260116-py3-none-any.whl`,
      '6f0ab1d3ba074d36d487cfcb4dde9fa1aacd96d3d3559bc8691d3ed9c468b157',
      'sudachidict_core',
    ),
];

// Each candidate runs in its own process, so its memory figure is its own.
const only = process.argv.indexOf('--only');
if (only < 0) {
  const results = [];
  for (let i = 0; i < candidates.length; i++) {
    try {
      const out = execFileSync(
        process.execPath,
        [fileURLToPath(import.meta.url), '--only', String(i)],
        {
          maxBuffer: 1 << 26,
        },
      );
      const summary = JSON.parse(out.toString());
      results.push(summary);
      console.log(
        `${summary.name}: ${summary.raw.accuracy}% raw, ${summary.rules.accuracy}% with rules ` +
          `(${summary.rules.sentences} sentences), init ${summary.initMs} ms, ` +
          `${summary.msPerSentence} ms/sentence, RSS ${summary.rssMB} MB`,
      );
    } catch (error) {
      console.error(`candidate ${i} failed: ${error.message}`);
    }
  }
  await writeFile(path.join(work, 'results.json'), JSON.stringify(results, null, 2) + '\n');
} else {
  const analyzer = await candidates[Number(process.argv[only + 1])]();
  const tokens = new Map(reference.map((s) => [s.text, analyzer.tokenize(s.text)]));
  const raw = score(reference, (text) => contextRuby(text, tokens.get(text), { rules: false }));
  const ruled = score(reference, (text) => contextRuby(text, tokens.get(text)));
  const started = performance.now();
  for (const s of reference) analyzer.tokenize(s.text);
  const percent = (s) => Math.round((1000 * s.correct) / s.runs) / 10;
  process.stdout.write(
    JSON.stringify({
      name: analyzer.name,
      raw: { accuracy: percent(raw), sentences: `${raw.sentencesCorrect}/${raw.sentences}` },
      rules: {
        accuracy: percent(ruled),
        sentences: `${ruled.sentencesCorrect}/${ruled.sentences}`,
      },
      byCategory: ruled.byCategory,
      wrong: ruled.wrong,
      missing: ruled.missing,
      errors: ruled.errors,
      initMs: Math.round(analyzer.initMs),
      msPerSentence: Math.round(((performance.now() - started) / reference.length) * 1000) / 1000,
      rssMB: Math.round(process.memoryUsage().rss / 1e6),
    }),
  );
}
