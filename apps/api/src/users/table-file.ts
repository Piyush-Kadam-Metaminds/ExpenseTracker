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
/** Cells further to the right are left out. */
const MAX_COLUMNS = 50;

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

/** One line of text: spaces of every kind become one plain space, and characters nobody can see or that reorder text go. */
const tidy = (cell: string) =>
  cell
    .replace(/\s+/g, ' ')
    .replace(/[\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu, '')
    .trim();

function keep(rows: FileRow[], row: number, cells: string[], maxRows: number): void {
  const tidied = Array.from(cells, (cell) => tidy(cell ?? ''));
  if (tidied.every((cell) => cell === '')) return;
  if (rows.length === maxRows) throw tooLong(maxRows);
  rows.push({ row, cells: tidied });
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
  const separator = separatorOf(text);
  const rows: FileRow[] = [];
  let cells: string[] = [];
  let cell = '';
  let quotedSince = 0;
  let line = 1;
  let row = 1;
  const endRow = () => {
    if (cells.length < MAX_COLUMNS) cells.push(cell);
    keep(rows, row++, cells, maxRows);
    cells = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    // A line ends with \n, \r\n or, from old Macs, \r.
    const newline = c === '\n' || (c === '\r' && text[i + 1] !== '\n');
    if (newline) line++;
    if (quotedSince) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quotedSince = 0;
    } else if (c === '"' && cell.trim() === '') {
      cell = '';
      quotedSince = line;
    } else if (c === separator) {
      if (cells.length < MAX_COLUMNS) cells.push(cell);
      cell = '';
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
  const heading = (/^.*\S.*$/m.exec(text)?.[0] ?? '').replace(/"[^"]*"/g, '');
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
    return sheetRows(sheet, sharedTexts((await unpack('xl/sharedStrings.xml')) ?? ''), maxRows);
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
  return texts.map(unescape);
}

/** Excel writes characters that XML cannot hold as _x000D_. */
const unescape = (text: string) => text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

function sheetRows(xml: string, shared: string[], maxRows: number): FileRow[] {
  const rows: FileRow[] = [];
  let row = 0;
  let column = -1;
  let cells: string[] = [];
  let type = '';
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
      else if (name === 'c' && column >= 0 && column < MAX_COLUMNS) cells[column] = cellText(type, value, shared);
      else if (name === 'row') keep(rows, row, cells, maxRows);
    },
  });
  return rows;
}

function cellText(type: string, value: string, shared: string[]): string {
  if (type === 's') return shared[Number(value)] ?? '';
  // A long number may be written as 1.2E+7.
  if (type === 'n') return value === '' ? '' : String(Number(value));
  return type === 'inlineStr' || type === 'str' ? unescape(value) : value;
}

/** "C12" is in column 2, counted from 0. */
function columnOf(cell: string): number {
  const letters = /^[A-Z]+/.exec(cell)?.[0] ?? '';
  return [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}
