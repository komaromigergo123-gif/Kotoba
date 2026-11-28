// Synthetic spreadsheet test helpers; never imported by the production application.
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { columns, sentenceColumns } from './files';

const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const columnName = (index: number): string =>
  index < 26
    ? String.fromCharCode(65 + index)
    : columnName(Math.floor(index / 26) - 1) + columnName(index % 26);

export async function externalContextWorkbook(count = 220) {
  // Preserve the upstream openpyxl ZIP, styles, relationships and inline-string layout.
  // Only sheet names/cell data are replaced using JS, without ExcelJS reserialization.
  const zip = await JSZip.loadAsync(
    await readFile(new URL('./fixtures/openpyxl-3.1.xlsx', import.meta.url)),
  );
  const worksheet = async (index: number, headers: string[], rows: Record<string, string>[]) => {
    const name = `xl/worksheets/sheet${index}.xml`;
    const xml = await zip.file(name)!.async('string');
    const data = [Object.fromEntries(headers.map((h) => [h, h])), ...rows]
      .map(
        (row, r) =>
          `<row r="${r + 1}">${headers.map((h, c) => `<c r="${columnName(c)}${r + 1}" t="inlineStr"><is><t>${escapeXml(row[h] ?? '')}</t></is></c>`).join('')}</row>`,
      )
      .join('');
    zip.file(
      name,
      xml
        .replace(
          /<sheetData\s*\/>|<sheetData>[\s\S]*?<\/sheetData>/,
          `<sheetData>${data}</sheetData>`,
        )
        .replace(
          /<dimension[^>]*\/>/,
          `<dimension ref="A1:${columnName(headers.length - 1)}${rows.length + 1}"/>`,
        ),
    );
  };
  zip.file(
    'xl/workbook.xml',
    (await zip.file('xl/workbook.xml')!.async('string'))
      .replace('name="Sheet"', 'name="Vocabulary"')
      .replace('name="test"', 'name="Sentences"'),
  );
  await worksheet(
    1,
    columns,
    Array.from({ length: count }, (_, i) => ({
      id: `fixture-${i}`,
      japanese: `試験語${i}`,
      reading: `しけんご${i}`,
      meanings: JSON.stringify([`synthetic meaning ${i}`]),
      packs: '["Synthetic contextual pack"]',
      notes:
        i === 0 ? 'Unicode 水 & <x:workbook> literal text' : 'Explicitly synthetic test vocabulary',
    })),
  );
  await worksheet(
    2,
    sentenceColumns,
    Array.from({ length: count }, (_, i) => ({
      id: `sentence-${i}`,
      japanese: `試験語${i}です。`,
      translation: `It is synthetic meaning ${i}.`,
      vocabulary_ids: JSON.stringify([`fixture-${i}`]),
      target_vocabulary_id: `fixture-${i}`,
      target_surface: `試験語${i}`,
      context_meanings: JSON.stringify([`synthetic meaning ${i}`]),
      segments: JSON.stringify([
        { text: `試験語${i}`, blank: true, acceptedAnswers: [`試験語${i}`] },
        { text: 'です。', blank: false, acceptedAnswers: [] },
      ]),
    })),
  );
  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
}

export async function prefixedWorkbook(input: ArrayBuffer, workbookOnly = false) {
  const zip = await JSZip.loadAsync(input);
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || !/^xl\/.*\.xml$/.test(entry.name)) continue;
    if (workbookOnly && entry.name !== 'xl/workbook.xml') continue;
    const xml = await entry.async('string');
    if (!xml.includes('xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'))
      continue;
    zip.file(
      entry.name,
      xml
        .replace(
          'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"',
          'xmlns:s="http://schemas.openxmlformats.org/spreadsheetml/2006/main"',
        )
        .replace(/<(\/?)([A-Za-z][\w]*)(?=[\s/>])/g, '<$1s:$2')
        .replace(/xmlns:r=/g, 'xmlns:rel=')
        .replace(/\br:id=/g, 'rel:id='),
    );
  }
  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
}
