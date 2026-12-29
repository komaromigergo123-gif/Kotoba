import JSZip from 'jszip';
import { SaxesParser } from 'saxes';
import { utf8Length } from '../domain/utf8';
import { XLSX_LIMITS } from './limits';

const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRelationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
const escapeText = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttribute = (value: string) =>
  escapeText(value)
    .replace(/"/g, '&quot;')
    .replace(/\r/g, '&#13;')
    .replace(/\n/g, '&#10;')
    .replace(/\t/g, '&#9;');

// ExcelJS 4.4 matches literal tag names (including workbook/sheets and r:id).
// Resolve XML namespaces before canonicalizing names; never rewrite cell text by regex.
export function normalizeSpreadsheetXml(xml: string, limit = XLSX_LIMITS.entryBytes) {
  const parser = new SaxesParser({ xmlns: true });
  const output: string[] = [];
  let bytes = 0;
  // Namespace declarations can expand tag-heavy XML; bound the normalized output too (A36).
  const emit = (piece: string) => {
    bytes += utf8Length(piece);
    if (bytes > limit) throw new WorkbookLimitError('A workbook part is too large to read.');
    output.push(piece);
  };
  const names: string[] = [];
  let changed = false;
  parser.on('doctype', () => {
    throw new Error('Workbook XML must not contain a DTD.');
  });
  parser.on('opentag', (tag) => {
    const canonical = tag.uri === spreadsheet || tag.uri === packageRelationships;
    const name = canonical ? tag.local : tag.name;
    changed ||= name !== tag.name;
    names.push(name);
    const attributes = new Map<string, string>();
    const hasRelationship =
      canonical && Object.values(tag.attributes).some((a) => a.uri === relationships);
    for (const attribute of Object.values(tag.attributes)) {
      let key =
        canonical && attribute.uri === relationships ? `r:${attribute.local}` : attribute.name;
      if (hasRelationship && attribute.prefix === 'r' && attribute.uri !== relationships) {
        let suffix = 0;
        while (`kotobaForeign${suffix}` in tag.ns) suffix++;
        const prefix = `kotobaForeign${suffix}`;
        key = `${prefix}:${attribute.local}`;
        attributes.set(`xmlns:${prefix}`, attribute.uri);
      } else if (attribute.prefix && !['xmlns', 'xml'].includes(attribute.prefix)) {
        attributes.set(`xmlns:${attribute.prefix}`, attribute.uri);
      }
      changed ||= key !== attribute.name;
      attributes.set(key, attribute.value);
    }
    if (canonical) attributes.set('xmlns', tag.uri);
    // Canonical parents can change inherited namespaces; preserve foreign scopes.
    else if (!tag.prefix) attributes.set('xmlns', tag.uri);
    else attributes.set(`xmlns:${tag.prefix}`, tag.uri);
    if (hasRelationship) attributes.set('xmlns:r', relationships);
    emit(
      `<${name}${[...attributes].map(([key, value]) => ` ${key}="${escapeAttribute(value)}"`).join('')}>`,
    );
  });
  parser.on('closetag', () => emit(`</${names.pop()!}>`));
  parser.on('text', (text) => emit(escapeText(text)));
  parser.on('cdata', (text) => emit(escapeText(text)));
  parser.write(xml).close();
  return changed ? output.join('') : xml;
}

export class WorkbookLimitError extends Error {
  constructor(message: string) {
    super(
      `${message} Workbooks may hold at most 128 parts, 32 MB per part and 64 MB in total once expanded. Nothing was imported.`,
    );
    this.name = 'WorkbookLimitError';
  }
}

interface InflateStream {
  on(event: 'data', listener: (chunk: Uint8Array) => void): InflateStream;
  on(event: 'error', listener: (error: Error) => void): InflateStream;
  on(event: 'end', listener: () => void): InflateStream;
  pause(): InflateStream;
  resume(): InflateStream;
}
/**
 * Inflates one entry, handing on each chunk and stopping at once when `accept` refuses the bytes
 * so far: the declared size of an entry is not trusted.
 */
export function inflate(
  entry: JSZip.JSZipObject,
  accept: (bytes: number) => Error | undefined,
  chunk?: (data: Uint8Array) => void,
) {
  return new Promise<number>((resolve, reject) => {
    let bytes = 0;
    // JSZip 3's internal stream is untyped; it inflates incrementally so counting can stop early.
    const stream = (
      entry as unknown as { internalStream(type: 'uint8array'): InflateStream }
    ).internalStream('uint8array');
    stream
      .on('data', (data: Uint8Array) => {
        bytes += data.length;
        const refusal = accept(bytes);
        if (refusal) {
          stream.pause();
          reject(refusal);
        } else chunk?.(data);
      })
      .on('error', reject)
      .on('end', () => resolve(bytes))
      .resume();
  });
}
const measure = (entry: JSZip.JSZipObject, remaining: number) =>
  inflate(entry, (bytes) =>
    bytes > XLSX_LIMITS.entryBytes || bytes > remaining
      ? new WorkbookLimitError('This workbook expands beyond the import limit.')
      : undefined,
  );

/** Rejects archives whose entry count or actual inflated size exceeds the workbook budget. */
export async function checkWorkbookArchive(zip: JSZip) {
  const entries = Object.values(zip.files).filter((entry) => !entry.dir);
  if (Object.keys(zip.files).length > XLSX_LIMITS.entries)
    throw new WorkbookLimitError('This workbook has too many parts.');
  let total = 0;
  for (const entry of entries) total += await measure(entry, XLSX_LIMITS.totalBytes - total);
  return total;
}

export async function compatibleWorkbook(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const zip = await JSZip.loadAsync(buffer);
  await checkWorkbookArchive(zip);
  let changed = false;
  let normalizedTotal = 0;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || (!/^xl\/.*\.(xml|rels)$/.test(entry.name) && entry.name !== '_rels/.rels'))
      continue;
    const xml = await entry.async('string');
    const normalized = normalizeSpreadsheetXml(xml);
    normalizedTotal += utf8Length(normalized);
    if (normalizedTotal > XLSX_LIMITS.totalBytes)
      throw new WorkbookLimitError('This workbook expands beyond the import limit.');
    if (normalized !== xml) {
      zip.file(entry.name, normalized);
      changed = true;
    }
  }
  return changed ? zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' }) : buffer;
}
