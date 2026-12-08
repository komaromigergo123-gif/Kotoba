import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/database';
import { defaultSettings } from '../domain/models';
import { utf8Length } from '../domain/utf8';
import { readImport } from './files';
import { MAX_IMPORT_BYTES, MAX_IMPORT_ENTRIES, XLSX_LIMITS } from './limits';
import { readPackJSON } from './packFormat';
import { previewPackFile, previewPackText } from './packImport';
import { compatibleWorkbook, normalizeSpreadsheetXml } from './xlsx';

// A36: input budgets are enforced before parsing, review or library reads.
beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.settings.put(defaultSettings);
});

const entry = { japanese: '水', reading: 'みず', meanings: [{ meaning: 'water' }] };
const packText = (vocabulary: unknown[], description = '') =>
  JSON.stringify({ format: 'kotoba-pack', version: 1, name: 'Synthetic', description, vocabulary });
/** A pack whose UTF-8 size is exactly `bytes`, padded in the description with a multibyte character. */
function packOfSize(bytes: number) {
  const base = utf8Length(packText([entry]));
  const kanji = Math.floor((bytes - base) / 3);
  const ascii = bytes - base - kanji * 3;
  const text = packText([entry], '語'.repeat(kanji) + 'a'.repeat(ascii));
  expect(utf8Length(text)).toBe(bytes);
  return text;
}

describe('native packs and paste', () => {
  it('accepts exactly 10 MiB and rejects one more byte before reading the library', async () => {
    const read = vi.spyOn(db.words, 'toArray');
    await expect(previewPackText(packOfSize(MAX_IMPORT_BYTES + 1))).rejects.toThrow(
      'Maximum size is 10 MB',
    );
    expect(read).not.toHaveBeenCalled();
    expect((await previewPackText(packOfSize(MAX_IMPORT_BYTES))).rows).toHaveLength(1);
    read.mockRestore();
  });

  it('counts multibyte text by UTF-8 bytes, not characters', () => {
    const text = packOfSize(MAX_IMPORT_BYTES + 3);
    expect(text.length).toBeLessThan(MAX_IMPORT_BYTES);
    expect(() => readPackJSON(text)).toThrow('Maximum size is 10 MB');
  });

  it('limits entries before review and the library read', async () => {
    const read = vi.spyOn(db.words, 'toArray');
    const many = Array.from({ length: MAX_IMPORT_ENTRIES + 1 }, () => ({}));
    await expect(previewPackText(packText(many))).rejects.toThrow('10,000 vocabulary entries');
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    expect(readPackJSON(packText(many.slice(1))).vocabulary).toHaveLength(MAX_IMPORT_ENTRIES);
  });

  it('rejects oversized pack files without reading them', async () => {
    const text = vi.fn(async () => '');
    const file = { name: 'big.kotoba.json', size: MAX_IMPORT_BYTES + 1, text } as unknown as File;
    await expect(previewPackFile(file)).rejects.toThrow('Maximum size is 10 MB');
    expect(text).not.toHaveBeenCalled();
  });
});

describe('workbook expansion', () => {
  const workbook = async (parts: Record<string, string>) => {
    const zip = new JSZip();
    for (const [name, value] of Object.entries(parts)) zip.file(name, value);
    return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
  };
  const xlsx = (buffer: ArrayBuffer) =>
    new File([buffer], 'synthetic.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

  it('rejects too many archive parts', async () => {
    const parts = Object.fromEntries(
      Array.from({ length: XLSX_LIMITS.entries + 1 }, (_, i) => [`xl/part${i}.xml`, '<a/>']),
    );
    await expect(compatibleWorkbook(await workbook(parts))).rejects.toThrow('too many parts');
  });

  it('counts actual inflated bytes per part and in total before ExcelJS loads', async () => {
    const big = 'a'.repeat(XLSX_LIMITS.entryBytes + 1);
    const compressed = await workbook({ 'xl/sharedStrings.xml': big });
    expect(compressed.byteLength).toBeLessThan(MAX_IMPORT_BYTES);
    await expect(readImport(xlsx(compressed))).rejects.toThrow('expands beyond the import limit');
    const third = 'b'.repeat(Math.ceil(XLSX_LIMITS.totalBytes / 3) + 1);
    await expect(
      compatibleWorkbook(
        await workbook({ 'xl/one.bin': third, 'xl/two.bin': third, 'xl/three.bin': third }),
      ),
    ).rejects.toThrow('expands beyond the import limit');
    expect(await db.words.count()).toBe(0);
  });

  it('bounds normalized XML output', () => {
    const xml =
      '<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData/></x:worksheet>';
    expect(normalizeSpreadsheetXml(xml)).toContain('<worksheet');
    expect(() => normalizeSpreadsheetXml(xml, 20)).toThrow('too large');
  });
});
