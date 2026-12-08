import { utf8Length } from '../domain/utf8';

/** Input budgets for vocabulary and pack imports (A36). Full backups use src/backup/capacity.ts. */
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORT_ENTRIES = 10_000;
/** Workbook archive limits, checked against actual inflated bytes before ExcelJS loads it. */
export const XLSX_LIMITS = {
  entries: 128,
  totalBytes: 64 * 1024 * 1024,
  entryBytes: 32 * 1024 * 1024,
};

export const importTooLarge = () =>
  new Error('File is too large. Maximum size is 10 MB. Nothing was imported.');

/** Checks pasted or read text before parsing. */
export function checkImportText(text: string) {
  if (utf8Length(text) > MAX_IMPORT_BYTES) throw importTooLarge();
}

export function checkImportEntries(count: number) {
  if (count > MAX_IMPORT_ENTRIES)
    throw new Error('Import limit: 10,000 vocabulary entries. Nothing was imported.');
}
