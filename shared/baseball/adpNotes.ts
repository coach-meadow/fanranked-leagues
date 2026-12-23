/**
 * The ADP scrapers' notes format on ranking_entries (NFBC, CBS, Fantrax, ESPN):
 *   NFBC: "ADP: 1.32 (1-3) [2026-03-23 to 2026-03-29] picks 11"   (earliest-latest pick, window, drafts he went in)
 *   CBS:  "ADP: 100.0 (88-112)"                                    (Avg Pos, Hi/Lo)
 *   ESPN: "ADP: 100.0"
 * Older rows carry no "picks" (and CBS no range); both read as null.
 * Read by the mock draft ADP board (server/baseball/adpService.ts), the 2027 ADP page
 * (server/baseball/adpPageBoard.ts) and the historical archive snapshots (server/archive/tracking.ts).
 */

export interface AdpNote {
  adp: number;
  min: number | null;
  max: number | null;
  /** How many drafts he went in (NFBC only). */
  picks: number | null;
}

/** "ADP: 12.4 (3-27) [window] picks 9" -> { adp: 12.4, min: 3, max: 27, picks: 9 } */
export function parseAdpNotes(notes: string | null): AdpNote | null {
  if (!notes) return null;
  const m = /ADP:\s*([\d.]+)(?:\s*\((\d+)-(\d+)\))?/.exec(notes);
  if (!m) return null;
  const adp = Number(m[1]);
  if (!Number.isFinite(adp)) return null;
  const picks = /\bpicks\s+(\d+)/.exec(notes);
  return {
    adp,
    min: m[2] != null ? Number(m[2]) : null,
    max: m[3] != null ? Number(m[3]) : null,
    picks: picks ? Number(picks[1]) : null,
  };
}
