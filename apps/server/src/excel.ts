import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

/** A small Excel writer and reader. It covers what Falcon needs: readable tables, exact text and safe opening of uploads. */
export type Kind = 'text' | 'exact' | 'date' | 'datetime' | 'whole' | 'number' | 'money' | 'percent';
export type Tone = 'bad' | 'warn' | 'good' | 'quiet';
/** Dates are 'YYYY-MM-DD'; dates with a time are 'YYYY-MM-DDTHH:MM', already in the reader's time zone. */
export type Value = string | number | null | undefined;
export type Cell = Value | { value: Value; tone?: Tone; kind?: Kind };
export interface Column { header: string; kind?: Kind; width?: number; /** Lines text up with the numbers in the same column. */ right?: boolean; /** Adds a total that follows Excel's own filters. */ total?: boolean }
export interface Table { title?: string; /** Holds data to be read back, so nothing else may be written into it. */ data?: true; columns: Column[]; rows: Cell[][] }
export interface Sheet { name: string; title?: string; notes?: string[]; tables: Table[] }

const FORMATS: Record<Kind, string> = { text: 'General', exact: '@', date: 'd mmm yyyy', datetime: 'd mmm yyyy hh:mm', whole: '#,##0', number: '#,##0.00', money: '#,##0.00', percent: '0%' };
const KINDS = Object.keys(FORMATS) as Kind[];
type Look = 'plain' | 'title' | 'note' | 'heading' | 'header' | 'headerRight' | 'right' | 'total' | Tone;
const FONTS: Record<Look, string> = {
  plain: '<color rgb="FF1B2A35"/>', title: '<b/><color rgb="FF1B2A35"/>', note: '<color rgb="FF5A6B78"/>', heading: '<b/><color rgb="FF1B2A35"/>', header: '<b/><color rgb="FFFFFFFF"/>', headerRight: '<b/><color rgb="FFFFFFFF"/>', right: '<color rgb="FF1B2A35"/>', total: '<b/><color rgb="FF1B2A35"/>',
  bad: '<b/><color rgb="FFA3261B"/>', warn: '<color rgb="FF8A5A00"/>', good: '<color rgb="FF1F6B45"/>', quiet: '<color rgb="FF8494A0"/>',
};
const LOOKS = Object.keys(FONTS) as Look[];
const SIZE: Partial<Record<Look, number>> = { title: 16, heading: 12 };
const style = (look: Look, kind: Kind) => LOOKS.indexOf(look) * KINDS.length + KINDS.indexOf(kind);

// eslint-disable-next-line no-control-regex
const xml = (s: string) => s.replace(/_x[0-9A-Fa-f]{4}_/g, '_x005F$&').replace(/[\u0000-\u0008\u000b\u000c\r\u000e-\u001f\ufffe\uffff]/g, (c) => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`)
  .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const unescape = (s: string) => s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
const letter = (i: number): string => (i >= 26 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
const serial = (iso: string) => Date.parse(iso.length > 10 ? `${iso.slice(0, 16)}Z` : `${iso}T00:00:00Z`) / 86_400_000 + 25569;
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function sheetXml(sheet: Sheet, first: boolean): { body: string; filter?: string } {
  const rows: string[] = [];
  const widths: number[] = [];
  let r = 0;
  const put = (c: number, look: Look, kind: Kind, value: Value, formula = '') => {
    const at = `r="${letter(c)}${r}" s="${style(look, kind)}"`;
    if (value === null || value === undefined || value === '') return `<c ${at}/>`;
    if (kind === 'text' || kind === 'exact' ? typeof value === 'number' : true) {
      const n = (kind === 'date' || kind === 'datetime') && typeof value === 'string' ? serial(value) : Number(value);
      if (Number.isFinite(n)) return `<c ${at}>${formula && `<f>${formula}</f>`}<v>${n}</v></c>`;
    }
    return `<c ${at} t="inlineStr"><is><t xml:space="preserve">${xml(String(value).slice(0, 32_767))}</t></is></c>`;
  };
  const row = (cells: string, height?: number) => { rows.push(`<row r="${r}"${height ? ` ht="${height}" customHeight="1"` : ''}>${cells}</row>`); };
  if (sheet.title) { r++; row(put(0, 'title', 'text', sheet.title), 24); }
  for (const note of sheet.notes ?? []) { r++; row(put(0, 'note', 'text', note)); }
  let frozen = 0;
  let filter: string | undefined;
  for (const t of sheet.tables) {
    if (r) r++;
    if (t.title) { r++; row(put(0, 'heading', 'text', t.title), 20); }
    const header = ++r;
    // Filter buttons sit at the right of a heading and would cover it, so only sheets without them align headings with numbers.
    const right = (c: Column) => c.right || (!!c.kind && c.kind !== 'text' && c.kind !== 'exact');
    row(t.columns.map((c, x) => put(x, right(c) && sheet.tables.length > 1 ? 'headerRight' : 'header', 'text', c.header)).join(''), 20);
    for (const values of t.rows) {
      r++;
      row(t.columns.map((c, x) => {
        const v = values[x];
        const cell = v !== null && typeof v === 'object' ? v : { value: v };
        return put(x, cell.tone ?? (c.right ? 'right' : 'plain'), cell.kind ?? c.kind ?? 'text', cell.value);
      }).join(''));
    }
    const last = r;
    if (t.rows.length && t.columns.some((c) => c.total)) {
      r++;
      row(t.columns.map((c, x) => {
        if (!c.total) return put(x, 'total', 'text', x === 0 ? 'Total' : null);
        const sum = t.rows.reduce((n, v) => { const cell = v[x]; return n + (Number(cell !== null && typeof cell === 'object' ? cell.value : cell) || 0); }, 0);
        return put(x, 'total', c.kind ?? 'number', Number(sum.toFixed(6)), `SUBTOTAL(109,${letter(x)}${header + 1}:${letter(x)}${last})`);
      }).join(''));
    }
    // Dates and amounts have a known width; text is measured, within reason.
    t.columns.forEach((c, x) => {
      const longest = c.kind && c.kind !== 'text' && c.kind !== 'exact' ? { date: 12, datetime: 18, whole: 9, number: 10, money: 15, percent: 9 }[c.kind]
        : t.rows.slice(0, 2000).reduce((m, v) => { const cell = v[x]; return Math.max(m, String((cell !== null && typeof cell === 'object' ? cell.value : cell) ?? '').length); }, 0);
      widths[x] = Math.max(widths[x] ?? 0, c.width ?? Math.min(60, Math.max(longest, c.header.length + 3) + 2));
    });
    if (sheet.tables.length === 1 && t.rows.length) { frozen = header; filter = `$A$${header}:$${letter(t.columns.length - 1)}$${last}`; }
    if (!t.rows.length && !t.data) { r++; row(put(0, 'note', 'text', 'Nothing to show')); }
  }
  const pane = frozen ? `<pane xSplit="1" ySplit="${frozen}" topLeftCell="B${frozen + 1}" activePane="bottomRight" state="frozen"/><selection pane="bottomRight"/>` : '';
  return {
    ...(filter && { filter }),
    body: `${HEAD}<worksheet xmlns="${MAIN}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0"${first ? ' tabSelected="1"' : ''} workbookViewId="0">${pane}</sheetView></sheetViews>`
      + `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.join('')}</sheetData>`
      + `${filter ? `<autoFilter ref="${filter.replaceAll('$', '')}"/>` : ''}<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`,
  };
}

const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="${KINDS.length}">${KINDS.map((k, i) => `<numFmt numFmtId="${200 + i}" formatCode="${FORMATS[k]}"/>`).join('')}</numFmts>`
  + `<fonts count="${LOOKS.length}">${LOOKS.map((l) => `<font>${FONTS[l].includes('<b/>') ? '<b/>' : ''}<sz val="${SIZE[l] ?? 11}"/>${FONTS[l].replace('<b/>', '')}<name val="Calibri"/><family val="2"/></font>`).join('')}</fonts>`
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF2F4A5C"/></patternFill></fill></fills>'
  + '<borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="hair"><color rgb="FFC5CED5"/></bottom><diagonal/></border><border><left/><right/><top style="thin"><color rgb="FF2F4A5C"/></top><bottom/><diagonal/></border></borders>'
  + `<cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="${LOOKS.length * KINDS.length}">${LOOKS.flatMap((l, f) => KINDS.map((k, n) => {
    const outside = l === 'title' || l === 'note' || l === 'heading', header = l === 'header' || l === 'headerRight';
    return `<xf numFmtId="${200 + n}" fontId="${f}" fillId="${header ? 2 : 0}" borderId="${outside ? 0 : l === 'total' ? 2 : 1}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"${l === 'headerRight' || l === 'right' ? ' horizontal="right"' : ''}${k === 'text' && !outside && !header ? ' wrapText="1"' : ''}/></xf>`;
  })).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

export function writeExcel(sheets: Sheet[]): Uint8Array {
  const names = sheets.map((s) => s.name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31));
  const built = sheets.map((s, i) => sheetXml(s, i === 0));
  const files: Record<string, string> = {
    '[Content_Types].xml': `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${built.map((b, i) => (b.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xml(names[i]!.replaceAll("'", "''"))}'!${b.filter}</definedName>` : '')).join('')}</definedNames></workbook>`.replace('<definedNames></definedNames>', ''),
    'xl/_rels/workbook.xml.rels': `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': STYLES,
    ...Object.fromEntries(built.map((b, i) => [`xl/worksheets/sheet${i + 1}.xml`, b.body])),
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])), { level: 6 });
}

export class UnreadableFile extends Error {}
const MOST = 400 * 1024 * 1024;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (s: string) => s.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|(\w+));/g, (all, hex, dec, name) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : ENTITIES[name] ?? all));
/** Walks an XML file, calling back for each tag. Prefixes such as x: are dropped, because some programs add them. */
function walk(text: string, open: (tag: string, attribute: (name: string) => string | undefined) => void, close: (tag: string, inside: string) => void) {
  const tags = /<(\/?)(?:[\w.-]+:)?([\w.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  let from = 0;
  for (let m = tags.exec(text); m; m = tags.exec(text)) {
    const [, end, tag, attributes, empty] = m;
    if (end) close(tag!, text.slice(from, m.index));
    else {
      open(tag!, (name) => { const a = new RegExp(`(?:^|\\s)(?:[\\w.-]+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes!); return a ? plain(a[1] ?? a[2] ?? '') : undefined; });
      if (empty) close(tag!, '');
    }
    from = tags.lastIndex;
  }
}

/** Every sheet as rows of text. Numbers come back as written, so 12.50 typed into a text cell stays 12.50. */
export function readExcel(file: Uint8Array): Map<string, string[][]> {
  let size = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(file, { filter: (f) => { if (!/\.(xml|rels)$/.test(f.name)) return false; size += f.originalSize; if (size > MOST) throw new UnreadableFile('This file is too large to restore'); return true; } });
  } catch (error) {
    throw error instanceof UnreadableFile ? error : new UnreadableFile('This is not an Excel file (.xlsx), or it is damaged');
  }
  const part = (name: string) => { const data = files[name]; if (!data) throw new UnreadableFile('This is not an Excel file (.xlsx), or it is damaged'); return strFromU8(data); };
  const targets = new Map<string, string>();
  walk(part('xl/_rels/workbook.xml.rels'), (tag, a) => { if (tag === 'Relationship') { const t = a('Target')!; targets.set(a('Id')!, t.startsWith('/') ? t.slice(1) : `xl/${t}`); } }, () => {});
  const shared: string[] = [];
  const strings = [...targets.values()].find((t) => t.endsWith('sharedStrings.xml'));
  if (strings && files[strings]) {
    let text = '', phonetic = false;
    walk(part(strings), (tag) => { if (tag === 'si') text = ''; if (tag === 'rPh') phonetic = true; }, (tag, inside) => {
      if (tag === 't' && !phonetic) text += plain(inside);
      if (tag === 'rPh') phonetic = false;
      if (tag === 'si') shared.push(unescape(text));
    });
  }
  const result = new Map<string, string[][]>();
  walk(part('xl/workbook.xml'), (tag, a) => {
    if (tag !== 'sheet') return;
    const target = targets.get(a('id') ?? '');
    if (!target?.includes('worksheets/')) return;
    const rows: string[][] = [];
    let row: string[] = [], y = 0, x = 0, type = '', value = '', phonetic = false;
    walk(part(target), (t, at) => {
      if (t === 'row') { y = Number(at('r') ?? y + 1); row = []; x = 0; if (y > 1_048_576) throw new UnreadableFile('This file is damaged'); }
      if (t === 'c') {
        const column = /^[A-Z]{1,3}/.exec(at('r') ?? '')?.[0];
        if (column) x = [...column].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
        type = at('t') ?? 'n'; value = '';
      }
      if (t === 'rPh') phonetic = true;
    }, (t, inside) => {
      if (t === 'v') value = type === 's' ? shared[Number(inside)] ?? '' : type === 'n' ? String(Number(Number(inside).toPrecision(15))) : type === 'b' ? (inside === '1' ? 'Yes' : 'No') : unescape(plain(inside));
      if (t === 't' && !phonetic) value += unescape(plain(inside));
      if (t === 'rPh') phonetic = false;
      if (t === 'c') { row[x] = value; x++; }
      if (t === 'row') rows[y - 1] = Array.from(row, (v) => v ?? '');
    });
    result.set(a('name')!, Array.from(rows, (v) => v ?? []));
  }, () => {});
  return result;
}
