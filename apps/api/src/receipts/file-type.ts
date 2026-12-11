/**
 * Identifies an upload from its first bytes. The browser-supplied name and MIME type are not
 * trusted: the stored and served type comes from here.
 */
export type ReceiptMime = 'image/jpeg' | 'image/png' | 'image/heic' | 'application/pdf';

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);

export function sniffReceiptType(buf: Buffer): ReceiptMime | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf.length >= 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp') {
    if (HEIC_BRANDS.has(buf.subarray(8, 12).toString('latin1'))) return 'image/heic';
  }
  return null;
}

/** Keeps a display name safe for headers and the UI: no path, no control characters, bounded length. */
export function cleanFileName(name: string | undefined, mime: ReceiptMime): string {
  const base = (name ?? '').split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f"<>]/g, '').trim().slice(0, 200);
  if (cleaned) return cleaned;
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'application/pdf': 'pdf' }[mime];
  return `receipt.${ext}`;
}
