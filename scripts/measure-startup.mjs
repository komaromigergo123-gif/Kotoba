// Synthetic fresh-profile benchmark; never opens the user's browser profile.
import { chromium } from '@playwright/test';
import { loadEnv } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
const label = process.argv[2] || 'after';
const config = loadEnv('production', process.cwd(), 'VITE_');
const cloudUrl = config.VITE_SUPABASE_URL;
if (!cloudUrl) throw new Error('Requires the existing public Supabase build configuration.');
const owner = '11111111-1111-4111-8111-111111111111';
const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});
const page = await context.newPage();
let snapshot;
let downloads = 0;
await context.addInitScript(
  ({ owner, key }) => {
    const encode = (value) =>
      btoa(JSON.stringify(value)).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_');
    localStorage.setItem(
      key,
      JSON.stringify({
        access_token: `${encode({ alg: 'HS256' })}.${encode({ sub: owner, exp: 4102444800, role: 'authenticated' })}.synthetic`,
        refresh_token: 'synthetic',
        token_type: 'bearer',
        expires_at: 4102444800,
        user: {
          id: owner,
          email: 'synthetic@example.test',
          aud: 'authenticated',
          app_metadata: {},
          user_metadata: {},
        },
      }),
    );
  },
  { owner, key: `sb-${new URL(cloudUrl).hostname.split('.')[0]}-auth-token` },
);
await context.route(`${cloudUrl}/**`, async (route) => {
  const url = new URL(route.request().url());
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Content-Type': 'application/json',
  };
  if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
  if (url.pathname.includes('learning_snapshots')) {
    const head = url.searchParams.get('select') === 'revision';
    if (!head) downloads++;
    await new Promise((resolve) => setTimeout(resolve, head ? 300 : 1200));
    return route.fulfill({
      headers,
      body: JSON.stringify(snapshot ? [head ? { revision: 1 } : { revision: 1, snapshot }] : []),
    });
  }
  return route.fulfill({
    headers,
    body: JSON.stringify({ id: owner, email: 'synthetic@example.test' }),
  });
});
try {
  await page.goto('http://127.0.0.1:4173/');
  await page.getByRole('button', { name: 'Add starter collection', exact: true }).click();
  await page.getByRole('button', { name: 'Quick practice', exact: true }).click();
  await page.locator('.question-area').waitFor();
  snapshot = await page.evaluate(
    async ({ owner }) => {
      const request = indexedDB.open('kotoba');
      const database = await new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const names = [
        'words',
        'packs',
        'examples',
        'sessions',
        'attempts',
        'settings',
        'metadata',
        'packLearning',
        'undoCheckpoints',
        'corrections',
      ];
      const tx = database.transaction([...names, 'deviceState'], 'readwrite');
      const read = (name) =>
        new Promise((resolve) => {
          const r = tx.objectStore(name).getAll();
          r.onsuccess = () => resolve(r.result);
        });
      const rows = await Promise.all(names.map(read));
      const b = Object.fromEntries(names.map((name, i) => [name, rows[i]]));
      b.words = Array.from({ length: 5000 }, (_, i) => ({
        ...b.words[i % b.words.length],
        id: i < b.words.length ? b.words[i].id : `synthetic-${i}`,
        packIds: [],
      }));
      const session = b.sessions[0],
        question = session.questions[0],
        word = question.targets[0];
      session.status = 'abandoned';
      b.attempts = Array.from({ length: 50000 }, (_, i) => ({
        id: `synthetic-${i}`,
        sessionId: session.id,
        vocabularyId: word.id,
        questionId: question.id,
        exercise: 'ja-en-type',
        variant: 'ja-en-type',
        skill: 'recall',
        prompt: word.japanese,
        expected: word.meanings,
        answer: 'synthetic',
        result: 'incorrect',
        hint: false,
        reveal: false,
        durationMs: 1,
        timestamp: new Date(1700000000000 + i).toISOString(),
      }));
      for (const name of ['words', 'sessions', 'attempts'])
        for (const row of b[name]) tx.objectStore(name).put(row);
      const portable = structuredClone(b);
      portable.settings.forEach((s) => {
        delete s.automaticBackups;
        if (s.pronunciation) s.pronunciation.voiceURI = '';
      });
      const id = (r) => String(r.id ?? r.key ?? r.packId ?? r.scope);
      for (const name of names)
        portable[name].sort((a, b) => (id(a) < id(b) ? -1 : id(a) > id(b) ? 1 : 0));
      Object.assign(portable, { format: 'kotoba', version: 5, exportedAt: '' });
      const canonical = (v) =>
        Array.isArray(v)
          ? `[${v.map(canonical).join(',')}]`
          : v && typeof v === 'object'
            ? `{${Object.entries(v)
                .filter(([, v]) => v !== undefined)
                .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
                .join(',')}}`
            : JSON.stringify(v);
      tx.objectStore('deviceState').put({
        key: 'sync-state',
        value: { owner, revision: 1, base: canonical(portable) },
      });
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      database.close();
      return portable;
    },
    { owner },
  );
  await page.goto('http://127.0.0.1:4173/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.getByText('Sync: synced', { exact: true }).first().waitFor({ timeout: 120000 });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const runs = [];
  for (let i = 0; i < 3; i++) {
    downloads = 0;
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.start');
    await page.reload();
    await page.getByRole('heading', { name: 'Home', exact: true }).waitFor({ timeout: 120000 });
    const usableMs = await page.evaluate(() => performance.now());
    await page.getByText('Sync: synced', { exact: true }).first().waitFor({ timeout: 120000 });
    const timings = await page.evaluate(() => ({
      syncedMs: performance.now(),
      stages: performance
        .getEntriesByType('measure')
        .map((m) => ({ name: m.name, ms: m.duration })),
      assets: performance
        .getEntriesByType('resource')
        .filter((r) => /\.(js|css)/.test(r.name))
        .map((r) => ({
          file: r.name.split('/').at(-1),
          ms: r.duration,
          bytes: r.transferSize,
          workerStart: r.workerStart,
        })),
    }));
    const { profile } = await cdp.send('Profiler.stop');
    runs.push({ usableMs, downloads, ...timings });
    await mkdir('artifacts', { recursive: true });
    await writeFile(`artifacts/startup-${label}-${i}.cpuprofile`, JSON.stringify(profile));
  }
  const result = {
    label,
    conditions:
      'Installed Chrome; fresh synthetic profile; 390x844; 4x CPU throttle; warm service worker; 5000 words/50000 synthetic repeated attempts; mocked unchanged revision, 300ms head/1200ms snapshot latency; 3 reloads',
    runs,
  };
  await writeFile(`artifacts/startup-${label}.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
}
