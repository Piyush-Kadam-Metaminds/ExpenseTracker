import { inflateRawSync } from 'node:zlib';

/** The files inside a zip, read by its table of contents. */
function unzip(zip: Buffer): Map<string, string> {
  const files = new Map<string, string>();
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const [size, name, extra, comment, local] = [zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32), zip.readUInt32LE(at + 42)];
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    files.set(zip.toString('utf8', at + 46, at + 46 + name), inflateRawSync(zip.subarray(start, start + size)).toString('utf8'));
    at += 46 + name + extra + comment;
  }
  return files;
}

const plain = (xml: string) => xml.replace(/&#13;/g, '\r').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/_x005F_/g, '_');

/** Each sheet as rows of "kind:value", where the kind is t for text and n2, n3… for numbers with that style. */
export function sheets(file: Buffer): Record<string, Record<string, string>[]> {
  const files = unzip(file);
  const names = [...files.get('xl/workbook.xml')!.matchAll(/<sheet name="([^"]*)"/g)].map((m) => plain(m[1]));
  return Object.fromEntries(
    names.map((name, i) => {
      const xml = files.get(`xl/worksheets/sheet${i + 1}.xml`)!;
      const rows = [...xml.matchAll(/<row r="\d+">(.*?)<\/row>/gs)].map((row) =>
        Object.fromEntries([...row[1].matchAll(/<c r="([A-Z]+)\d+" s="(\d)"(?: t="inlineStr")?>(?:<is><t xml:space="preserve">(.*?)<\/t><\/is>|<v>(.*?)<\/v>)<\/c>/gs)].map((c) => [c[1], c[3] !== undefined ? `t:${plain(c[3])}` : `n${c[2]}:${c[4]}`])),
      );
      const headings = rows[0];
      return [name, rows.slice(1).map((r) => Object.fromEntries(Object.entries(r).map(([column, value]) => [headings[column].slice(2), value])))];
    }),
  );
}
