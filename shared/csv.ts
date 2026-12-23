/**
 * The one CSV parser for shared code (moved here from shared/hosted/historyImport.ts,
 * which re-exports it) and the one CSV writer (toCsv). Pure; safe for client and server.
 */

const clean = (s: string) => s.replace(/^\uFEFF/, "").trim();

/** Tabs when the first line has a tab and no comma, else commas. */
const separatorOf = (src: string): string => { const first = src.split(/\r?\n/, 1)[0] ?? ""; return first.includes("\t") && !first.includes(",") ? "\t" : ","; };

/** RFC 4180-ish: quoted fields, doubled quotes, newlines inside quotes, CRLF or LF, separated by commas or tabs, or by `separator` when the caller knows it. */
export function parseCsv(text: string, separator?: string): string[][] {
  const rows: string[][] = [];
  const src = clean(text);
  const sep = separator ?? separatorOf(src);
  let row: string[] = [], field = "", q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && src[i + 1] === "\n") i++; row.push(field); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}


export type CsvCell = string | number | null | undefined;

// A text cell starting with one of these runs as a formula when the file is
// opened in Excel or Sheets (CSV injection). Plain numbers like "-3.5" are safe.
const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?%?$/i;

function escapeCell(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  let s = String(value);
  // Neutralize a would-be formula with a leading apostrophe, which shows as text.
  if (typeof value === "string" && FORMULA_START.test(s) && !PLAIN_NUMBER.test(s)) s = `'${s}`;
  // Quote any cell containing a comma, quote, or newline; double up inner quotes.
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The one CSV writer: header row plus rows, CRLF line ends, Excel/Sheets safe. */
export function toCsv(headers: string[], rows: CsvCell[][]): string {
  return [headers, ...rows].map((r) => r.map(escapeCell).join(",")).join("\r\n");
}

/** The same parse keyed by the header row: one record per data row, missing trailing fields as "". */
export function parseCsvRecords(text: string): Record<string, string>[] {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const rec: Record<string, string> = {};
    header.forEach((h, i) => { rec[h] = r[i] ?? ""; });
    return rec;
  });
}
