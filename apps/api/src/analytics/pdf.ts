import { setImmediate } from 'node:timers/promises';
import { finish, newPdf, PdfText, Style } from './pdf-text';
import { About, dayText, Kind, moneyText, Table, Value } from './report';

const MARGIN = 40;
const FOOTER = 34;
const SOFT = '#475569';
const RULE = '#e2e8f0';
const BAR = '#0d9488';
const ROWS_AT_ONCE = 20;

interface Page {
  doc: PDFKit.PDFDocument;
  text: PdfText;
  width: number;
  /** Where the footer starts. */
  bottom: number;
  y: number;
}

function open(title: string, layout: 'portrait' | 'landscape'): Page {
  const doc = newPdf(title, layout);
  doc.addPage();
  return { doc, text: new PdfText(doc), width: doc.page.width - 2 * MARGIN, bottom: doc.page.height - FOOTER, y: MARGIN };
}

function nextPage(p: Page) {
  p.doc.addPage();
  p.y = MARGIN;
}

function paragraph(p: Page, text: string, style: Style, width = p.width, x = MARGIN) {
  for (const line of p.text.wrap(text, width, style)) {
    p.text.line(line, { x, y: p.y }, style);
    p.y += style.size * 1.4;
  }
}

function cover(p: Page, company: string, title: string, about: About) {
  paragraph(p, company, { size: 10, color: SOFT });
  paragraph(p, title, { size: 18, bold: true });
  p.y += 4;
  for (const [label, value] of about) {
    const at = p.y;
    p.text.line(label, { x: MARGIN, y: at }, { size: 8.5, color: SOFT });
    paragraph(p, value.trim() || '(blank)', { size: 8.5 }, p.width - 90, MARGIN + 90);
  }
  p.y += 14;
}

async function close(p: Page, company: string, title: string): Promise<Buffer> {
  const { count } = p.doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    p.doc.switchToPage(i);
    const y = p.bottom + 8;
    const style = { size: 7.5, color: SOFT };
    p.text.line(p.text.wrap(`${company} · ${title}`, p.width - 90, style)[0] ?? '', { x: MARGIN, y }, style);
    p.text.line(`Page ${i + 1} of ${count}`, { right: MARGIN + p.width, y }, style);
  }
  return finish(p.doc);
}

const isNumber = (kind: Kind) => kind !== 'text' && kind !== 'date';

function shown(kind: Kind, value: Value, currency: string): string {
  if (value === null) return '';
  if (kind === 'date') return dayText(String(value));
  if (kind === 'money') return moneyText(value, currency);
  if (kind === 'count') return Number(value).toLocaleString('en-IN');
  if (kind === 'percent') return `${Math.round(Number(value) * 100).toLocaleString('en-IN')}%`;
  return String(value);
}

/** A table that goes on over as many pages as it needs, with its headings on each. Nothing is cut short. */
async function drawTable(p: Page, table: Table, currency: string) {
  const size = 7.5;
  const pad = 4;
  const lineHeight = size * 1.35;
  const all = table.columns.reduce((sum, c) => sum + c.width, 0);
  let left = MARGIN;
  const columns = table.columns.map((c) => {
    const width = (c.width / all) * p.width;
    const column = { ...c, x: left + pad, right: left + width - pad, inner: width - 2 * pad };
    left += width;
    return column;
  });
  const draw = (lines: string[][], style: Style, fill?: string) => {
    const height = Math.max(1, ...lines.map((l) => l.length)) * lineHeight + 2 * pad;
    if (fill) p.doc.rect(MARGIN, p.y, p.width, height).fill(fill);
    lines.forEach((cell, c) =>
      cell.forEach((line, i) => {
        const y = p.y + pad + i * lineHeight;
        p.text.line(line, isNumber(columns[c].kind) ? { right: columns[c].right, y } : { x: columns[c].x, y }, style);
      }),
    );
    p.y += height;
    p.doc.moveTo(MARGIN, p.y).lineTo(MARGIN + p.width, p.y).lineWidth(0.5).strokeColor(RULE).stroke();
  };
  const bold = { size, bold: true };
  const heading = () => draw(columns.map((c) => p.text.wrap(c.heading, c.inner, bold)), bold, '#f1f5f9');

  heading();
  for (let r = 0; r < table.rows.length; r++) {
    const lines = table.rows[r].map((value, c) => p.text.wrap(shown(columns[c].kind, value, currency), columns[c].inner, { size }));
    const height = Math.max(1, ...lines.map((l) => l.length)) * lineHeight + 2 * pad;
    if (p.y + height > p.bottom) {
      nextPage(p);
      heading();
    }
    draw(lines, { size });
    // Other requests get a turn.
    if (r % ROWS_AT_ONCE === ROWS_AT_ONCE - 1) await setImmediate();
  }
}

export async function registerPdf(company: string, title: string, about: About, table: Table, currency: string): Promise<Buffer> {
  const p = open(`${title} – ${company}`, 'landscape');
  cover(p, company, title, about);
  if (table.rows.length > 0) await drawTable(p, table, currency);
  else paragraph(p, 'No claims.', { size: 10 });
  return close(p, company, title);
}

export interface Bars {
  title: string;
  total: string;
  /** `plain` ones have no bar: claims with no project, for example, can dwarf the rest. */
  bars: { name: string; amount: number; plain?: boolean }[];
  /** Everything below the bars. It has no bar: next to them it would look like one large item. */
  rest?: { name: string; amount: number };
}

export interface SummaryPdf {
  figures: { label: string; value: string; note: string }[];
  overTime: { title: string; points: { name: string; amount: number }[] };
  sections: Bars[];
  budgets?: Table;
}

export async function summaryPdf(company: string, title: string, about: About, s: SummaryPdf, currency: string): Promise<Buffer> {
  const p = open(`${title} – ${company}`, 'portrait');
  cover(p, company, title, about);

  const gap = 18;
  const half = (p.width - gap) / 2;
  let bottom = p.y;
  s.figures.forEach((f, i) => {
    const x = MARGIN + (i % 2) * (half + gap);
    if (i % 2 === 0) p.y = bottom;
    const top = p.y;
    paragraph(p, f.label, { size: 8.5, color: SOFT }, half, x);
    paragraph(p, f.value, { size: 15, bold: true }, half, x);
    paragraph(p, f.note, { size: 7.5, color: SOFT }, half, x);
    bottom = Math.max(bottom, p.y + 10);
    p.y = top;
  });
  p.y = bottom + 6;

  if (s.overTime.points.some((point) => point.amount > 0)) drawOverTime(p, s.overTime, currency);

  for (let i = 0; i < s.sections.length; i += 2) {
    const pair = s.sections.slice(i, i + 2);
    const height = Math.max(...pair.map((section) => barsHeight(p, section, half)));
    if (p.y + height > p.bottom) nextPage(p);
    pair.forEach((section, k) => drawBars(p, section, currency, MARGIN + k * (half + gap), half));
    p.y += height;
  }

  if (s.budgets) {
    if (p.y + 90 > p.bottom) nextPage(p);
    paragraph(p, s.budgets.title, { size: 11, bold: true });
    if (s.budgets.note) paragraph(p, s.budgets.note, { size: 7.5, color: SOFT });
    p.y += 4;
    await drawTable(p, s.budgets, currency);
  }
  return close(p, company, title);
}

function drawOverTime(p: Page, { title, points }: SummaryPdf['overTime'], currency: string) {
  const height = 120;
  const axis = 58;
  paragraph(p, title, { size: 11, bold: true });
  p.y += 8;
  const top = roundUp(Math.max(...points.map((point) => point.amount)));
  const small = { size: 7, color: SOFT };
  const [x0, y0, width] = [MARGIN + axis, p.y, p.width - axis];
  for (const part of [0, 0.5, 1]) {
    const y = y0 + height * (1 - part);
    p.doc.moveTo(x0, y).lineTo(x0 + width, y).lineWidth(0.5).strokeColor(RULE).stroke();
    p.text.line(shortMoney(top * part, currency), { right: x0 - 6, y: y - 5 }, small);
  }
  const slot = width / points.length;
  const bar = Math.min(26, Math.max(1, slot - 2));
  const widest = Math.max(...points.map((point) => p.text.width(point.name, small))) + 8;
  const every = Math.max(1, Math.ceil(widest / slot));
  points.forEach((point, i) => {
    const x = x0 + i * slot;
    const h = (point.amount / top) * height;
    if (h > 0) p.doc.rect(x + (slot - bar) / 2, y0 + height - Math.max(h, 0.75), bar, Math.max(h, 0.75)).fill(BAR);
    if (i % every === 0) {
      const middle = x + slot / 2 - p.text.width(point.name, small) / 2;
      p.text.line(point.name, { x: Math.min(middle, x0 + width - p.text.width(point.name, small)), y: y0 + height + 4 }, small);
    }
  });
  p.y = y0 + height + 28;
}

const NAME: Style = { size: 8 };
const BAR_ROW = 9;
/** So that ten bars always fit on a page. The registers and the Excel file have the whole name. */
const MAX_NAME_LINES = 4;
function named(p: Page, name: string, width: number): string[] {
  const lines = p.text.wrap(name, width * 0.58, NAME);
  return lines.length <= MAX_NAME_LINES ? lines : [...lines.slice(0, MAX_NAME_LINES - 1), `${lines[MAX_NAME_LINES - 1]}…`];
}
const rowHeight = (lines: number) => lines * NAME.size * 1.35 + BAR_ROW;
const barsHeight = (p: Page, s: Bars, width: number) => 24 + s.bars.reduce((sum, b) => sum + rowHeight(named(p, b.name, width).length), 0) + (s.rest ? rowHeight(1) : 0) + 14;

/** Names and amounts above each bar, so no bar depends on its colour or length alone. Leaves p.y as it was. */
function drawBars(p: Page, section: Bars, currency: string, x: number, width: number) {
  let { y } = p;
  p.text.line(section.title, { x, y }, { size: 11, bold: true });
  p.text.line(section.total, { right: x + width, y: y + 2 }, { size: 8, color: SOFT });
  y += 24;
  const most = Math.max(...section.bars.filter((b) => !b.plain).map((b) => b.amount), 1);
  for (const b of section.bars) {
    const lines = named(p, b.name, width);
    lines.forEach((line, i) => p.text.line(line, { x, y: y + i * NAME.size * 1.35 }, NAME));
    p.text.line(moneyText(b.amount, currency), { right: x + width, y }, NAME);
    const under = y + lines.length * NAME.size * 1.35 + 1;
    if (!b.plain) p.doc.rect(x, under, width, 3).fill(RULE);
    if (!b.plain && b.amount > 0) p.doc.rect(x, under, Math.max((b.amount / most) * width, 0.75), 3).fill(BAR);
    y += rowHeight(lines.length);
  }
  if (section.rest) {
    const soft = { ...NAME, color: SOFT };
    p.text.line(section.rest.name, { x, y }, soft);
    p.text.line(moneyText(section.rest.amount, currency), { right: x + width, y }, soft);
  }
}

function roundUp(max: number): number {
  const size = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 4, 5, 10].map((n) => n * size).find((n) => n >= max) ?? max;
}

/** The same short amounts as the charts on the page: ₹50K, ₹12L, ₹3Cr. */
function shortMoney(amount: number, currency: string): string {
  if (currency !== 'INR') return new Intl.NumberFormat('en', { style: 'currency', currency, notation: 'compact' }).format(amount);
  const [size, unit] = amount >= 1e7 ? [1e7, 'Cr'] : amount >= 1e5 ? [1e5, 'L'] : amount >= 1e4 ? [1e3, 'K'] : [1, ''];
  return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(amount / size)}${unit}`;
}

