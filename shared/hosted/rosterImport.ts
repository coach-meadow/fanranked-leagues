/**
 * Roster spreadsheet import. A commissioner moving a league
 * from Fantrax (or anywhere) pastes or uploads one sheet with every team's
 * roster, salaries and contracts, and the league loads in one step.
 *
 * Pure: a CSV or TSV parser with a header row, loose column recognition
 * (Fantrax, Yahoo and hand-typed headers all land on the same keys), and a
 * typed row list with per-row problems. The server matches teams and
 * players (server/hosted/rosterImport.ts); the client shows the mapping and
 * lets the commissioner override a column before the preview.
 *
 * Roster slots come back as the three values hosted_rosters stores:
 * "bench" (any active or bench spot), "il" and "minors". The position and
 * flex keys from rosterSlots.ts all count as active.
 */
import type { Escalator, ContractType } from "./contracts";
import { SLOT_KEYS, isIlSlot, isMinorsSlot } from "./rosterSlots";
import { parseCsv } from "../csv";
import { nameKey } from "./offlineDraft";

export type ImportColumn = "team" | "player" | "positions" | "mlbTeam" | "slot" | "salary" | "years" | "startSeason" | "contractType" | "escalator" | "faab" | "round" | "kept";
export const IMPORT_COLUMNS: ImportColumn[] = ["team", "player", "positions", "mlbTeam", "slot", "salary", "years", "startSeason", "contractType", "escalator", "faab", "round", "kept"];
export const IMPORT_COLUMN_LABELS: Record<ImportColumn, string> = {
  team: "Team", player: "Player", positions: "Positions", mlbTeam: "MLB Team", slot: "Slot", salary: "Salary", years: "Years",
  startSeason: "Start Season", contractType: "Contract Type", escalator: "Escalator", faab: "FAAB Remaining", round: "Draft Round", kept: "Seasons Kept",
};
/** Column key -> index in the header, or null when the sheet has no such column. */
export type ColumnMap = Partial<Record<ImportColumn, number | null>>;

export type ImportSlot = "bench" | "il" | "minors";

export interface RosterImportRow {
  /** 1-based line in the sheet (the header is line 1). */
  line: number;
  team: string;
  player: string;
  positions: string[] | null;
  mlbTeam: string | null;
  slot: ImportSlot | null;
  /** The word the sheet used for the slot, kept for the preview. */
  slotText: string | null;
  salary: number | null;
  years: number | null;
  startSeason: number | null;
  contractType: ContractType | null;
  escalator: Escalator | null;
  faab: number | null;
  acquisitionRound: number | null;
  /** Seasons he has been kept in a row before this one (the keeper ledger's seasons kept); null when the sheet has none. */
  kept: number | null;
  problems: string[];
}

export interface ParsedRosterImport {
  header: string[];
  columns: ColumnMap;
  rows: RosterImportRow[];
  /** Sheet-level problems (no header, no player column). */
  problems: string[];
}

const strip = (s: string) => String(s ?? "").replace(/^﻿/, "").trim();

/** Which separator the sheet uses: a tab anywhere on the header line wins, then a comma, then a semicolon. */
export function detectSeparator(text: string): "\t" | "," | ";" {
  const first = strip(text).split(/\r?\n/, 1)[0] ?? "";
  if (first.includes("\t")) return "\t";
  if (first.includes(",")) return ",";
  if (first.includes(";")) return ";";
  return ",";
}

/** The sheet's rows, by the one CSV parser (shared/csv.ts) with this sheet's own separator. */
export const parseDelimited = (text: string, sep: string = detectSeparator(text)): string[][] => parseCsv(String(text ?? ""), sep);

// ── Header recognition ─────────────────────────────────────────────────────

/** Loose header key: lower case, punctuation to spaces. "MLB Team" and "mlb_team" read the same. */
export const headerKey = (h: string) => strip(h).toLowerCase().replace(/[^a-z0-9$%]+/g, " ").trim();

/**
 * Header words per column, most specific first. A header that matches more
 * than one list lands on the first list that names it, so "MLB Team" is the
 * club and a bare "Team" is the franchise.
 */
const HEADER_WORDS: [ImportColumn, string[]][] = [
  ["mlbTeam", ["mlb team", "mlb", "club", "pro team", "team mlb", "mlb club", "nfl team", "tm"]],
  ["team", ["team", "team name", "franchise", "franchise name", "fantasy team", "owner", "manager", "roster", "abbrev", "abbreviation", "fantasy"]],
  ["player", ["player", "player name", "name", "full name"]],
  ["positions", ["pos", "position", "positions", "elig", "eligible", "eligibility", "eligible positions", "pos elig"]],
  ["slot", ["slot", "status", "roster status", "roster slot", "lineup", "lineup slot", "spot", "roster spot", "active"]],
  ["startSeason", ["start season", "start", "start year", "signed", "signing season", "since", "season", "year", "contract start", "first season"]],
  ["contractType", ["contract type", "type", "kind", "deal type", "deal"]],
  ["years", ["years", "yrs", "yr", "contract years", "length", "term", "years left", "yrs left", "contract length", "remaining"]],
  ["escalator", ["escalator", "raise", "escalation", "raise %", "annual raise", "increase"]],
  ["faab", ["faab", "faab remaining", "faab left", "budget", "waiver budget", "faab budget", "faab $"]],
  ["round", ["round", "draft round", "keeper round", "rd", "acquisition round", "acq round", "acquired round"]],
  ["kept", ["seasons kept", "kept", "years kept", "kept seasons", "times kept", "keeper years", "keeper seasons", "seasons kept in a row", "consecutive seasons kept"]],
  ["salary", ["salary", "cost", "price", "$", "amount", "bid", "cap hit", "salary $", "sal"]],
];

/** Which column is which. Every key maps to the first header that names it; the rest stay null. */
export function detectImportColumns(header: string[]): ColumnMap {
  const keys = header.map(headerKey);
  const out: ColumnMap = {};
  const taken = new Set<number>();
  for (const [col, words] of HEADER_WORDS) {
    const idx = keys.findIndex((k, i) => !taken.has(i) && words.includes(k));
    if (idx >= 0) { out[col] = idx; taken.add(idx); }
    else out[col] = null;
  }
  return out;
}

// ── Cell readers ───────────────────────────────────────────────────────────

/** A cell as a number, however a sheet dresses it: "$1,200", "(3)" for -3. Null when blank or not a number. */
export const sheetNumber = (s: string | undefined): number | null => {
  const t = strip(s ?? "").replace(/[$,\s]/g, "").replace(/^\((.*)\)$/, "-$1");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const int = (s: string | undefined): number | null => {
  const t = strip(s ?? "");
  if (!t) return null;
  const m = t.match(/-?\d+/);
  if (!m) return null;
  return Number(m[0]);
};

const IL_WORDS = new Set(["il", "ir", "il10", "il15", "il60", "il7", "dl", "injured", "injured list", "injured reserve", "inj", "il 10", "il 15", "il 60"]);
const MINORS_WORDS = new Set(["milb", "minors", "minor", "min", "minor league", "minor leagues", "taxi", "taxi squad", "farm", "prospect", "na", "ts", "mi lb"]);
const BENCH_WORDS = new Set(["bench", "bn", "reserve", "res", "active", "act", "starter", "start", "starting", "lineup", "roster", "active roster", "utility", "ut", "dh", "flex"]);

/** Any slot word from any host to the value hosted_rosters stores. Position keys (C, SS, SP...) are active. */
export function importSlotOf(text: string | null | undefined): ImportSlot | null {
  const raw = strip(text ?? "");
  if (!raw) return null;
  const k = raw.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  if (IL_WORDS.has(k) || /^il\b/.test(k) || /injur/.test(k)) return "il";
  if (MINORS_WORDS.has(k) || /minor|taxi|farm|prospect/.test(k)) return "minors";
  if (BENCH_WORDS.has(k)) return "bench";
  const upper = raw.toUpperCase();
  if ((SLOT_KEYS as readonly string[]).includes(upper) || SLOT_KEYS.some((s) => s.toUpperCase() === upper)) {
    if (isIlSlot(upper) || upper === "IR") return "il";
    if (isMinorsSlot(upper) || upper === "MILB") return "minors";
    return "bench";
  }
  if (isIlSlot(raw)) return "il";
  if (isMinorsSlot(raw)) return "minors";
  return null;
}

const CONTRACT_WORDS: [ContractType, string[]][] = [
  ["rookie", ["rookie", "rk", "r", "rookie contract", "rookie deal", "draft"]],
  ["taxi", ["taxi", "taxi squad", "ts"]],
  ["franchise", ["franchise", "franchise tag", "tag", "ft"]],
  ["transition", ["transition", "transition tag", "tt"]],
  ["standard", ["standard", "std", "s", "regular", "vet", "veteran", "fa", "free agent", "normal", "auction", "keeper", "extension"]],
];

export function importContractTypeOf(text: string | null | undefined): ContractType | null {
  const k = strip(text ?? "").toLowerCase().replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!k) return null;
  for (const [type, words] of CONTRACT_WORDS) if (words.includes(k)) return type;
  return null;
}

/** "10%" is a percent raise, "+2" or "2" a fixed raise, "none", "flat" or "0" no raise, "league" the league raise. */
export function importEscalatorOf(text: string | null | undefined): Escalator | null {
  const k = strip(text ?? "").toLowerCase();
  if (!k) return null;
  if (/^(none|flat|no|fixed salary|0|0%)$/.test(k)) return { type: "none" };
  if (/^(league|default|standard|std)$/.test(k)) return { type: "league" };
  const pct = k.match(/^\+?\s*(-?\d+(?:\.\d+)?)\s*%$/);
  if (pct) return { type: "percent", value: Number(pct[1]) };
  const fixed = k.match(/^\+?\s*\$?\s*(-?\d+(?:\.\d+)?)$/);
  if (fixed) return { type: "fixed", value: Number(fixed[1]) };
  const table = k.split(/[\/|]/).map((s) => Number(s.replace(/[$\s]/g, ""))).filter((n) => Number.isFinite(n));
  if (table.length > 1) return { type: "table", salaries: table };
  return null;
}

/** "SS, 2B" or "SS/2B" or "SS;2B" to a list, upper case, DH kept. */
export function importPositionsOf(text: string | null | undefined): string[] | null {
  const raw = strip(text ?? "");
  if (!raw) return null;
  const list = raw.split(/[\/,;|\s]+/).map((p) => p.trim().toUpperCase()).filter(Boolean);
  return list.length ? Array.from(new Set(list)) : null;
}

// ── The sheet ──────────────────────────────────────────────────────────────

/**
 * Parse a sheet. `overrides` are the commissioner's column choices from the
 * mapping UI (key -> header index, null to ignore a detected column).
 */
export function parseRosterImport(text: string, overrides?: ColumnMap | null): ParsedRosterImport {
  const table = parseDelimited(text);
  if (table.length === 0) return { header: [], columns: {}, rows: [], problems: ["Paste a sheet with a header row and one player per line."] };
  const header = table[0].map(strip);
  const columns: ColumnMap = { ...detectImportColumns(header) };
  if (overrides) for (const k of IMPORT_COLUMNS) if (k in overrides) columns[k] = overrides[k] == null || !Number.isInteger(Number(overrides[k])) ? null : Number(overrides[k]);
  // One header may not serve two keys; the later key loses.
  const seen = new Set<number>();
  for (const k of IMPORT_COLUMNS) { const i = columns[k]; if (i == null) continue; if (seen.has(i) || i < 0 || i >= header.length) columns[k] = null; else seen.add(i); }
  const problems: string[] = [];
  if (columns.player == null) problems.push("No player column. Name a column Player.");
  if (columns.team == null) problems.push("No team column. Name a column Team (the fantasy team).");
  if (table.length < 2) problems.push("The sheet has a header and no players.");
  const cell = (r: string[], k: ImportColumn): string | undefined => { const i = columns[k]; return i == null ? undefined : r[i]; };
  const rows: RosterImportRow[] = [];
  table.slice(1).forEach((r, idx) => {
    const line = idx + 2;
    const rp: string[] = [];
    const player = strip(cell(r, "player") ?? "");
    const team = strip(cell(r, "team") ?? "");
    if (!player) { rp.push("no player"); }
    if (columns.team != null && !team) rp.push("no team");
    const salaryText = cell(r, "salary");
    const salary = sheetNumber(salaryText);
    if (strip(salaryText ?? "") && salary == null) rp.push(`salary "${strip(salaryText!)}" is not a number`);
    if (salary != null && salary < 0) rp.push("salary is negative");
    const yearsText = cell(r, "years");
    const years = int(yearsText);
    if (strip(yearsText ?? "") && years == null) rp.push(`years "${strip(yearsText!)}" is not a number`);
    if (years != null && (years < 0 || years > 15)) rp.push("years must be 0 to 15");
    const startText = cell(r, "startSeason");
    const startSeason = int(startText);
    if (strip(startText ?? "") && (startSeason == null || startSeason < 1990 || startSeason > 2100)) rp.push(`start season "${strip(startText!)}" is not a year`);
    const slotText = strip(cell(r, "slot") ?? "") || null;
    const slot = importSlotOf(slotText);
    if (slotText && !slot) rp.push(`slot "${slotText}" is not active, bench, IL or minors`);
    const typeText = strip(cell(r, "contractType") ?? "");
    const contractType = importContractTypeOf(typeText);
    if (typeText && !contractType) rp.push(`contract type "${typeText}" is not standard, rookie, taxi, franchise or transition`);
    const escText = strip(cell(r, "escalator") ?? "");
    const escalator = importEscalatorOf(escText);
    if (escText && !escalator) rp.push(`escalator "${escText}" is not a percent, an amount, none or league`);
    const faabText = cell(r, "faab");
    const faab = sheetNumber(faabText);
    if (strip(faabText ?? "") && faab == null) rp.push(`FAAB "${strip(faabText!)}" is not a number`);
    const roundText = cell(r, "round");
    const acquisitionRound = int(roundText);
    if (strip(roundText ?? "") && acquisitionRound == null) rp.push(`round "${strip(roundText!)}" is not a number`);
    const keptText = cell(r, "kept");
    const kept = int(keptText);
    if (strip(keptText ?? "") && kept == null) rp.push(`seasons kept "${strip(keptText!)}" is not a number`);
    if (kept != null && (kept < 0 || kept > 30)) rp.push("seasons kept must be 0 to 30");
    rows.push({
      line, team, player, positions: importPositionsOf(cell(r, "positions")), mlbTeam: strip(cell(r, "mlbTeam") ?? "").toUpperCase() || null,
      slot, slotText, salary, years, startSeason, contractType, escalator, faab, acquisitionRound: acquisitionRound != null && acquisitionRound > 0 ? acquisitionRound : null, kept, problems: rp,
    });
  });
  return { header, columns, rows, problems };
}

/** "Witt Jr., Bobby" and "Bobby Witt Jr." read the same. */
export function importNameForms(name: string): string[] {
  const raw = strip(name);
  const forms = new Set<string>([nameKey(raw)]);
  if (raw.includes(",")) {
    const [last, first] = raw.split(",").map((s) => s.trim());
    if (first && last) forms.add(nameKey(`${first} ${last}`));
  }
  return Array.from(forms).filter(Boolean);
}

export const IMPORT_SLOT_LABELS: Record<ImportSlot, string> = { bench: "Active", il: "IL", minors: "Minors" };

/** A sample sheet for the paste box. */
export const ROSTER_IMPORT_SAMPLE = "Team,Player,Pos,MLB Team,Slot,Salary,Years,Start Season,Round,Seasons Kept\nBig Sticks,Bobby Witt Jr.,SS,KC,Active,45,3,2025,1,2\nBig Sticks,Jackson Jobe,SP,DET,Minors,3,3,2026,4,0\nThe Long Haul,Shohei Ohtani,DH/SP,LAD,Active,60,2,2027,2,1";

// ── Salaries another site's rosters carry (F23, Dec 3 2026) ─────────────────────

/**
 * Whether a league's imported rosters carry salaries it plays with: at least 2 players with a salary above $0, on at
 * least a quarter of the rostered players, in at least 3 different amounts. A league where every salary is missing,
 * $0 or one flat default (every player at $1) carries none.
 */
export function importedSalariesReal(salaries: readonly (number | null | undefined)[]): boolean {
  const paid = salaries.filter((s): s is number => typeof s === "number" && Number.isFinite(s) && s > 0);
  return paid.length >= 2 && paid.length * 4 >= salaries.length && new Set(paid).size >= 3;
}

const SALARY_NOTE_START = "Salaries came over from";
/** The import note that says what came over with the salaries, what did not, and where the cap is turned on. */
export function importedSalariesNote(host: string, counts: { salaries: number; years: number }, shown = true): string {
  // A dynasty league that keeps every player holds its salaries on the team salary cap (keeperLeagueTypeProblem), so
  // nothing shows them until the commissioner turns the cap on: the note says so instead of promising a column.
  if (!shown) return `${SALARY_NOTE_START} ${host} for ${counts.salaries} ${counts.salaries === 1 ? "player" : "players"}${counts.years > 0 ? `, with contract years for ${counts.years}` : ""}, and are kept. A dynasty league that keeps every player shows salaries on the team salary cap: turn on Team Salary Cap under Settings > Offseason > Keepers (Over the Cap: Shown Only sets no limit) and each team's cap sheet fills in. Contract extensions, franchise tags and dead money did not come over.`;
  const years = counts.years > 0 ? ` Contract years came over for ${counts.years} ${counts.years === 1 ? "player" : "players"} and are kept for the team salary cap.` : "";
  return `${SALARY_NOTE_START} ${host} for ${counts.salaries} ${counts.salaries === 1 ? "player" : "players"} and show beside each player as what keeping him costs.${years} Contract extensions, franchise tags and dead money did not come over. To put the salaries${counts.years > 0 ? " and contract years" : ""} on each team's cap sheet, turn on Team Salary Cap under Settings > Offseason > Keepers.`;
}
export const isImportedSalaryNote = (note: unknown): boolean => typeof note === "string" && note.startsWith(SALARY_NOTE_START);

/**
 * A keeper or dynasty league imported with real salaries keeps players at a salary (keepers.costType "salary"), so the
 * roster, trade and player views show each player's salary from the start. Null when the league type keeps nobody,
 * the salaries are not real (importedSalariesReal), or the settings already name a keeper cost. `players`: every
 * rostered player as the host sent him, his salary and contract years (null where the host has none).
 */
export function importedSalaryKeepers(leagueType: string | null | undefined, settings: Record<string, any>, players: readonly { salary: number | null; years: number | null }[], host = "Fantrax"): { keepers: Record<string, any>; note: string } | null {
  if (leagueType !== "keeper" && leagueType !== "dynasty") return null;
  const keepers = settings?.keepers && typeof settings.keepers === "object" ? settings.keepers : {};
  if (keepers.costType != null || !importedSalariesReal(players.map((p) => p.salary))) return null;
  const counts = { salaries: players.filter((p) => p.salary != null && p.salary > 0).length, years: players.filter((p) => p.years != null).length };
  // A dynasty league that keeps every player gets the note only: a salary keeper cost with the cap off is a setting
  // its league type refuses (keeperLeagueTypeProblem), and every later Keepers save would be turned away.
  if (leagueType === "dynasty" && !(Number(keepers.count ?? 0) > 0)) return { keepers, note: importedSalariesNote(host, counts, false) };
  return { keepers: { ...keepers, costType: "salary" }, note: importedSalariesNote(host, counts) };
}
