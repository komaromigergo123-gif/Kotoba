import { beforeEach, expect, it, vi } from 'vitest';
import { db, initialize } from '../db/database';
import { starterWords } from '../domain/starter';
import { attempt } from '../test-fixtures';
import { harmless, recentProblems, recordProblem } from './problems';
import { browserName, diagnosticReport, systemName } from './report';
import {
  clearSpeed,
  duringSync,
  MAX_STEPS,
  measuring,
  resumeSpeed,
  speedReport,
  startSpeed,
  stepFailed,
  stepSaved,
  stepShown,
  stepStarted,
  stopSpeed,
} from './speed';

const SECRET = 'geheim-秘密-canary';
beforeEach(async () => {
  await db.delete();
  await db.open();
  await initialize();
  vi.stubGlobal('window', {
    innerWidth: 390,
    innerHeight: 844,
    devicePixelRatio: 3,
    kotobaUpdates: { getStatus: () => SECRET },
  });
  vi.stubGlobal('location', {
    hash: `#/packs/${SECRET}/overview?token=${SECRET}`,
    pathname: `/${SECRET}`,
    href: `https://example.test/${SECRET}`,
  });
  vi.stubGlobal('navigator', {
    onLine: true,
    userAgent: `Mozilla/5.0 (Linux; Android 14; ${SECRET}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36`,
  });
});
it('contains no text from the library, answers, notes, account, addresses or messages', async () => {
  const word = starterWords()[0];
  await db.words.put({
    ...word,
    id: SECRET,
    japanese: SECRET,
    reading: SECRET,
    meanings: [SECRET],
    notes: SECRET,
    tags: [SECRET],
    source: SECRET,
    packIds: [SECRET],
  });
  await db.packs.put({ id: SECRET, name: SECRET, description: SECRET, starter: false });
  await db.folders.put({ id: SECRET, name: SECRET });
  await db.examples.put({
    id: SECRET,
    japanese: SECRET,
    translation: SECRET,
    vocabularyIds: [SECRET],
    segments: [],
    explanation: SECRET,
  });
  await db.attempts.put(attempt(1, { answer: SECRET, prompt: SECRET, expected: [SECRET] }));
  await db.metadata.put({ key: SECRET, value: SECRET });
  await db.settings.update('user', { vocabularyTags: [SECRET], theme: SECRET as never });
  await db.deviceState.bulkPut([
    { key: 'sync-state', value: { owner: SECRET, revision: 4, base: SECRET, lastSuccess: SECRET } },
    {
      key: 'backups',
      value: { directory: { name: SECRET }, files: [{ name: SECRET }], status: SECRET },
    },
  ]);
  const error = new Error(`${SECRET} someone@example.test Bearer ${SECRET}`);
  error.name = SECRET;
  recordProblem(SECRET, error);
  recordProblem('runtime', new TypeError(SECRET));
  // A stored measurement is outside data too: nothing but numbers and known words is copied.
  vi.stubGlobal('localStorage', {
    getItem: () =>
      JSON.stringify({
        until: Date.now() - 1,
        startedAt: Date.now() - 60_000,
        steps: [
          { action: SECRET, exercise: SECRET, mode: SECRET, shown: 40, saved: SECRET, delay: 1 },
        ],
        taps: [16, SECRET],
        keys: [],
        blocked: { count: SECRET },
        sync: SECRET,
      }),
    setItem: () => undefined,
    removeItem: () => undefined,
  });
  resumeSpeed();
  const report = await diagnosticReport();
  clearSpeed();
  expect(report.speed).toMatchObject({
    measured: true,
    steps: [{ action: 'other', exercise: 'other', mode: 'other', shown: { count: 1 } }],
    taps: { count: 1 },
    blocked: { count: 0 },
  });
  const text = JSON.stringify(report);
  expect(text).not.toContain('geheim');
  expect(text).not.toContain('秘密');
  expect(text).not.toMatch(/@|Bearer|https?:|token/);
  expect(report).toMatchObject({
    app: { page: 'packs', update: 'other' },
    device: { browser: 'Chrome', major: 131, system: 'Android', width: 390 },
    library: { words: 1, packs: 1, sentences: 1, answers: 1 },
    settings: { theme: 'other', backupFolder: true, lastFolderBackup: null },
    synchronization: { connected: true, revision: 4, lastSuccess: null },
  });
  expect(recentProblems().slice(-2)).toMatchObject([
    { stage: 'other', error: 'other' },
    { stage: 'runtime', error: 'TypeError' },
  ]);
  // Every string in the report is a fixed word, a version or a time.
  const strings: string[] = [];
  JSON.stringify(report, (_key, value: unknown) => {
    if (typeof value === 'string') strings.push(value);
    return value;
  });
  for (const value of strings)
    expect(value).toMatch(
      /^([a-zA-Z][a-zA-Z -]{0,30}|kotoba-diagnostics-1|\d+\.\d+\.\d+|\d{4}-\d\d-\d\dT[\d:.]+Z)$/,
    );
});
it('names common browsers and systems without copying the agent string', () => {
  expect(browserName('Mozilla/5.0 Chrome/131.0 Safari/537.36 Edg/131.0')).toEqual({
    browser: 'Edge',
    major: 131,
  });
  expect(browserName('Version/18.1 Mobile/15E148 Safari/604.1').browser).toBe('Safari');
  expect(browserName(SECRET)).toEqual({ browser: 'other', major: 0 });
  expect(systemName('iPhone; CPU iPhone OS 18_1 like Mac OS X')).toBe('iOS');
});
it('ignores browser notices and cancelled work', () => {
  expect(harmless('ResizeObserver loop completed with undelivered notifications.')).toBe(true);
  expect(harmless(new DOMException('', 'AbortError'))).toBe(true);
  expect(harmless(new TypeError('x'))).toBe(false);
});

it('measures nothing until asked, then keeps bounded times apart by what ran beside them', async () => {
  let clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.stubGlobal('requestAnimationFrame', (work: () => void) => work());
  vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem() {
      throw new DOMException('', 'QuotaExceededError'); // Full storage never disturbs practice.
    },
    removeItem() {},
  });
  const step = async (shown: number) => {
    stepStarted('choose', 'ja-en-choice', 'practice');
    clock += shown / 2;
    stepSaved();
    clock += shown / 2;
    stepShown();
    await new Promise((resolve) => setTimeout(resolve));
  };
  clearSpeed();
  await step(10);
  expect(speedReport()).toMatchObject({ measured: false });
  startSpeed();
  expect(measuring()).toBe(true);
  await step(40);
  await duringSync(() => step(300));
  stepStarted('continue', 'ja-en-choice', 'practice');
  stepFailed();
  stepShown();
  expect(speedReport()).toMatchObject({
    measured: true,
    all: { count: 2, median: 40, worst: 300, over100: 1 },
    duringSync: { count: 1, median: 300 },
    withoutSync: { count: 1, median: 40 },
    steps: [{ action: 'choose', exercise: 'ja-en-choice', saved: { count: 2, median: 20 } }],
    synchronization: { count: 1, worstMs: 300 },
  });
  for (let i = 0; i < MAX_STEPS + 5; i++) await step(1);
  stopSpeed();
  await step(900);
  expect(measuring()).toBe(false);
  expect(speedReport()).toMatchObject({ all: { count: MAX_STEPS, worst: 1 } });
  clearSpeed();
  vi.restoreAllMocks();
});
