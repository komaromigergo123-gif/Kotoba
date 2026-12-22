import { expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { detectFile } from './detectImport';

async function workbook(sheets: Record<string, string[][]>) {
  const book = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) book.addWorksheet(name).addRows(rows);
  return new File([await book.xlsx.writeBuffer()], 'words.xlsx');
}

it('reads an ordinary worksheet as a list and Kotoba’s own workbook as a spreadsheet', async () => {
  const plain = await detectFile(
    await workbook({
      Sheet1: [
        ['Word', 'Reading', 'Meaning'],
        ['水', 'みず', 'water'],
      ],
    }),
  );
  expect(plain).toMatchObject({
    kind: 'list',
    name: 'words',
    list: { header: true, roles: ['japanese', 'reading', 'meaning'] },
  });
  const own = await detectFile(
    await workbook({
      Vocabulary: [
        ['id', 'japanese', 'reading', 'meanings'],
        ['water', '水', 'みず', 'water'],
      ],
    }),
  );
  expect(own).toMatchObject({ kind: 'spreadsheet', source: { rows: [{ id: 'water' }] } });
});

it('separates Kotoba columns from an ordinary CSV and refuses other files', async () => {
  const file = (text: string, name: string) => new File([text], name);
  expect((await detectFile(file('id,notes\nx,a', 'a.csv'))).kind).toBe('spreadsheet');
  expect((await detectFile(file('Word,Meaning\nねこ,cat', 'a.csv'))).kind).toBe('list');
  await expect(detectFile(file('x', 'a.pdf'))).rejects.toThrow(/Choose a/);
});
