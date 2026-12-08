import { expect, it, vi } from 'vitest';
import { db } from '../db/database';
import { defaultSettings, type Example, type Word } from '../domain/models';
import { exportVocabulary, readImport } from './files';
import { MAX_IMPORT_BYTES } from './limits';
import { exportPack, readPackJSON } from './packFormat';

/**
 * A36 opt-in check that supported exports of a representative large library import under the
 * input budgets. Labeled synthetic data in fake IndexedDB: 5,000 words in one pack, two senses
 * with accepted answers each, one sense-linked completion sentence and one general sentence per
 * word. Run with KOTOBA_BENCHMARK=1.
 */
it.skipIf(!process.env.KOTOBA_BENCHMARK)(
  'exports of a 5,000-word library re-import under the 10 MB / 10,000-entry budgets',
  { timeout: 300_000 },
  async () => {
    await db.delete();
    await db.open();
    await db.settings.put(defaultSettings);
    const t = new Date().toISOString();
    const words: Word[] = [];
    const examples: Example[] = [];
    for (let i = 0; i < 5000; i++) {
      const id = `synthetic-${i}`;
      const japanese = `語彙${i}`;
      words.push({
        id,
        japanese,
        reading: `ごい${i}`,
        readings: [],
        meanings: [`synthetic meaning ${i}`, `second sense ${i}`],
        meaningDetails: [
          { id: `${id}-a`, meaning: `synthetic meaning ${i}`, acceptedAnswers: [`alt ${i}`] },
          { id: `${id}-b`, meaning: `second sense ${i}`, acceptedAnswers: [`other ${i}`] },
        ],
        acceptedJapanese: [],
        notes: '',
        source: '',
        tags: ['synthetic'],
        packIds: ['synthetic-pack'],
        createdAt: t,
        updatedAt: t,
        archived: false,
      });
      examples.push(
        {
          id: `${id}-context`,
          japanese: `これは${japanese}の例文です。`,
          translation: `This is example sentence ${i}.`,
          vocabularyIds: [id],
          targetVocabularyId: id,
          targetSurface: japanese,
          meaningId: `${id}-a`,
          segments: [
            { text: 'これは', blank: false, acceptedAnswers: [] },
            { text: japanese, blank: true, acceptedAnswers: [japanese, `ごい${i}`] },
            { text: 'の例文です。', blank: false, acceptedAnswers: [] },
          ],
        },
        {
          id: `${id}-general`,
          japanese: `${japanese}について話す。`,
          translation: `Talk about item ${i}.`,
          vocabularyIds: [id],
          segments: [],
        },
      );
    }
    await db.packs.put({
      id: 'synthetic-pack',
      name: 'Synthetic large pack',
      description: '',
      starter: false,
      wordOrder: words.map((w) => w.id),
    });
    await db.words.bulkPut(words);
    await db.examples.bulkPut(examples);
    const downloads: Blob[] = [];
    vi.stubGlobal('document', {
      createElement: () => ({ click() {}, remove() {} }),
      body: { append() {} },
    });
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      downloads.push(blob as Blob);
      return 'blob:synthetic';
    });
    await exportPack((await db.packs.get('synthetic-pack'))!);
    await exportVocabulary('csv');
    await exportVocabulary('xlsx');
    const [pack, csv, xlsx] = downloads;
    const sizes = { pack: pack.size, csv: csv.size, xlsx: xlsx.size };
    process.stderr.write(
      JSON.stringify({ fixture: 'synthetic 5,000 words / 10,000 sentences', sizes }) + '\n',
    );
    for (const size of Object.values(sizes)) expect(size).toBeLessThanOrEqual(MAX_IMPORT_BYTES);
    expect(readPackJSON(await pack.text()).vocabulary).toHaveLength(5000);
    const asFile = (blob: Blob, name: string) => new File([blob], name);
    expect((await readImport(asFile(csv, 'library.csv'))).rows).toHaveLength(5000);
    const workbook = await readImport(asFile(xlsx, 'library.xlsx'));
    expect(workbook.rows).toHaveLength(5000);
    expect(workbook.examples).toHaveLength(10000);
    // More authored sentences per word still export to an importable pack.
    await db.examples.bulkPut(
      examples.flatMap((e) =>
        e.id.endsWith('-general')
          ? [1, 2].map((n) => ({ ...e, id: `${e.id}-${n}`, translation: `${e.translation} ${n}` }))
          : [],
      ),
    );
    expect(await exportPack((await db.packs.get('synthetic-pack'))!)).toBeUndefined();
    const compact = downloads.at(-1)!;
    const text = await compact.text();
    process.stderr.write(
      JSON.stringify({ fixture: '4 sentences per word', pack: compact.size }) + '\n',
    );
    expect(compact.size).toBeLessThanOrEqual(MAX_IMPORT_BYTES);
    expect(readPackJSON(text).vocabulary).toHaveLength(5000);
    vi.unstubAllGlobals();
  },
);
