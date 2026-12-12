// Measures the furigana analyzer (v0.14.9, D22) in Chromium against the production build.
//
//   npm run build && node scripts/measure-furigana.mjs [label] [--cpu <share>]
//
// Serves dist/ with scripts/serve.mjs, starts the built analyzer worker on the app's origin and
// records: the first (cold) load including the download, a later (warm) load from the device
// copy, the first and later sentence latencies, main-thread long tasks and the longest frame gap
// while the analyzer loads, the analyzer's WebAssembly memory and the browser's renderer memory
// (Linux /proc: resident set before and after, and the processes' peak). `--cpu 0.25` runs the
// browser in a cgroup v1 CPU quota of a quarter of one core (Linux, root), which also slows the
// worker; Chromium's own CPU throttling applies only to the page. Writes
// artifacts/furigana-benchmark-<label>.json. A quota on a server CPU is not a phone: treat the
// figures as an approximation.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const label = process.argv[2] ?? 'local';
const cpuArg = process.argv.indexOf('--cpu');
const cpu = cpuArg > 0 ? Number(process.argv[cpuArg + 1]) : 1;
const worker = readdirSync(path.join(root, 'dist/assets')).find((f) =>
  /^analyzer\.worker-.*\.js$/.test(f),
);
if (!worker) throw new Error('Build first: no analyzer worker in dist/assets.');
const sentence =
  '昨日は朝から雨が降っていたので、友達と駅の近くの店で日本料理を食べてから、大人も子供も一緒に今日の予定について長い間話しました。';
const reference = readFileSync(path.join(root, 'docs/furigana/reference.txt'), 'utf8')
  .split('\n')
  .filter((l) => l && !/^[#@]/.test(l))
  .map((l) => l.replace(/\[[^\]]+\]/g, ''));

const server = spawn(process.execPath, [path.join(root, 'scripts/serve.mjs')], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
if (cpu < 1) {
  // The browser started below inherits this process's quota; the server above does not.
  const group = '/sys/fs/cgroup/cpu/kotoba-furigana-benchmark';
  await mkdir(group, { recursive: true });
  await writeFile(`${group}/cpu.cfs_period_us`, '100000');
  await writeFile(`${group}/cpu.cfs_quota_us`, String(Math.round(cpu * 100000)));
  await writeFile(`${group}/cgroup.procs`, String(process.pid));
}
const browser = await chromium.launch({
  executablePath: process.env.KOTOBA_TEST_CHROMIUM || undefined,
});

/** Resident and peak memory of the browser's renderer processes (Linux). */
function memory() {
  if (!existsSync('/proc/self/status')) return undefined;
  let rss = 0;
  let peak = 0;
  for (const pid of readdirSync('/proc').filter((p) => /^\d+$/.test(p))) {
    try {
      if (!readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('--type=renderer')) continue;
      const status = readFileSync(`/proc/${pid}/status`, 'utf8');
      const kb = (key) => Number(status.match(new RegExp(`${key}:\\s+(\\d+)`))?.[1] ?? 0);
      rss += kb('VmRSS');
      peak = Math.max(peak, kb('VmHWM'));
    } catch {
      // The process ended.
    }
  }
  return { rssMB: Math.round(rss / 1024), peakMB: Math.round(peak / 1024) };
}

async function run(context) {
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:4173/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor({ timeout: 120_000 });
  const before = memory();
  const result = await page.evaluate(
    async ({ url, sentence, reference }) => {
      const longTasks = [];
      const observer = new PerformanceObserver((list) =>
        list.getEntries().forEach((e) => longTasks.push(Math.round(e.duration))),
      );
      observer.observe({ type: 'longtask', buffered: false });
      let frames = true;
      let maxGap = 0;
      let last = performance.now();
      const tick = (now) => {
        maxGap = Math.max(maxGap, now - last);
        last = now;
        if (frames) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      const w = new Worker(url, { type: 'module' });
      let ready;
      const ask = (id, texts) =>
        new Promise((resolve, reject) => {
          const listener = ({ data }) => {
            if (data.ready) ready = data.ready;
            else if (data.id === id) {
              w.removeEventListener('message', listener);
              if (data.error) reject(new Error(data.error));
              else resolve(data.tokens);
            }
          };
          w.addEventListener('message', listener);
          w.postMessage({ id, texts });
        });
      const started = performance.now();
      await ask(1, [sentence]);
      const first = performance.now() - started;
      frames = false;
      const one = performance.now();
      await ask(2, ['勇者は魔王を倒すために旅に出た。']);
      const next = performance.now() - one;
      const batch = performance.now();
      await ask(3, reference);
      const perSentence = (performance.now() - batch) / reference.length;
      observer.disconnect();
      w.terminate();
      return {
        firstSentenceMs: Math.round(first),
        loadMs: ready?.loadMs,
        filesDownloaded: ready?.downloaded,
        wasmMemoryMB: Math.round((ready?.memoryBytes ?? 0) / 1048576),
        nextSentenceMs: Math.round(next * 10) / 10,
        batchMsPerSentence: Math.round(perSentence * 1000) / 1000,
        mainThreadLongTasks: longTasks,
        longestFrameGapMs: Math.round(maxGap),
      };
    },
    { url: `/assets/${worker}`, sentence, reference },
  );
  const after = memory();
  await page.close();
  return { ...result, renderer: { before, after } };
}

const results = { label, cpu, chromium: browser.version(), worker };
const context = await browser.newContext(); // an empty device cache: the cold load downloads
results.cold = await run(context);
results.warm = await run(context);
await context.close();
const { cold, warm } = results;
console.log(
  `cpu ${cpu}: cold ${cold.loadMs} ms (${cold.filesDownloaded} files), warm ${warm.loadMs} ms ` +
    `(${warm.filesDownloaded} files), first sentence ${warm.firstSentenceMs} ms, next ` +
    `${warm.nextSentenceMs} ms, ${warm.batchMsPerSentence} ms/sentence, wasm ${warm.wasmMemoryMB} MB, ` +
    `renderers ${cold.renderer.before?.rssMB}→${cold.renderer.after?.rssMB} MB (peak ` +
    `${cold.renderer.after?.peakMB}), long tasks ${JSON.stringify(cold.mainThreadLongTasks)}, ` +
    `frame gap ${cold.longestFrameGapMs} ms`,
);
await browser.close();
server.kill();
await mkdir(path.join(root, 'artifacts'), { recursive: true });
await writeFile(
  path.join(root, 'artifacts', `furigana-benchmark-${label}.json`),
  JSON.stringify(results, null, 2) + '\n',
);
