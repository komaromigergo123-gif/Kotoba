import JSZip from 'jszip';
import { SaxesParser } from 'saxes';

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
export function normalizeSpreadsheetXml(xml: string) {
  const parser = new SaxesParser({ xmlns: true });
  const output: string[] = [];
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
    output.push(
      `<${name}${[...attributes].map(([key, value]) => ` ${key}="${escapeAttribute(value)}"`).join('')}>`,
    );
  });
  parser.on('closetag', () => output.push(`</${names.pop()!}>`));
  parser.on('text', (text) => output.push(escapeText(text)));
  parser.on('cdata', (text) => output.push(escapeText(text)));
  parser.write(xml).close();
  return changed ? output.join('') : xml;
}

export async function compatibleWorkbook(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const zip = await JSZip.loadAsync(buffer);
  let changed = false;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || (!/^xl\/.*\.(xml|rels)$/.test(entry.name) && entry.name !== '_rels/.rels'))
      continue;
    const xml = await entry.async('string');
    const normalized = normalizeSpreadsheetXml(xml);
    if (normalized !== xml) {
      zip.file(entry.name, normalized);
      changed = true;
    }
  }
  return changed ? zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' }) : buffer;
}
