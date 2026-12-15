import { SaxesParser } from 'saxes';
import { posix } from 'node:path';
import { fromBufferPromise, type Entry, type ZipFile } from 'yauzl';

/** A row of an uploaded list. `row` is its number when the file is opened in Excel, also for a CSV. */
export interface FileRow {
  row: number;
  cells: string[];
}

/** The file cannot be read; the message tells the person why, and what to do. */
export class UnreadableFile extends Error {}

/** What an Excel file may grow to when unpacked, so a small file cannot fill the memory. */
const MAX_UNPACKED_BYTES = 20 * 1024 * 1024;
/** Exports of HR systems can be wide. A heading further to the right is refused rather than left out. */
const MAX_COLUMNS = 500;
/**
 * No column we read may be this long. Longer text is cut before anything else is done with it: thousands
 * of cells of an Excel file can point to the same long text.
 */
export const MAX_CELL = 500;

/** Reads the rows that have something in them, from a CSV file or the first sheet of an Excel file. */
export async function readTable(file: Buffer, maxRows: number): Promise<FileRow[]> {
  if (file.length === 0) throw new UnreadableFile('The file is empty.');
  if (startsWith(file, [0xd0, 0xcf, 0x11, 0xe0])) {
    throw new UnreadableFile('This is an Excel file from before 2007, or one with a password. Save it as an .xlsx file without a password, or as CSV.');
  }
  const rows = startsWith(file, [0x50, 0x4b, 0x03, 0x04]) ? await readExcel(file, maxRows) : readCsv(decode(file), maxRows);
  if (rows.length === 0) throw new UnreadableFile('The file is empty.');
  return rows;
}

const startsWith = (file: Buffer, bytes: number[]) => bytes.every((b, i) => file[i] === b);
const tooLong = (maxRows: number) =>
  new UnreadableFile(`The file has more than ${(maxRows - 1).toLocaleString('en')} rows below the headings. Split it into several files.`);

/**
 * One line of text: spaces of every kind become one plain space, and characters nobody can see or that reorder
 * text go. A longer cell keeps one character past MAX_CELL, so that whoever reads it can tell it was cut.
 */
const tidy = (cell: string) =>
  cell
    .slice(0, MAX_CELL * 4)
    .replace(/\s+/g, ' ')
    .replace(/[\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu, '')
    .trim()
    .slice(0, MAX_CELL + 1);

function keep(rows: FileRow[], row: number, cells: string[], maxRows: number): void {
  if (cells.every((cell) => !cell)) return;
  if (rows.length === maxRows) throw tooLong(maxRows);
  rows.push({ row, cells: Array.from(cells, (cell) => cell ?? '') });
}

/** Adds a tidied cell. The first row with something in it holds the headings. */
function put(rows: FileRow[], cells: string[], column: number, cell: string): void {
  if (column < MAX_COLUMNS) cells[column] = cell;
  else if (cell && rows.length === 0) throw new UnreadableFile(`The file has more than ${MAX_COLUMNS} columns. Remove the ones that are not needed.`);
}

// ---- CSV ----

/** UTF-8, the UTF-16 of Excel's "Unicode text", or else the Windows alphabet that Excel uses for plain "CSV". */
function decode(file: Buffer): string {
  const utf16 = startsWith(file, [0xff, 0xfe]) ? 'utf-16le' : startsWith(file, [0xfe, 0xff]) ? 'utf-16be' : null;
  let text: string;
  try {
    text = new TextDecoder(utf16 ?? 'utf-8', { fatal: true }).decode(file);
  } catch {
    text = new TextDecoder('windows-1252').decode(file);
  }
  // Text has none of these, and the database refuses the first.
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x08\x0e-\x1f]/.test(text)) throw new UnreadableFile('This is not a CSV or Excel file.');
  return text;
}

function readCsv(text: string, maxRows: number): FileRow[] {
  // Some programs name the separator on a line of its own, which Excel does not show as a row.
  const named = /^"?sep=([^\r\n"])"?(?:\r\n|\r|\n)/i.exec(text);
  const separator = named?.[1] ?? separatorOf(text);
  const rows: FileRow[] = [];
  let cells: string[] = [];
  let column = 0;
  let cell = '';
  let quotedSince = 0;
  let line = named ? 2 : 1;
  let row = 1;
  const endCell = () => {
    put(rows, cells, column++, tidy(cell));
    cell = '';
  };
  const endRow = () => {
    endCell();
    keep(rows, row++, cells, maxRows);
    cells = [];
    column = 0;
  };
  for (let i = named?.[0].length ?? 0; i < text.length; i++) {
    const c = text[i];
    // A line ends with \n, \r\n or, from old Macs, \r.
    const newline = c === '\n' || (c === '\r' && text[i + 1] !== '\n');
    if (newline) line++;
    if (quotedSince) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quotedSince = 0;
    } else if (c === '"' && cell.length < MAX_CELL && cell.trim() === '') {
      cell = '';
      quotedSince = line;
    } else if (c === separator) {
      endCell();
    } else if (newline) {
      endRow();
    } else {
      cell += c;
    }
  }
  if (quotedSince) throw new UnreadableFile(`The quote that opens on line ${quotedSince} is never closed.`);
  endRow();
  return rows;
}

/** Excel writes semicolons where the comma is the decimal sign. The first line with text says which it is. */
function separatorOf(text: string): string {
  // Without what is in quotes first, because a heading can have line breaks in it.
  const heading = text.slice(0, 100_000).replace(/"[^"]*"/g, '""').split(/[\r\n]+/).find((l) => l.trim() !== '') ?? '';
  const count = (s: string) => heading.split(s).length;
  return [',', ';', '\t'].reduce((best, s) => (count(s) > count(best) ? s : best));
}

// ---- Excel ----

async function readExcel(file: Buffer, maxRows: number): Promise<FileRow[]> {
  try {
    const zip = await fromBufferPromise(file, { lazyEntries: true });
    const entries = new Map<string, Entry>();
    for await (const entry of zip.eachEntry()) entries.set(entry.fileName.toLowerCase(), entry);
    const unpack = unpacker(zip, entries);

    const workbook = await unpack('xl/workbook.xml');
    if (!workbook) throw new UnreadableFile('This is not a CSV or Excel file.');
    const path = firstSheet(workbook, (await unpack('xl/_rels/workbook.xml.rels')) ?? '');
    const sheet = path && (await unpack(path));
    if (!sheet) throw new UnreadableFile('The Excel file has no sheet with a list in it.');
    const shared = sharedTexts((await unpack('xl/sharedStrings.xml')) ?? '');
    return sheetRows(sheet, shared, paddedFormats((await unpack('xl/styles.xml')) ?? ''), maxRows);
  } catch (e) {
    if (e instanceof UnreadableFile) throw e;
    throw new UnreadableFile('The Excel file is damaged. Open it in Excel and save it again, or save it as CSV.');
  }
}

/** Reads files out of the zip, up to a limit for all of them together. */
function unpacker(zip: ZipFile, entries: Map<string, Entry>) {
  let left = MAX_UNPACKED_BYTES;
  return async (path: string): Promise<string | null> => {
    const entry = entries.get(path.toLowerCase());
    if (!entry) return null;
    const parts: Buffer[] = [];
    for await (const part of await zip.openReadStreamPromise(entry)) {
      left -= (part as Buffer).length;
      if (left < 0) throw new UnreadableFile('The Excel file is too large. Copy the list into a new file without the other sheets, or save it as CSV.');
      parts.push(part as Buffer);
    }
    return new TextDecoder('utf-8').decode(Buffer.concat(parts));
  };
}

interface Tag {
  name: string;
  attributes: Record<string, string>;
}

/** Calls back for each tag and text. Some programs write prefixes such as "x:row", which are left out. */
function walk(xml: string, on: { open?: (tag: Tag) => void; close?: (name: string) => void; text?: (text: string) => void }): void {
  if (!xml) return;
  const parser = new SaxesParser();
  const local = (name: string) => name.slice(name.indexOf(':') + 1);
  parser.on('error', (e) => {
    throw e;
  });
  parser.on('opentag', (tag) => on.open?.({ name: local(tag.name), attributes: tag.attributes }));
  parser.on('closetag', (tag) => on.close?.(local(tag.name)));
  parser.on('text', (text) => on.text?.(text));
  parser.write(xml).close();
}

/** The path of the first sheet that is not hidden. */
function firstSheet(workbook: string, relations: string): string | null {
  let id: string | undefined;
  walk(workbook, {
    open: ({ name, attributes }) => {
      if (name !== 'sheet' || id || (attributes.state ?? 'visible') !== 'visible') return;
      id = Object.entries(attributes).find(([key]) => key.endsWith(':id'))?.[1];
    },
  });
  let target: string | undefined;
  walk(relations, {
    open: ({ name, attributes }) => {
      if (name === 'Relationship' && attributes.Id === id) target = attributes.Target;
    },
  });
  return target ? posix.resolve('/xl', target).slice(1) : null;
}

/** Excel keeps each text once, in a list that cells point into. */
function sharedTexts(xml: string): string[] {
  const texts: string[] = [];
  let reading = false;
  let phonetic = false;
  walk(xml, {
    open: ({ name }) => {
      if (name === 'si') texts.push('');
      if (name === 'rPh') phonetic = true;
      if (name === 't') reading = !phonetic;
    },
    close: (name) => {
      if (name === 'rPh') phonetic = false;
      if (name === 't') reading = false;
    },
    text: (text) => {
      if (reading) texts[texts.length - 1] += text;
    },
  });
  return texts.map((text) => tidy(unescape(text.slice(0, MAX_RAW))));
}

/** Enough of a text for MAX_CELL characters, even when each is written as _x000D_. */
const MAX_RAW = MAX_CELL * 7;

interface Padded {
  prefix: string;
  digits: number;
}

/** The cell styles that show 42 as 00042 or E042, by their number. Codes are often kept like that. */
function paddedFormats(xml: string): Map<number, Padded> {
  const formats = new Map<string, Padded>();
  const styles = new Map<number, Padded>();
  let inCells = false;
  let style = 0;
  walk(xml, {
    open: ({ name, attributes }) => {
      if (name === 'numFmt') {
        const format = /^(?:"([^"]{0,20})")?(0{2,30})$/.exec(attributes.formatCode ?? '') ?? /^"([^"]{1,20})"(0)$/.exec(attributes.formatCode ?? '');
        if (format) formats.set(attributes.numFmtId, { prefix: format[1] ?? '', digits: format[2].length });
      } else if (name === 'cellXfs') {
        inCells = true;
      } else if (name === 'xf' && inCells) {
        const format = formats.get(attributes.numFmtId);
        if (format) styles.set(style, format);
        style++;
      }
    },
    close: (name) => {
      if (name === 'cellXfs') inCells = false;
    },
  });
  return styles;
}

/** Excel writes characters that XML cannot hold as _x000D_. */
const unescape = (text: string) => text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

function sheetRows(xml: string, shared: string[], padded: Map<number, Padded>, maxRows: number): FileRow[] {
  const rows: FileRow[] = [];
  let row = 0;
  let column = -1;
  let cells: string[] = [];
  let type = '';
  let format: Padded | undefined;
  let value = '';
  let reading = false;
  let phonetic = false;
  walk(xml, {
    open: ({ name, attributes }) => {
      if (name === 'row') {
        row = Number(attributes.r) || row + 1;
        column = -1;
        cells = [];
      } else if (name === 'c') {
        column = attributes.r ? columnOf(attributes.r) : column + 1;
        type = attributes.t ?? 'n';
        format = attributes.s ? padded.get(Number(attributes.s)) : undefined;
        value = '';
      } else if (name === 'rPh') {
        phonetic = true;
      } else if (name === 'v' || name === 't') {
        reading = !phonetic;
      }
    },
    text: (text) => {
      if (reading) value += text;
    },
    close: (name) => {
      if (name === 'v' || name === 't') reading = false;
      else if (name === 'rPh') phonetic = false;
      else if (name === 'c' && column >= 0) put(rows, cells, column, cellText(type, value, shared, format));
      else if (name === 'row') keep(rows, row, cells, maxRows);
    },
  });
  return rows;
}

/** Shared texts are tidied already, once for all the cells that point to them. */
function cellText(type: string, value: string, shared: string[], format: Padded | undefined): string {
  if (type === 's') return shared[Number(value)] ?? '';
  // A long number may be written as 1.2E+7.
  if (type === 'n') {
    const plain = value.trim() === '' ? '' : String(Number(value));
    return format && /^\d+$/.test(plain) ? format.prefix + plain.padStart(format.digits, '0') : plain;
  }
  return tidy(type === 'inlineStr' || type === 'str' ? unescape(value.slice(0, MAX_RAW)) : value);
}

/** "C12" is in column 2, counted from 0. */
function columnOf(cell: string): number {
  const letters = /^[A-Z]+/.exec(cell)?.[0] ?? '';
  return [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}
