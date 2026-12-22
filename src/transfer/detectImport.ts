import Papa from 'papaparse';
import { columns, readSpreadsheet, readWorkbookTable, type SpreadsheetSource } from './files';
import { MAX_IMPORT_BYTES, checkImportText, importTooLarge } from './limits';
import { packEnvelopeSchema, readPackJSON } from './packFormat';
import { detectList, readTable, tidy, type WordList } from './plainList';
import type { z } from 'zod';

/** What a chosen file or pasted text turned out to be (v0.17.0, decision 49). */
export type DetectedImport =
  | { kind: 'pack'; pack: z.infer<typeof packEnvelopeSchema> }
  | { kind: 'spreadsheet'; name: string; source: SpreadsheetSource }
  | { kind: 'list'; name: string; list: WordList }
  | { kind: 'entries'; name: string; vocabulary: unknown[] };

/** Kotoba's own columns: a stable ID with another column, or its required names as exported. */
export function kotobaColumns(header: readonly string[]) {
  const found = new Set(header.map((name) => name.replace(/^\uFEFF/, '').trim()));
  const known = columns.filter((name) => found.has(name));
  return (
    (found.has('id') && known.length > 1) ||
    (found.has('japanese') && found.has('reading') && found.has('meanings'))
  );
}

function detectJSON(text: string, name: string): DetectedImport {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('This file is not valid JSON. Nothing was imported.');
  }
  if (Array.isArray(data))
    return {
      kind: 'entries',
      name,
      // The word list for pack authors states meanings as text.
      vocabulary: data.map((entry: unknown) =>
        entry && typeof entry === 'object' && 'meanings' in entry && Array.isArray(entry.meanings)
          ? {
              ...entry,
              meanings: entry.meanings.map((meaning: unknown) =>
                typeof meaning === 'string' ? { meaning } : meaning,
              ),
            }
          : entry,
      ),
    };
  if (data && typeof data === 'object' && 'format' in data && data.format === 'kotoba')
    throw new Error(
      'This is a full Kotoba backup. Restore it in Settings → Data & backups. Nothing was imported.',
    );
  return { kind: 'pack', pack: readPackJSON(text) };
}

function detectTable(cells: string[][], name: string): DetectedImport {
  if (!cells.length) throw new Error('No words found. Choose a file with one word per row.');
  if (cells.length > 10_001) throw new Error('Import limit: 10,000 words. Nothing was imported.');
  return { kind: 'list', name, list: detectList(cells) };
}

export function detectText(text: string, name = 'Imported words'): DetectedImport {
  checkImportText(text);
  if (/^\uFEFF?\s*[{[]/.test(text)) return detectJSON(text, name);
  return detectTable(readTable(text), name);
}

export async function detectFile(file: File): Promise<DetectedImport> {
  if (file.size > MAX_IMPORT_BYTES) throw importTooLarge();
  const lower = file.name.toLowerCase();
  const name = file.name.replace(/(?:\.kotoba)?\.[^.]+$/i, '');
  if (lower.endsWith('.xlsx')) {
    const cells = await readWorkbookTable(file);
    return cells
      ? detectTable(tidy(cells), name)
      : { kind: 'spreadsheet', name, source: await readSpreadsheet(file) };
  }
  if (lower.endsWith('.json')) return detectJSON(await file.text(), name);
  if (!/\.(?:csv|tsv|txt)$/.test(lower))
    throw new Error('Choose a .kotoba.json, .xlsx, .csv, .tsv or .txt file.');
  const text = await file.text();
  if (lower.endsWith('.csv')) {
    const header = Papa.parse<string[]>(text, { preview: 1 }).data[0] ?? [];
    if (kotobaColumns(header))
      return { kind: 'spreadsheet', name, source: await readSpreadsheet(file) };
  }
  return detectText(text, name);
}
