// Lightweight client-side CSV export. Builds an Excel/Sheets-friendly CSV
// (prefixed with a UTF-8 BOM so accented names render correctly) and triggers a
// browser download — no server round-trip and no dependency. Backs the
// Pro-gated "Export CSV" buttons (see components/export/ProExportButton).

import { saveBlob } from "@/lib/downloadFile";
import { toCsv, type CsvCell } from "@shared/csv";

export { toCsv, type CsvCell };

export function downloadCsv(filename: string, headers: string[], rows: CsvCell[][]): void {
  saveBlob(filename, new Blob(["﻿" + toCsv(headers, rows)], { type: "text/csv;charset=utf-8;" }));
}

/** YYYY-MM-DD stamp for filenames. */
export function dateStamp(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

/** Collapse a markdown blurb to a single tidy spreadsheet cell: drop the most
 *  common markdown noise and flatten newlines so it stays on one row. */
export function flattenNote(blurb: string | null | undefined): string {
  if (!blurb) return "";
  return blurb
    .replace(/[*_`#>]/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // [text](url) -> text
    .replace(/\s*\n+\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}
