import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import { withoutControls } from './report';

/** Beside src/ and dist/ alike. */
const FONTS = join(__dirname, '../../assets/fonts');
const SCRIPTS = ['Devanagari', 'Bengali', 'Gujarati', 'Gurmukhi', 'Kannada', 'Malayalam', 'Oriya', 'Tamil', 'Telugu'] as const;
type Script = (typeof SCRIPTS)[number];
/** The full stops । and ॥ belong to no single script in Unicode; the Devanagari font has them. */
const SCRIPT_OF = SCRIPTS.map((s): [Script, RegExp] => [s, new RegExp(s === 'Devanagari' ? '[\\p{Script=Devanagari}\u0964\u0965]' : `\\p{Script=${s}}`, 'u')]);

/** Read once, on the first PDF. */
const files = new Map<string, Buffer>();
function font(name: string): Buffer {
  let file = files.get(name);
  if (!file) files.set(name, (file = readFileSync(join(FONTS, `${name}.ttf`))));
  return file;
}

export interface Style {
  size: number;
  bold?: boolean;
  color?: string;
}

interface Run {
  font: string;
  text: string;
}

/**
 * Text for a PDF: picks a font that has each letter, and breaks lines. pdfkit does both for one
 * font only, and no one font has Latin letters, the rupee sign and the Indian scripts.
 */
export class PdfText {
  private readonly widths = new Map<string, number>();
  private readonly known = new Set<string>();

  constructor(private readonly doc: PDFKit.PDFDocument) {}

  /** Lines no wider than `width`. A word that is too long by itself is broken. */
  wrap(text: string, width: number, style: Style): string[] {
    const space = this.width(' ', style);
    const lines: string[] = [];
    let line = '';
    let used = 0;
    const end = () => {
      if (line) lines.push(line);
      line = '';
      used = 0;
    };
    for (const word of withoutControls(text).split(/\s+/).filter(Boolean)) {
      const size = this.width(word, style);
      if (line && used + space + size > width) end();
      if (size <= width) {
        used += (line ? space : 0) + size;
        line += (line ? ' ' : '') + word;
        continue;
      }
      for (const { segment } of LETTERS.segment(word)) {
        const letter = this.width(segment, style);
        if (line && used + letter > width) end();
        line += segment;
        used += letter;
      }
    }
    end();
    return lines;
  }

  width(text: string, style: Style): number {
    return runs(text, style).reduce((sum, run) => sum + this.runWidth(run, style), 0);
  }

  /** One line, as it is. `right` is the right edge to line up with, in place of `x`. */
  line(text: string, at: { x: number; y: number } | { right: number; y: number }, style: Style): void {
    let x = 'x' in at ? at.x : at.right - this.width(text, style);
    for (const run of runs(text, style)) {
      // The fonts differ in height, so they are lined up by the line they stand on.
      this.use(run.font, style)
        .fillColor(style.color ?? '#0f172a')
        .text(run.text, x, at.y + style.size * ASCENT, { lineBreak: false, baseline: 'alphabetic' });
      x += this.runWidth(run, style);
    }
  }

  private runWidth(run: Run, style: Style): number {
    const key = `${run.font} ${style.size} ${run.text}`;
    let width = this.widths.get(key);
    if (width === undefined) {
      width = this.use(run.font, style).widthOfString(run.text);
      // Names repeat; a long register would otherwise keep everything it ever measured.
      if (this.widths.size > 20_000) this.widths.clear();
      this.widths.set(key, width);
    }
    return width;
  }

  private use(name: string, style: Style): PDFKit.PDFDocument {
    if (!this.known.has(name)) {
      this.doc.registerFont(name, font(name));
      this.known.add(name);
    }
    return this.doc.font(name).fontSize(style.size);
  }
}

/** Of Noto Sans, as a share of the letter size. */
const ASCENT = 1.069;
const LETTERS = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** The text cut where the font has to change. */
export function runs(text: string, style: Style): Run[] {
  const latin = style.bold ? 'NotoSans-SemiBold' : 'NotoSans-Regular';
  // Nearly everything.
  if (/^[ -ɏ‐-…₹]*$/.test(text)) return text ? [{ font: latin, text }] : [];
  const found: Run[] = [];
  for (const { segment } of LETTERS.segment(text)) {
    const script = SCRIPT_OF.find(([, pattern]) => pattern.test(segment))?.[0];
    const name = script ? `NotoSans${script}-Regular` : latin;
    const last = found.at(-1);
    if (last?.font === name) last.text += segment;
    else found.push({ font: name, text: segment });
  }
  return found;
}

export function newPdf(title: string, layout: 'portrait' | 'landscape'): PDFKit.PDFDocument {
  return new PDFDocument({
    size: 'A4',
    layout,
    margin: 0,
    // Page numbers need the number of pages, known only at the end.
    bufferPages: true,
    autoFirstPage: false,
    lang: 'en-IN',
    displayTitle: true,
    info: { Title: title, Creator: 'IT Expense Tracker', Producer: 'IT Expense Tracker' },
  });
}

export async function finish(doc: PDFKit.PDFDocument): Promise<Buffer> {
  doc.end();
  const parts: Buffer[] = [];
  for await (const part of doc) parts.push(part as Buffer);
  return Buffer.concat(parts);
}
