/**
 * CSV and flat rows (dynasty build plan 7.4). Pure: RFC 4180 quoting with
 * CRLF line ends, a flattener that turns nested records into dotted columns
 * so any dataset exports without a hand-written column list, and the
 * dataset registry the exports panel and the read API share.
 */
export type Cell = string | number | boolean | null | undefined;

export function csvCell(v: Cell): string {
  if (v == null) return "";
  const raw = typeof v === "boolean" ? (v ? "true" : "false") : String(v);
  // A text cell a spreadsheet would run as a formula (=, +, -, @, a tab or a return first) gets a leading apostrophe, so a
  // team name or a note a member typed opens as text. A number, negative or not, stays a number.
  const s = typeof v === "string" && /^[=+\-@\t\r]/.test(raw) && !/^[-+]?\d+(\.\d+)?$/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(columns: string[], rows: Cell[][]): string {
  const lines = [columns.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))];
  return `${lines.join("\r\n")}\r\n`;
}

const isPlain = (v: any) => v != null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date);

/** Nested records become dotted keys; arrays of primitives join with "/"; anything else is JSON. */
export function flattenRecord(obj: Record<string, any>, prefix = "", out: Record<string, Cell> = {}, depth = 0): Record<string, Cell> {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v instanceof Date) out[key] = v.toISOString();
    else if (isPlain(v) && depth < 3) flattenRecord(v, key, out, depth + 1);
    else if (Array.isArray(v)) out[key] = v.every((x) => x == null || ["string", "number", "boolean"].includes(typeof x)) ? v.map((x) => (x == null ? "" : String(x))).join("/") : JSON.stringify(v);
    else if (v == null || ["string", "number", "boolean"].includes(typeof v)) out[key] = v as Cell;
    else out[key] = JSON.stringify(v);
  }
  return out;
}

/** Columns in first-seen order across every row, then the rows as cells. */
export function tabulate(records: Record<string, any>[], lead: string[] = []): { columns: string[]; rows: Cell[][] } {
  const flat = records.map((r) => flattenRecord(r));
  const columns: string[] = [...lead];
  for (const f of flat) for (const k of Object.keys(f)) if (!columns.includes(k)) columns.push(k);
  return { columns, rows: flat.map((f) => columns.map((c) => f[c])) };
}

export const EXPORT_DATASETS = ["standings", "rosters", "transactions", "draft", "salaries", "picks", "schedule", "history"] as const;
export type ExportDataset = typeof EXPORT_DATASETS[number];
export const EXPORT_LABELS: Record<ExportDataset, string> = {
  standings: "Standings", rosters: "Rosters", transactions: "Transactions", draft: "Draft results",
  salaries: "Salaries", picks: "Draft pick ownership", schedule: "Schedule and results", history: "Season history",
};
export function isExportDataset(v: unknown): v is ExportDataset { return typeof v === "string" && (EXPORT_DATASETS as readonly string[]).includes(v); }

export function exportFilename(leagueName: string, dataset: string, season: number | string): string {
  const slug = String(leagueName ?? "league").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "league";
  return `${slug}-${season}-${dataset}.csv`;
}
