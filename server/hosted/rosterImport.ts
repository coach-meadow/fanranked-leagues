/**
 * Roster spreadsheet import. One sheet with every team's
 * roster, salaries and contracts loads a hosted league in one step, so a
 * commissioner moving from Fantrax does not enter rosters by hand and then
 * paste salaries separately.
 *
 *   previewRosterImport  matches teams (name or abbreviation) and players
 *                        (name, with the club and position as tie-breakers,
 *                        then the alias-aware name map the host importers
 *                        use) and reports what would happen: matched rows,
 *                        ambiguous rows with their candidates, unmatched
 *                        rows, roster-size and cap warnings. Nothing is
 *                        written.
 *   applyRosterImport    one transaction: In
 *                        season it refuses unless the commissioner confirms
 *                        the override.
 *   writeImportedTerms   what an import knows about each player's cost, kept
 *: with the team cap on, the season's
 *                        salary row with the contract years and start season;
 *                        without it, the salary as the keeper ledger's price
 *                        paid; the round and seasons kept in the ledger. The
 *                        Fantrax import writes through it too.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { hostedContractsV2 } from "../../shared/models/hostedContractsV2";
import { hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedFaabLedger } from "../../shared/models/hostedTransactions";
import { hostedFaabLedgerV2 } from "../../shared/models/hostedFaabLedgerV2";
import { players } from "../../shared/models/players";
import { hostedSeasonHistory, SEASON_HISTORY_TABLE } from "../../shared/models/hostedSeasonHistory";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { tableExists, columnExists } from "./schemaProbe";
import { contractsV2On } from "./contracts";
import { recordAcquire, closeAll } from "./rosterHistory";
import { faabRemaining, faabBySeasonOn } from "./transactionEngine";
import { etDate } from "./scoring/statSync";
import { twoWayRule, canonicalPlayerId } from "./twoWay";
import { hostedCapConfig } from "@shared/hosted/contracts";
import { draftableCount, slotCount, isPitcherPos, isHitterPos, type RosterSlots } from "@shared/hosted/rosterSlots";
import { importNameForms, type RosterImportRow, type ImportSlot } from "@shared/hosted/rosterImport";
import { keeperCostTypeOf } from "@shared/hosted/keeperSalaryCap";
import { BEFORE_SEASON_STATES } from "@shared/hosted/draftHub";
import { seedLedger, type LedgerSeedRow } from "./keeperLedger";
import { nameKey } from "@shared/hosted/offlineDraft";
import { requireLeague, rosteredOwnersOf, teamNamesOf } from "./rows";

/** League states where rosters may be wiped and rebuilt from a sheet. */
export const IMPORT_OPEN_STATES: ReadonlySet<string> = BEFORE_SEASON_STATES;

// ── Matching ────────────────────────────────────────────────────────────────

/** The alias-aware name matcher the Yahoo and Fantrax importers use, for names the players table does not spell the same way. */
export interface SheetMatcher { match(name: string, hints: { position?: string | null; team?: string | null }): { id: string; name: string } | null }

let cachedMatcher: { at: number; matcher: SheetMatcher } | null = null;
/** Builds the whole-player-table name map once and keeps it a few minutes: a preview and its apply share one. */
export async function defaultSheetMatcher(): Promise<SheetMatcher> {
  if (cachedMatcher && clockNow() - cachedMatcher.at < 5 * 60_000) return cachedMatcher.matcher;
  const { buildPlayerNameMap, matchPlayerFromMap } = await import("../fantrax/playerMapping");
  const map = await buildPlayerNameMap();
  const matcher: SheetMatcher = {
    match(name, hints) {
      const hit = matchPlayerFromMap(map, name, { position: hints.position ?? null, team: hints.team ?? null });
      return hit ? { id: hit.id, name: hit.name } : null;
    },
  };
  cachedMatcher = { at: clockNow(), matcher };
  return matcher;
}

export interface Candidate { id: string; name: string; team: string | null; positions: string[]; birthDate: string | null }

export type PreviewStatus = "matched" | "ambiguous" | "unmatched" | "problem";

export interface PreviewRow {
  line: number;
  team: string;
  franchiseId: string | null;
  franchiseName: string | null;
  player: string;
  playerId: string | null;
  playerName: string | null;
  /** Same-name players when the sheet does not say which; the commissioner picks one. */
  candidates: Candidate[];
  slot: ImportSlot | null;
  slotText: string | null;
  salary: number | null;
  years: number | null;
  startSeason: number | null;
  contractType: RosterImportRow["contractType"];
  escalator: RosterImportRow["escalator"];
  faab: number | null;
  acquisitionRound: number | null;
  /** Seasons kept, from the sheet's Seasons Kept column. */
  kept: number | null;
  /** Already on this franchise: the row updates the slot and contract instead of adding. */
  update: boolean;
  status: PreviewStatus;
  problem: string | null;
}

export interface PreviewTeam { franchiseId: string; name: string; rows: number; active: number; il: number; minors: number; salaries: number; faab: number | null; warnings: string[] }

export interface RosterImportPreview {
  rows: PreviewRow[];
  teams: PreviewTeam[];
  counts: { matched: number; ambiguous: number; unmatched: number; problems: number };
  limits: { active: number | null; il: number | null; minors: number | null; cap: number | null; capOn: boolean };
  /** Where the Salary column lands (salaryUseOf): the team cap's salary rows, or each player's price paid (used where keepers cost a salary). */
  salaryUse: SalaryUse;
  /** That in words, for the preview. */
  salaryNote: string;
  state: string;
  inSeason: boolean;
  canReplace: boolean;
  /** Rows on the current rosters that the sheet does not list; gone if the commissioner replaces. */
  currentRostered: number;
}

export interface PreviewOptions { replace?: boolean; choices?: Record<string, string> | null; matcher?: SheetMatcher | null }

const pitcherClass = (positions: readonly string[] | null | undefined): "P" | "H" | null => {
  if (!positions || positions.length === 0) return null;
  const p = isPitcherPos(positions), h = isHitterPos(positions.filter((x) => String(x).toUpperCase() !== "DH"));
  return p && !h ? "P" : h && !p ? "H" : null;
};

/** Franchise lookup: id, then the loose name key of the name or abbreviation, then a unique contains match. */
export function franchiseFinder(franchises: { id: string; name: string; abbrev: string | null }[]) {
  const byKey = new Map<string, string>();
  for (const f of franchises) { byKey.set(f.id, f.id); byKey.set(nameKey(f.name), f.id); if (f.abbrev) byKey.set(nameKey(f.abbrev), f.id); }
  return (text: string): string | null => {
    const raw = String(text ?? "").trim();
    if (!raw) return null;
    const k = nameKey(raw);
    const hit = byKey.get(raw) ?? byKey.get(k);
    if (hit) return hit;
    if (!k) return null;
    const loose = franchises.filter((f) => { const fk = nameKey(f.name); return fk.includes(k) || k.includes(fk); });
    return loose.length === 1 ? loose[0].id : null;
  };
}

const ACCENTS: Record<string, string> = { a: "aáàâäãå", e: "eéèêë", i: "iíìîï", o: "oóòôöõø", u: "uúùûü", n: "nñ", c: "cç", y: "yýÿ" };
/** A plain surname as a regex that also hits its accented spellings ("ramirez" finds "Ramírez"); the sheet's key has no accents, the table's names do. */
export function accentPattern(s: string): string {
  return Array.from(s).map((ch) => (ACCENTS[ch] ? `[${ACCENTS[ch]}]` : ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("");
}

/** Candidates from the players table for every name in the sheet, keyed by the loose name key. Baseball only when the column exists. */
async function loadCandidates(db: any, names: string[]): Promise<{ byKey: Map<string, Candidate[]>; byId: Map<string, Candidate> }> {
  const byKey = new Map<string, Candidate[]>();
  const byId = new Map<string, Candidate>();
  if (!names.length || !(await tableExists(db, "players"))) return { byKey, byId };
  const withSport = await columnExists(db, "players", "sport");
  const withBirth = await columnExists(db, "players", "birth_date");
  const cols: any = { id: players.id, name: players.name, team: players.team, positions: players.positions, ...(withBirth ? { birthDate: players.birthDate } : {}) };
  const toCandidate = (p: any): Candidate => ({ id: p.id, name: p.name, team: p.team ?? null, positions: Array.isArray(p.positions) ? p.positions : [], birthDate: p.birthDate ? String(p.birthDate).slice(0, 10) : null });
  const keys = Array.from(new Set(names.flatMap(importNameForms)));
  const surnames = Array.from(new Set(keys.map((k) => k.split(" ").pop() ?? "").filter((s) => s.length > 1)));
  for (let i = 0; i < surnames.length; i += 50) {
    const chunk = surnames.slice(i, i + 50);
    const re = "(" + chunk.map(accentPattern).join("|") + ")";
    const where = withSport ? sql`lower(${players.name}) ~ ${re} and ${players.sport} is distinct from 'football'` : sql`lower(${players.name}) ~ ${re}`;
    const found = await db.select(cols).from(players).where(where);
    for (const p of found) {
      const c = toCandidate(p);
      byId.set(c.id, c);
      for (const k of importNameForms(c.name)) byKey.set(k, [...(byKey.get(k) ?? []).filter((x) => x.id !== c.id), c]);
    }
  }
  // A cell may carry a FanRanked player id instead of a name.
  const ids = names.filter((n) => !/\s/.test(n) && !byKey.has(nameKey(n)));
  if (ids.length) {
    const found = await db.select(cols).from(players).where(inArray(players.id, ids));
    for (const p of found) byId.set(p.id, toCandidate(p));
  }
  return { byKey, byId };
}

/** What a sheet says about who a row is. */
export type SheetPlayer = Pick<RosterImportRow, "player" | "mlbTeam" | "positions">;

/** Resolve one name: id, then an exact key hit, then the club and the position class as tie-breakers, then the alias map. */
function resolvePlayer(row: SheetPlayer, cands: { byKey: Map<string, Candidate[]>; byId: Map<string, Candidate> }, choice: string | null, matcher: SheetMatcher | null): { playerId: string | null; playerName: string | null; candidates: Candidate[]; problem: string | null } {
  const raw = row.player.trim();
  const direct = cands.byId.get(raw);
  if (direct) return { playerId: direct.id, playerName: direct.name, candidates: [], problem: null };
  const seen = new Set<string>();
  const hits: Candidate[] = [];
  for (const k of importNameForms(raw)) for (const c of cands.byKey.get(k) ?? []) if (!seen.has(c.id)) { seen.add(c.id); hits.push(c); }
  if (choice && hits.some((c) => c.id === choice)) { const c = hits.find((x) => x.id === choice)!; return { playerId: c.id, playerName: c.name, candidates: [], problem: null }; }
  if (hits.length === 1) return { playerId: hits[0].id, playerName: hits[0].name, candidates: [], problem: null };
  if (hits.length > 1) {
    let pool = hits;
    if (row.mlbTeam) { const byClub = pool.filter((c) => String(c.team ?? "").toUpperCase() === row.mlbTeam); if (byClub.length === 1) return { playerId: byClub[0].id, playerName: byClub[0].name, candidates: [], problem: null }; if (byClub.length > 1) pool = byClub; }
    const want = pitcherClass(row.positions);
    if (want) { const byClass = pool.filter((c) => pitcherClass(c.positions) === want); if (byClass.length === 1) return { playerId: byClass[0].id, playerName: byClass[0].name, candidates: [], problem: null }; if (byClass.length > 1) pool = byClass; }
    return { playerId: null, playerName: null, candidates: pool.slice().sort((a, b) => a.name.localeCompare(b.name) || (a.team ?? "").localeCompare(b.team ?? "")), problem: `${pool.length} players named ${raw}` };
  }
  const alias = matcher?.match(raw, { position: row.positions?.join(",") ?? null, team: row.mlbTeam }) ?? null;
  if (alias) return { playerId: alias.id, playerName: alias.name, candidates: [], problem: null };
  return { playerId: null, playerName: null, candidates: [], problem: `no player named ${raw}` };
}

/** Finds each row's player the way a roster sheet's are found, for a sheet of anything else (a league site's player values). */
export async function matchSheetPlayers<R extends SheetPlayer>(db: HostedDb, rows: readonly R[], matcher: SheetMatcher | null): Promise<{ row: R; playerId: string | null; problem: string | null }[]> {
  const cands = await loadCandidates(db, Array.from(new Set(rows.map((r) => r.player.trim()).filter(Boolean))));
  return rows.map((row) => { const { playerId, problem } = resolvePlayer(row, cands, null, matcher); return { row, playerId, problem }; });
}

/** What the sheet would do to this league. Nothing is written. */
export async function previewRosterImport(db: HostedDb, league: any, rows: RosterImportRow[], opts: PreviewOptions = {}): Promise<RosterImportPreview> {
  const d: any = db;
  const settings: any = league.settings ?? {};
  const franchises: { id: string; name: string; abbrev: string | null }[] = await d.select({ id: hostedFranchises.id, name: hostedFranchises.name, abbrev: hostedFranchises.abbrev }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const findFranchise = franchiseFinder(franchises);
  const fname = new Map(franchises.map((f) => [f.id, f.name]));
  const current: { playerId: string; franchiseId: string }[] = await rosteredOwnersOf(d, league.id);
  const onRoster = new Map(current.map((r) => [r.playerId, r.franchiseId]));
  const cands = await loadCandidates(d, Array.from(new Set(rows.map((r) => r.player.trim()).filter(Boolean))));
  const choices = opts.choices ?? {};
  const rule = twoWayRule(settings);
  const listed = new Map<string, number>();
  const out: PreviewRow[] = rows.map((r) => {
    const problems = [...r.problems];
    const franchiseId = r.team ? findFranchise(r.team) : null;
    if (r.team && !franchiseId) problems.push(`no team named ${r.team}`);
    const res = r.player ? resolvePlayer(r, cands, choices[String(r.line)] ?? null, opts.matcher ?? null) : { playerId: null, playerName: null, candidates: [], problem: null };
    let update = false;
    if (res.playerId) {
      const pid = canonicalPlayerId(res.playerId, rule);
      const first = listed.get(pid);
      if (first != null) problems.push(`already listed on line ${first}`); else listed.set(pid, r.line);
      const holder = onRoster.get(pid);
      if (holder && !opts.replace) { if (holder === franchiseId) update = true; else problems.push(`already on ${fname.get(holder) ?? "another team"}`); }
    }
    const status: PreviewStatus = problems.length ? "problem" : res.playerId ? "matched" : res.candidates.length ? "ambiguous" : "unmatched";
    return {
      line: r.line, team: r.team, franchiseId, franchiseName: franchiseId ? fname.get(franchiseId) ?? null : null,
      player: r.player, playerId: res.playerId, playerName: res.playerName, candidates: res.candidates,
      slot: r.slot, slotText: r.slotText, salary: r.salary, years: r.years, startSeason: r.startSeason, contractType: r.contractType, escalator: r.escalator, faab: r.faab, acquisitionRound: r.acquisitionRound, kept: r.kept ?? null,
      update, status, problem: problems[0] ?? res.problem ?? null,
    };
  });
  const cap = hostedCapConfig(settings);
  const slots: RosterSlots = settings.roster?.slots ?? {};
  const activeMax = draftableCount(slots) || null;
  const ilMax = slotCount(slots, "IR") || Number((slots as any).IL ?? 0) || null;
  const minorsMax = slotCount(slots, "MiLB") || null;
  const capAmount = cap ? Number(cap.config.capAmount) : null;
  const teams: PreviewTeam[] = franchises.map((f) => {
    const mine = out.filter((r) => r.franchiseId === f.id && r.status === "matched");
    const active = mine.filter((r) => (r.slot ?? "bench") === "bench").length;
    const il = mine.filter((r) => r.slot === "il").length;
    const minors = mine.filter((r) => r.slot === "minors").length;
    const salaries = Math.round(mine.reduce((s, r) => s + (r.salary ?? 0), 0) * 100) / 100;
    const faab = mine.find((r) => r.faab != null)?.faab ?? null;
    const warnings: string[] = [];
    if (activeMax != null && active > activeMax) warnings.push(`${active} active players, the roster holds ${activeMax}`);
    if (ilMax != null && il > ilMax) warnings.push(`${il} on the IL, the league has ${ilMax} IL ${ilMax === 1 ? "spot" : "spots"}`);
    if (minorsMax == null && minors > 0) warnings.push(`${minors} in the minors, the league has no minors spots`);
    else if (minorsMax != null && minors > minorsMax) warnings.push(`${minors} in the minors, the league has ${minorsMax} minor-league ${minorsMax === 1 ? "spot" : "spots"}`);
    if (capAmount != null && salaries > capAmount) warnings.push(`salaries ${salaries} over the cap of ${capAmount}`);
    return { franchiseId: f.id, name: f.name, rows: mine.length, active, il, minors, salaries, faab, warnings };
  });
  const counts = { matched: out.filter((r) => r.status === "matched").length, ambiguous: out.filter((r) => r.status === "ambiguous").length, unmatched: out.filter((r) => r.status === "unmatched").length, problems: out.filter((r) => r.status === "problem").length };
  const state = String(league.state ?? "setup");
  return {
    rows: out, teams, counts,
    limits: { active: activeMax, il: ilMax, minors: minorsMax, cap: capAmount, capOn: !!cap },
    salaryUse: salaryUseOf(settings), salaryNote: SALARY_USE_NOTES[salaryUseOf(settings)],
    state, inSeason: !IMPORT_OPEN_STATES.has(state), canReplace: IMPORT_OPEN_STATES.has(state),
    currentRostered: current.length,
  };
}

// ── Apply ───────────────────────────────────────────────────────────────────

export interface ApplyOptions extends PreviewOptions { inSeasonOverride?: boolean }

export interface RosterImportResult {
  added: number;
  updated: number;
  contracts: number;
  /** Keeper ledger entries written (round, seasons kept, or the price paid in a league without a team cap). */
  keeperFacts: number;
  faab: number;
  replaced: boolean;
  cleared: number;
  skipped: { line: number; team: string; player: string; reason: string }[];
  teams: PreviewTeam[];
}

/** One transaction: clear (when asked), place, sign, fund, log. Rows that are not clean are skipped and reported. */
export async function applyRosterImport(db: HostedDb, leagueId: string, rows: RosterImportRow[], opts: ApplyOptions, actorUserId: string, nowMs = clockNow()): Promise<RosterImportResult> {
  return (db as any).transaction(async (tx: any) => {
    const league = await requireLeague(tx, leagueId);
    const state = String(league.state ?? "setup");
    const open = IMPORT_OPEN_STATES.has(state);
    if (!open && !opts.inSeasonOverride) throw err("bad_state", "The league is in season. Confirm the in-season override to import rosters now.");
    if (opts.replace && !open) throw err("bad_state", "Replace current rosters is only available in setup, predraft or the offseason.");
    const preview = await previewRosterImport(tx, league, rows, { replace: !!opts.replace, choices: opts.choices ?? null, matcher: opts.matcher ?? null });
    const ready = preview.rows.filter((r) => r.status === "matched" && r.franchiseId && r.playerId);
    const skipped = preview.rows.filter((r) => !(r.status === "matched" && r.franchiseId && r.playerId)).map((r) => ({ line: r.line, team: r.team, player: r.player, reason: r.problem ?? (r.status === "ambiguous" ? "pick which player" : !r.franchiseId ? "no team" : "no match") }));
    if (!ready.length && !opts.replace) throw err("bad_request", skipped[0] ? `line ${skipped[0].line}: ${skipped[0].reason}` : "nothing to import");
    const settings: any = league.settings ?? {};
    const rule = twoWayRule(settings);
    const today = etDate(nowMs);
    let cleared = 0;
    if (opts.replace) {
      const gone = await tx.delete(hostedRosters).where(eq(hostedRosters.leagueId, leagueId)).returning({ id: hostedRosters.id });
      cleared = gone.length;
      await tx.delete(hostedContracts).where(eq(hostedContracts.leagueId, leagueId));
      await closeAll(tx, leagueId, today);
    }
    const existing: { id: string; playerId: string; franchiseId: string; slot: string }[] = await tx.select({ id: hostedRosters.id, playerId: hostedRosters.playerId, franchiseId: hostedRosters.franchiseId, slot: hostedRosters.slot }).from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId));
    const held = new Map(existing.map((r) => [r.playerId, r]));
    let added = 0, updated = 0;
    const terms: ImportedTerms[] = [];
    for (const r of ready) {
      const playerId = canonicalPlayerId(r.playerId!, rule);
      const franchiseId = r.franchiseId!;
      const cur = held.get(playerId);
      if (cur) {
        if (cur.franchiseId !== franchiseId) { skipped.push({ line: r.line, team: r.team, player: r.player, reason: "already on another team" }); continue; }
        if (r.slot && r.slot !== cur.slot) await tx.update(hostedRosters).set({ slot: r.slot }).where(eq(hostedRosters.id, cur.id));
        updated++;
      } else {
        const [ins] = await tx.insert(hostedRosters).values({ leagueId, franchiseId, playerId, slot: r.slot ?? "bench", acquiredVia: "import" }).returning({ id: hostedRosters.id });
        held.set(playerId, { id: ins.id, playerId, franchiseId, slot: r.slot ?? "bench" });
        await recordAcquire(tx, { leagueId, franchiseId, playerId, via: "import", on: today });
        added++;
      }
      terms.push({ playerId, franchiseId, salary: r.salary, years: r.years, startSeason: r.startSeason, round: r.acquisitionRound, kept: r.kept ?? null });
    }
    const written = await writeImportedTerms(tx, league, terms, nowMs);
    const contracts = written.contracts;
    // FAAB: the first value a team's rows carry becomes its balance for this season, through one ledger adjustment.
    let faab = 0;
    const faabTarget = new Map<string, number>();
    for (const r of ready) if (r.faab != null && r.franchiseId && !faabTarget.has(r.franchiseId)) faabTarget.set(r.franchiseId, r.faab);
    if (faabTarget.size) {
      const bySeason = await faabBySeasonOn(tx);
      for (const [franchiseId, target] of faabTarget) {
        const now = await faabRemaining(tx, leagueId, franchiseId, league.seasonYear);
        const delta = Math.round((target - now) * 100) / 100;
        if (delta === 0) continue;
        const row = { leagueId, franchiseId, amount: String(delta), entryType: "import", ref: { rosterImport: true, target, before: now } };
        if (bySeason) await tx.insert(hostedFaabLedgerV2).values({ ...row, season: league.seasonYear });
        else await tx.insert(hostedFaabLedger).values(row);
        faab++;
      }
    }
    await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "roster_import", payload: { replace: !!opts.replace, cleared, added, updated, contracts, keeperFacts: written.keeperFacts, faab, skipped: skipped.length, inSeasonOverride: !open && !!opts.inSeasonOverride, rows: rows.length } });
    return { added, updated, contracts, keeperFacts: written.keeperFacts, faab, replaced: !!opts.replace, cleared, skipped, teams: await rosterSummary(tx, league) };
  });
}

// ── What an import knows about each player's cost ─────────────────────────────

/** Where an imported salary lands: the team cap's salary rows, or the keeper ledger's price paid, which a league whose keepers cost no salary does not use. */
export type SalaryUse = "cap" | "keeper_price" | "none";

/**
 * A league with the team cap on keeps a salary row per player. One without it whose keepers cost a salary prices them
 * from the last price paid, so an imported salary is that price (before Nov 16 2026 it was dropped and every keeper
 * priced at the minimum). Any other league has no salaries.
 */
export function salaryUseOf(settings: any): SalaryUse {
  if (hostedCapConfig(settings)) return "cap";
  return keeperCostTypeOf(settings) === "salary" ? "keeper_price" : "none";
}

export const SALARY_USE_NOTES: Record<SalaryUse, string> = {
  cap: "Salaries go on each team's cap sheet for this season, with the contract years and start season where the sheet has them.",
  keeper_price: "This league has no team salary cap, so each salary becomes the player's price paid: what keeping him costs before the league's raise.",
  none: "This league's keepers do not cost a salary, so each salary is kept as the player's price paid and counts only if they come to.",
};

/** One player's terms from an import. Null: the import does not say. */
export interface ImportedTerms {
  playerId: string;
  franchiseId: string;
  salary: number | null;
  /** Contract years and the season the contract started (kept on the salary row for the contract mode to come). */
  years: number | null;
  startSeason: number | null;
  round: number | null;
  kept: number | null;
}

/**
 * Write what an import knows about each player's cost (the spreadsheet import and the Fantrax import):
 * - team cap on: this season's salary row (salary, contract years, start season, and the round on the 0064 column).
 *   Years and start season sit in hosted_contracts' columns that only a contract mode would read; a start season
 *   after this one is stored as this one, so the row counts this season. Without a salary, an existing row keeps its
 *   own and a new one gets the draft salary.
 * - no team cap: the salary is the keeper ledger's price paid (what a salary keeper league without a cap prices from).
 * - the round and seasons kept go to the keeper ledger, so pick-cost leagues keep their keeper rounds.
 */
export async function writeImportedTerms(tx: any, league: any, terms: ImportedTerms[], nowMs = clockNow(), opts: TermsWriteOptions = {}): Promise<{ contracts: number; keeperFacts: number; written: ImportedTerms[] }> {
  if (opts.onTeamOnly) terms = await onNamedTeam(tx, league.id, terms);
  const settings: any = league.settings ?? {};
  const cap = hostedCapConfig(settings);
  const season = Number(league.seasonYear);
  let contracts = 0;
  if (cap) {
    const v2 = await contractsV2On(tx);
    const table: any = v2 ? hostedContractsV2 : hostedContracts;
    for (const t of terms) {
      if (t.salary == null && t.round == null && t.years == null && t.startSeason == null) continue;
      const [have] = await tx.select().from(table).where(and(eq(table.leagueId, league.id), eq(table.playerId, t.playerId)));
      const base: any = {
        franchiseId: t.franchiseId,
        salary: String(t.salary ?? (have ? Number(have.salary) : cap.draftSalary)),
        years: t.years ?? (have ? Number(have.years) : 1),
        startSeason: t.startSeason != null ? Math.min(t.startSeason, season) : have ? Number(have.startSeason) : season,
      };
      if (v2) {
        if (t.round != null) base.acquisitionRound = t.round;
        base.updatedAt = new Date(nowMs);
      }
      if (have) await tx.update(table).set(base).where(eq(table.id, have.id));
      else await tx.insert(table).values({ leagueId: league.id, playerId: t.playerId, escalatorPct: "0", ...base });
      contracts++;
    }
  }
  const seeds: LedgerSeedRow[] = [];
  for (const t of terms) {
    // Without a team cap the salary is the price paid, also where keepers do not cost a salary yet (an import usually comes first).
    const price = !cap && t.salary != null ? t.salary : null;
    if (t.round == null && t.kept == null && price == null) continue;
    seeds.push({ playerId: t.playerId, franchiseId: t.franchiseId, ...(t.round != null ? { round: t.round } : {}), ...(t.kept != null ? { kept: t.kept } : {}), ...(price != null ? { price } : {}) });
  }
  // The commissioner's own sheet (or host) is the word on these players, a hand fix included; a host sync passes false
  // for anything the commissioner did not choose to take from the host.
  const keeperFacts = seeds.length ? await seedLedger(tx, league.id, season, seeds, nowMs, { overwriteCommissioner: opts.overwriteCommissioner ?? true }) : 0;
  // Without a team cap the salaries and contract years are kept as they came, for the day the cap is turned on (F23).
  if (!cap) await keepImportedTerms(tx, league, terms, nowMs);
  // `written`: the terms it went on to write, after onTeamOnly left out a player no longer on the named team.
  return { contracts, keeperFacts, written: terms };
}

export interface TermsWriteOptions {
  /** Whether a keeper fact the commissioner set by hand gives way (default true: the import's sheet is his word). */
  overwriteCommissioner?: boolean;
  /** Write only terms whose player is on the named team right now (a sync, re-checked in its transaction). */
  onTeamOnly?: boolean;
}

async function onNamedTeam(tx: any, leagueId: string, terms: ImportedTerms[]): Promise<ImportedTerms[]> {
  if (!terms.length) return terms;
  const rows: { franchiseId: string; playerId: string }[] = await tx.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId }).from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, leagueId), inArray(hostedRosters.playerId, terms.map((t) => t.playerId))));
  const on = new Set(rows.map((r) => `${r.franchiseId}|${r.playerId}`));
  return terms.filter((t) => on.has(`${t.franchiseId}|${t.playerId}`));
}

// ── Terms kept for the team salary cap (F23, Dec 3 2026) ─────────────────────

/**
 * The kind of the hosted_season_history row that keeps an import's salaries and contract years in a league with no team
 * cap, on the league's season. Not one of HISTORY_KINDS, so no season list shows it. hosted_contracts rows are written
 * only with the cap on: the cap sheet, cuts, trades and the rollover read them as the cap's, so they wait for it.
 */
export const IMPORT_TERMS_KIND = "import_terms";
/** One kept player: team, salary, contract years and the season the contract runs from. */
interface KeptTerm { f: string; s: number | null; y: number | null; st: number }

async function keepImportedTerms(tx: any, league: any, terms: ImportedTerms[], nowMs: number) {
  const keep = terms.filter((t) => t.salary != null || t.years != null);
  if (!keep.length || !(await tableExists(tx, SEASON_HISTORY_TABLE))) return;
  const season = Number(league.seasonYear);
  const [row] = await tx.select({ data: hostedSeasonHistory.data }).from(hostedSeasonHistory).where(and(eq(hostedSeasonHistory.leagueId, league.id), eq(hostedSeasonHistory.season, season), eq(hostedSeasonHistory.kind, IMPORT_TERMS_KIND)));
  const byPlayer: Record<string, KeptTerm> = { ...(row?.data?.players ?? {}) };
  for (const t of keep) byPlayer[t.playerId] = { f: t.franchiseId, s: t.salary, y: t.years, st: Math.min(t.startSeason ?? season, season) };
  const data = { season, players: byPlayer };
  await tx.insert(hostedSeasonHistory).values({ leagueId: league.id, season, kind: IMPORT_TERMS_KIND, source: "fanranked", data })
    .onConflictDoUpdate({ target: [hostedSeasonHistory.leagueId, hostedSeasonHistory.season, hostedSeasonHistory.kind], set: { data, importedAt: new Date(nowMs) } });
}

/**
 * The commissioner turned the team salary cap on (leagueSettings.updateLeagueSettings): every rostered player whose
 * salary or contract years an import kept (keepImportedTerms, the newest season up to the league's) and who has no
 * contract row yet gets one on his current team, written as an import with the cap on writes it (writeImportedTerms):
 * his salary, and his contract years from the season it runs from. A contract that has run out by this season becomes
 * a one-season row at his salary. Returns the rows written.
 */
export async function contractsFromImportedTerms(tx: any, league: any, nowMs = clockNow()): Promise<number> {
  if (!hostedCapConfig(league.settings) || !(await tableExists(tx, SEASON_HISTORY_TABLE))) return 0;
  const season = Number(league.seasonYear);
  const [kept] = await tx.select({ data: hostedSeasonHistory.data }).from(hostedSeasonHistory)
    .where(and(eq(hostedSeasonHistory.leagueId, league.id), eq(hostedSeasonHistory.kind, IMPORT_TERMS_KIND), sql`${hostedSeasonHistory.season} <= ${season}`))
    .orderBy(sql`${hostedSeasonHistory.season} desc`).limit(1);
  const byPlayer: Record<string, KeptTerm> = kept?.data?.players ?? {};
  if (!Object.keys(byPlayer).length) return 0;
  const table: any = (await contractsV2On(tx)) ? hostedContractsV2 : hostedContracts;
  const signed = new Set((await tx.select({ playerId: table.playerId }).from(table).where(eq(table.leagueId, league.id))).map((r: any) => String(r.playerId)));
  const rostered: { playerId: string; franchiseId: string }[] = await rosteredOwnersOf(tx, league.id);
  const terms: ImportedTerms[] = [];
  for (const r of rostered) {
    const t = byPlayer[r.playerId];
    if (!t || signed.has(r.playerId)) continue;
    signed.add(r.playerId);
    const running = t.y == null || t.st + t.y > season;
    terms.push({ playerId: r.playerId, franchiseId: r.franchiseId, salary: t.s, years: running ? t.y : null, startSeason: running && t.y != null ? t.st : null, round: null, kept: null });
  }
  return terms.length ? (await writeImportedTerms(tx, league, terms, nowMs)).contracts : 0;
}

/** Every team's roster as it stands: counts by slot and salaries on the books, for the result screen. */
export async function rosterSummary(db: HostedDb, league: any): Promise<PreviewTeam[]> {
  const d: any = db;
  const franchises: { id: string; name: string }[] = await teamNamesOf(d, league.id);
  const roster: { franchiseId: string; slot: string }[] = await d.select({ franchiseId: hostedRosters.franchiseId, slot: hostedRosters.slot }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const cap = hostedCapConfig(league.settings);
  const contracts: { franchiseId: string; salary: string }[] = cap ? await d.select({ franchiseId: hostedContracts.franchiseId, salary: hostedContracts.salary }).from(hostedContracts).where(eq(hostedContracts.leagueId, league.id)) : [];
  return franchises.map((f) => {
    const mine = roster.filter((r) => r.franchiseId === f.id);
    const salaries = Math.round(contracts.filter((c) => c.franchiseId === f.id).reduce((s, c) => s + Number(c.salary), 0) * 100) / 100;
    return { franchiseId: f.id, name: f.name, rows: mine.length, active: mine.filter((r) => r.slot !== "il" && r.slot !== "minors").length, il: mine.filter((r) => r.slot === "il").length, minors: mine.filter((r) => r.slot === "minors").length, salaries, faab: null, warnings: [] };
  });
}
