// CSV files for Excel in French: ";" between cells, a comma for decimals, UTF-8 with a BOM, CRLF lines.
// Plain backend module (not callable from the browser).

// Customers type free text (names, notes). A cell that starts with = + - or @ runs as a formula when the
// file is opened in Excel, so such a cell gets a quote in front. A plain phone number is left alone.
const LOOKS_LIKE_FORMULA = /^[=+\-@\t\r]/;
const PHONE_OR_NUMBER = /^[+-]?[\d\s.,()-]+$/;

export function csvCell(value) {
  let text;
  if (value === undefined || value === null) {
    text = '';
  } else if (typeof value === 'number') {
    text = String(value).replace('.', ',');
  } else {
    text = String(value);
  }
  if (LOOKS_LIKE_FORMULA.test(text) && !PHONE_OR_NUMBER.test(text)) {
    text = `'${text}`;
  }
  return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header, rows) {
  return `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n')}\r\n`;
}
