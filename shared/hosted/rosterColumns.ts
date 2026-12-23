/**
 * Custom roster columns (Fantrax parity, Sep 26 2026). The commissioner
 * defines a few extra columns for the team roster (settings.roster.columns):
 * text, a number or a date, shown to the whole league or to the commissioner
 * only, and optionally editable by the manager whose roster holds the player.
 * Values live in settings.rosterColumnValues keyed by player, then column, so
 * a note follows the player across teams (a trade or a claim keeps it). No
 * table: the settings jsonb holds both. Pure module shared by server and client.
 */

export type RosterColumnKind = "text" | "number" | "date";
export type RosterColumnVisibility = "league" | "commissioner";
export interface RosterColumn {
  /** Stable id, "c1" to "c99"; values are stored under it. */
  id: string;
  label: string;
  kind: RosterColumnKind;
  visibility: RosterColumnVisibility;
  /** The manager whose roster holds the player may edit the value too. The commissioner always can. */
  managerEdit: boolean;
}
export type RosterColumnValue = string | number;
/** playerId -> columnId -> value. */
export type RosterColumnValues = Record<string, Record<string, RosterColumnValue>>;

export const MAX_ROSTER_COLUMNS = 8;
export const COLUMN_LABEL_MAX = 24;
export const COLUMN_TEXT_MAX = 60;
export const COLUMN_KINDS: RosterColumnKind[] = ["text", "number", "date"];
export const COLUMN_KIND_LABELS: Record<RosterColumnKind, string> = { text: "Text", number: "Number", date: "Date" };
export const COLUMN_VISIBILITY_LABELS: Record<RosterColumnVisibility, string> = { league: "Whole League", commissioner: "Commissioner Only" };

const ID = /^c[1-9]\d?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Why a settings.roster.columns payload is wrong, or null. */
export function validateRosterColumns(v: unknown): string | null {
  if (v == null) return null;
  if (!Array.isArray(v)) return "Roster columns must be a list";
  if (v.length > MAX_ROSTER_COLUMNS) return `A league can add up to ${MAX_ROSTER_COLUMNS} roster columns`;
  const seen = new Set<string>();
  for (const c of v as any[]) {
    if (!c || typeof c !== "object") return "Each roster column must be an object";
    if (!ID.test(String(c.id ?? ""))) return `Roster column ids run c1 to c99 (got ${String(c.id)})`;
    if (seen.has(c.id)) return `Roster column ${c.id} is listed twice`;
    seen.add(c.id);
    const label = String(c.label ?? "").trim();
    if (!label) return `Roster column ${c.id} needs a label`;
    if (label.length > COLUMN_LABEL_MAX) return `Roster column labels run up to ${COLUMN_LABEL_MAX} characters`;
    if (!COLUMN_KINDS.includes(c.kind)) return `Roster column ${c.id} must be text, number or date`;
    if (c.visibility != null && c.visibility !== "league" && c.visibility !== "commissioner") return `Roster column ${c.id} is shown to the whole league or the commissioner only`;
    if (c.managerEdit != null && typeof c.managerEdit !== "boolean") return `Roster column ${c.id}: manager editing is on or off`;
  }
  return null;
}

/** Clean columns: valid ids once each, labels trimmed, defaults filled. Bad entries are dropped. */
export function normalizeRosterColumns(v: unknown): RosterColumn[] {
  if (!Array.isArray(v)) return [];
  const out: RosterColumn[] = [];
  const seen = new Set<string>();
  for (const c of v as any[]) {
    if (!c || !ID.test(String(c.id ?? "")) || seen.has(c.id) || !COLUMN_KINDS.includes(c.kind)) continue;
    const label = String(c.label ?? "").trim().slice(0, COLUMN_LABEL_MAX);
    if (!label) continue;
    seen.add(c.id);
    out.push({ id: c.id, label, kind: c.kind, visibility: c.visibility === "commissioner" ? "commissioner" : "league", managerEdit: c.managerEdit === true });
    if (out.length >= MAX_ROSTER_COLUMNS) break;
  }
  return out;
}

/** The next free id for a new column. */
export function nextColumnId(cols: readonly RosterColumn[]): string {
  for (let i = 1; i < 100; i++) if (!cols.some((c) => c.id === `c${i}`)) return `c${i}`;
  return "c99";
}

/** The columns a viewer sees: league columns for everyone, commissioner columns for the commissioner. */
export function visibleColumns(cols: readonly RosterColumn[], isCommissioner: boolean): RosterColumn[] {
  return cols.filter((c) => c.visibility === "league" || isCommissioner);
}

/** Can this viewer edit this column's value for a player? The commissioner always; the owning manager when the column allows it. */
export function canEditColumn(col: RosterColumn, who: { isCommissioner: boolean; ownsPlayer: boolean }): boolean {
  if (who.isCommissioner) return true;
  return col.managerEdit && col.visibility === "league" && who.ownsPlayer;
}

/**
 * Check and clean one value for a column. Empty (null, undefined, "") clears
 * it. Text is trimmed and capped; a number must be finite; a date is
 * YYYY-MM-DD and a real day.
 */
export function coerceColumnValue(col: Pick<RosterColumn, "kind" | "label">, raw: unknown): { value: RosterColumnValue | null } | { error: string } {
  if (raw == null || (typeof raw === "string" && raw.trim() === "")) return { value: null };
  if (col.kind === "number") {
    const n = typeof raw === "number" ? raw : Number(String(raw).trim().replace(/,/g, ""));
    if (!Number.isFinite(n)) return { error: `${col.label} takes a number` };
    if (Math.abs(n) > 1e9) return { error: `${col.label} is out of range` };
    return { value: n };
  }
  if (col.kind === "date") {
    const s = String(raw).trim();
    if (!DATE.test(s)) return { error: `${col.label} takes a date as YYYY-MM-DD` };
    const d = new Date(`${s}T12:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return { error: `${col.label} is not a real date` };
    return { value: s };
  }
  const s = String(raw).trim();
  if (s.length > COLUMN_TEXT_MAX) return { error: `${col.label} runs up to ${COLUMN_TEXT_MAX} characters` };
  return { value: s };
}

/** Read the stored values map off league settings, dropping anything malformed. */
export function columnValuesOf(settings: any): RosterColumnValues {
  const raw = settings?.rosterColumnValues;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as RosterColumnValues;
}

/** One player's values for the given columns (only those columns, only set values). */
export function valuesForPlayer(values: RosterColumnValues, playerId: string, cols: readonly RosterColumn[]): Record<string, RosterColumnValue> {
  const mine = values[playerId];
  const out: Record<string, RosterColumnValue> = {};
  if (!mine) return out;
  for (const c of cols) { const v = mine[c.id]; if (v !== undefined && v !== null && v !== "") out[c.id] = v; }
  return out;
}

/** A new values map with one value set (or cleared when null). Empty players drop out. */
export function withColumnValue(values: RosterColumnValues, playerId: string, columnId: string, value: RosterColumnValue | null): RosterColumnValues {
  const next: RosterColumnValues = { ...values };
  const row = { ...(next[playerId] ?? {}) };
  if (value === null) delete row[columnId]; else row[columnId] = value;
  if (Object.keys(row).length) next[playerId] = row; else delete next[playerId];
  return next;
}

/** Drop the values of columns that no longer exist (the commissioner removed one). */
export function pruneColumnValues(values: RosterColumnValues, cols: readonly RosterColumn[]): RosterColumnValues {
  const ids = new Set(cols.map((c) => c.id));
  const out: RosterColumnValues = {};
  for (const [pid, row] of Object.entries(values)) {
    const kept = Object.fromEntries(Object.entries(row ?? {}).filter(([k]) => ids.has(k)));
    if (Object.keys(kept).length) out[pid] = kept;
  }
  return out;
}

/** Display text for a value: numbers as written, dates as "Sep 26, 2026". */
export function formatColumnValue(col: Pick<RosterColumn, "kind">, v: RosterColumnValue | null | undefined): string {
  if (v == null || v === "") return "";
  if (col.kind === "date" && typeof v === "string" && DATE.test(v)) {
    return new Date(`${v}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  }
  return String(v);
}

/** CSV header per column: the label in snake case ("Contract Notes" -> contract_notes), suffixed when it would clash with a built-in column or another label. */
export function columnExportKeys(cols: readonly RosterColumn[], taken: readonly string[] = []): string[] {
  const used = new Set(taken);
  return cols.map((c) => {
    const base = c.label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || c.id;
    let key = base;
    for (let i = 2; used.has(key); i++) key = `${base}_${i}`;
    used.add(key);
    return key;
  });
}
