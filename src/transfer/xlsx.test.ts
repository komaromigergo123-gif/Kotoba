import { beforeEach, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { db } from '../db/database';
import { readImport, commitImport } from './files';
import { compatibleWorkbook, normalizeSpreadsheetXml } from './xlsx';
import { externalContextWorkbook, prefixedWorkbook } from './workbook-fixtures';

const file = (buffer: ArrayBuffer): File =>
  ({ name: 'synthetic.xlsx', size: buffer.byteLength, arrayBuffer: async () => buffer }) as File;
beforeEach(async () => {
  await db.delete();
  await db.open();
});

it('reads the untouched upstream openpyxl-generated workbook with inline strings and absolute worksheet relationships', async () => {
  const bytes = await readFile(new URL('./fixtures/openpyxl-3.1.xlsx', import.meta.url));
  const book = await new ExcelJS.Workbook().xlsx.load(
    await compatibleWorkbook(bytes as unknown as ArrayBuffer),
  );
  expect(book.worksheets.map((s) => s.name)).toEqual(['Sheet', 'test']);
  expect(book.getWorksheet('test')!.getCell('A1').text).toBe('new value');
});

it('imports 220 contextual rows in an openpyxl-produced container without resaving in ExcelJS', async () => {
  const preview = await readImport(file(await externalContextWorkbook()));
  expect(preview.rows).toHaveLength(220);
  expect(preview.examples).toHaveLength(220);
  expect(preview.errors).toEqual([]);
  expect(preview.rows[0].word!.notes).toBe('Unicode 水 & <x:workbook> literal text');
  await commitImport(preview);
  expect(await db.words.count()).toBe(220);
  expect(await db.examples.count()).toBe(220);
});

it('reproduces ExcelJS undefined sheets on namespace-prefixed XML and imports it with cell text intact', async () => {
  const bytes = await prefixedWorkbook(await externalContextWorkbook(2), true);
  await expect(new ExcelJS.Workbook().xlsx.load(bytes)).rejects.toThrow(/sheets/);
  const preview = await readImport(file(bytes));
  expect(preview.rows[0].word!.notes).toBe('Unicode 水 & <x:workbook> literal text');
  await commitImport(preview);
  expect(await db.examples.count()).toBe(2);
  const allPrefixed = await readImport(
    file(await prefixedWorkbook(await externalContextWorkbook(2))),
  );
  expect(allPrefixed.rows[0].word!.notes).toBe(preview.rows[0].word!.notes);
});

it('accepts ExcelJS-generated workbooks and rejects formulas even in namespaced sheets', async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Vocabulary');
  sheet.addRow(['japanese', 'reading', 'meanings', 'notes']);
  sheet.addRow(['水', 'みず', '["water"]', 'literal']);
  expect((await readImport(file(await book.xlsx.writeBuffer()))).rows[0].kind).toBe('new');
  sheet.getCell('D2').value = { formula: '1+1', result: 2 };
  const bytes = await prefixedWorkbook(await book.xlsx.writeBuffer());
  await expect(readImport(file(bytes))).rejects.toThrow(/Formula cells are not accepted/);
  expect(await db.words.count()).toBe(0);
});

it('reports actionable corrupt-workbook and missing-worksheet errors', async () => {
  await expect(readImport(file(new Uint8Array([1, 2, 3]).buffer))).rejects.toThrow(
    /valid, unencrypted .xlsx/,
  );
  const zip = await JSZip.loadAsync(await externalContextWorkbook(1));
  zip.file(
    'xl/workbook.xml',
    (await zip.file('xl/workbook.xml')!.async('string')).replace(
      'name="Vocabulary"',
      'name="Wrong"',
    ),
  );
  await expect(readImport(file(await zip.generateAsync({ type: 'arraybuffer' })))).rejects.toThrow(
    /Missing Vocabulary worksheet/,
  );
});

it('resolves namespaces without stripping foreign elements or changing literal cell text and rejects DTDs', () => {
  const normalized = normalizeSpreadsheetXml(
    '<s:workbook xmlns:s="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:o="urn:other"><o:workbook>literal &lt;s:sheets&gt; &amp; 水</o:workbook><s:sheets/></s:workbook>',
  );
  expect(normalized).toContain(
    '<o:workbook xmlns:o="urn:other">literal &lt;s:sheets&gt; &amp; 水</o:workbook>',
  );
  expect(normalized).toContain(
    '<sheets xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
  );
  expect(() => normalizeSpreadsheetXml('<!DOCTYPE workbook><workbook/>')).toThrow(/DTD/);
});

it('preserves foreign default namespaces and relationship-prefix collisions while normalizing SpreadsheetML', () => {
  const normalized = normalizeSpreadsheetXml(
    '<s:workbook xmlns:s="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns="urn:foreign" xmlns:r="urn:foreign" xmlns:rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><foreign/><s:sheet r:note="preserve" rel:id="rId1"/></s:workbook>',
  );
  expect(normalized).toContain('<foreign xmlns="urn:foreign"></foreign>');
  expect(normalized).toContain('kotobaForeign0:note="preserve"');
  expect(normalized).toContain('xmlns:kotobaForeign0="urn:foreign"');
  expect(normalized).toContain('r:id="rId1"');
  expect(normalized).toContain(
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  );
});
