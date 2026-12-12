/**
 * A spreadsheet-safe CSV file. Cells that a spreadsheet would run as a formula get a leading
 * apostrophe, and the byte order mark makes Excel read the text as UTF-8.
 */
export function toCsv(headings: string[], rows: (string | number | null)[][]): string {
  const cell = (value: string | number | null) => {
    if (value === null) return '';
    let text = String(value);
    if (typeof value === 'string' && /^\s*[=+\-@]|^[\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return `\uFEFF${[headings, ...rows].map((r) => `${r.map(cell).join(',')}\r\n`).join('')}`;
}
