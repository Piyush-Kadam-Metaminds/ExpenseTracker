import { Readable } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { ZipFile } from 'yazl';
import { About, Column, Kind, Table, Value, withoutControls } from './report';

/**
 * Writes an Excel workbook: one sheet per table, then one that says what the file covers. Only the
 * parts of the format these reports need. Dates and amounts are real dates and numbers, so they
 * sort, filter and add up; text is always text, so nothing typed into a claim can run as a formula.
 */
export async function toXlsx(tables: Table[], about: About, currency: string): Promise<Buffer> {
  const sheets = [...tables, { title: 'About this file', columns: ABOUT_COLUMNS, rows: about }];
  const numbered = sheets.map((sheet, i) => ({ ...sheet, n: i + 1 }));
  const zip = new ZipFile();
  const add = (path: string, xml: string) => zip.addBuffer(Buffer.from(`${HEAD}${xml}`), path);

  add(
    '[Content_Types].xml',
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${MAIN}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${MAIN}.styles+xml"/>${numbered.map((s) => `<Override PartName="/xl/worksheets/sheet${s.n}.xml" ContentType="${MAIN}.worksheet+xml"/>`).join('')}</Types>`,
  );
  add('_rels/.rels', `<Relationships xmlns="${PACKAGE_RELS}"><Relationship Id="rId1" Type="${OFFICE_RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  add(
    'xl/workbook.xml',
    `<workbook xmlns="${SHEET_ML}" xmlns:r="${OFFICE_RELS}"><sheets>${numbered.map((s) => `<sheet name="${escape(s.title)}" sheetId="${s.n}" r:id="rId${s.n}"/>`).join('')}</sheets></workbook>`,
  );
  add(
    'xl/_rels/workbook.xml.rels',
    `<Relationships xmlns="${PACKAGE_RELS}">${numbered.map((s) => `<Relationship Id="rId${s.n}" Type="${OFFICE_RELS}/worksheet" Target="worksheets/sheet${s.n}.xml"/>`).join('')}<Relationship Id="rId${numbered.length + 1}" Type="${OFFICE_RELS}/styles" Target="styles.xml"/></Relationships>`,
  );
  add('xl/styles.xml', styles(currency));
  for (const s of numbered) {
    const sheet = Readable.from(sheetXml(s), { objectMode: false });
    // yazl does not listen for these, and an unheard error would stop the whole API.
    sheet.on('error', (e) => (zip.outputStream as Readable).destroy(e));
    zip.addReadStream(sheet, `xl/worksheets/sheet${s.n}.xml`);
  }
  zip.end();

  const parts: Buffer[] = [];
  for await (const part of zip.outputStream) parts.push(part as Buffer);
  return Buffer.concat(parts);
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
const SHEET_ML = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const PACKAGE_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const ABOUT_COLUMNS: Column[] = [
  { heading: 'About', kind: 'text', width: 22 },
  { heading: 'This file', kind: 'text', width: 80 },
];
const ROWS_AT_ONCE = 500;

/** Positions in the cellXfs list below. */
const STYLE: Record<Kind | 'heading', number> = { text: 0, heading: 1, date: 2, money: 3, count: 4, percent: 5, hours: 6 };

function styles(currency: string): string {
  // Excel groups digits by thousands unless told otherwise; rupees are grouped in lakhs and crores.
  const money = currency === 'INR' ? '[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00' : '#,##0.00';
  const format = (id: number, extra = '') => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"${extra}/>`;
  return `<styleSheet xmlns="${SHEET_ML}"><numFmts count="3"><numFmt numFmtId="164" formatCode="dd\\-mmm\\-yyyy"/><numFmt numFmtId="165" formatCode="${escape(money)}"/><numFmt numFmtId="166" formatCode="#,##0.0"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>${format(164)}${format(165)}${format(3)}${format(9)}${format(166)}</cellXfs></styleSheet>`;
}

/** Written a few hundred rows at a time, so a large register neither blocks other requests nor sits in memory twice. */
async function* sheetXml({ columns, rows, n }: Table & { n: number }): AsyncGenerator<Buffer> {
  const letters = columns.map((_, i) => columnName(i));
  const last = letters[letters.length - 1];
  const heading = columns.map((c, i) => textCell(`${letters[i]}1`, STYLE.heading, c.heading)).join('');
  yield Buffer.from(
    `${HEAD}<worksheet xmlns="${SHEET_ML}"><sheetViews><sheetView workbookViewId="0"${n === 1 ? ' tabSelected="1"' : ''}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`).join('')}</cols><sheetData><row r="1">${heading}</row>`,
  );
  for (let start = 0; start < rows.length; start += ROWS_AT_ONCE) {
    let xml = '';
    rows.slice(start, start + ROWS_AT_ONCE).forEach((row, i) => {
      const r = start + i + 2;
      xml += `<row r="${r}">${row.map((value, c) => cell(`${letters[c]}${r}`, columns[c].kind, value)).join('')}</row>`;
    });
    yield Buffer.from(xml);
    await setImmediate();
  }
  yield Buffer.from(`</sheetData><autoFilter ref="A1:${last}${rows.length + 1}"/></worksheet>`);
}

function cell(ref: string, kind: Kind, value: Value): string {
  if (value === null || value === '') return '';
  if (kind === 'text') return textCell(ref, STYLE.text, String(value));
  const number = kind === 'date' ? daysSince1900(String(value)) : value;
  return `<c r="${ref}" s="${STYLE[kind]}"><v>${number}</v></c>`;
}

const textCell = (ref: string, style: number, text: string) => `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escape(text)}</t></is></c>`;

/** Excel counts days from here; its 29 February 1900, which never was, only matters before March 1900. */
const daysSince1900 = (date: string) => Math.round((Date.parse(`${date}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000);

function columnName(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : columnName(Math.floor(index / 26) - 1) + columnName(index % 26);
}

const ENTITY: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\r': '&#13;' };
const escape = (text: string) =>
  withoutControls(text)
    // Excel reads _x0041_ as the letter A.
    .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_')
    .replace(/[&<>"\r]/g, (c) => ENTITY[c]);
