/**
 * The salary store for hosted cap leagues: one hosted_contracts row per rostered player
 * holds his salary for the season (years are ignored; the keeper cut moves the row to the new season). Reads the
 * rows with the 0064 columns when they exist and the original shape otherwise, joins the roster slot (the Minors
 * share and IL relief), builds the season's cap sheets, and lets the commissioner set a salary. In contract mode the row is the contract: its years and start season count, an auction win waits for its years (markYearsUnset),
 * and the commissioner can change any contract (setContractTerms). Options, extensions, tags, re-signing and
 * arbitration stay gone.
 */
import { and, eq, inArray } from "drizzle-orm";
import { hostedRosters, hostedContracts, hostedCapLedger, hostedLineups, type HostedContract } from "../../shared/models/hostedRosters";
import { hostedContractsV2, CONTRACT_V2_PROBE_COLUMN } from "../../shared/models/hostedContractsV2";
import { hostedFranchises, hostedLeagueAudit, type HostedLeague } from "../../shared/models/hostedLeagues";
import { hostedCapConfig, buildCapSheet, TAG_CONTRACT_TYPES, type ContractTerms, type CapSheet, type LedgerEntry, type HostedCapSettings } from "@shared/hosted/contracts";
import { contractModeOn, contractEditProblem, contractEditChange, contractTermLine, contractYearsLeft, contractYearsText, yearsUnset, resolveContracts, CONTRACT_YEARS_UNSET, CONTRACT_PICKUP, termsFromEscalator, termsEscalator, salaryTermsAtSigning, keptTermsFor, type SalaryTerms, type ContractEdit, type ContractFacts } from "@shared/hosted/contractMode";
import { applyScenario, multiYearSheets, leagueTotals, bookSeasons, validateScenario, CAP_BOOK_SEASONS, type Scenario, type LeagueSeasonTotals } from "@shared/hosted/capWhatIf";
import { recordContractEvents } from "./contractHistory";
import { keptModel, luxuryTaxBookedOf, type LuxuryTaxBooked } from "@shared/hosted/keeperSalaryCap";
import { playerNamesFor } from "./transactions";
import { clockNow } from "../lib/clock";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { columnExists } from "./schemaProbe";
import { resolveEnforcement, luxuryTaxFor, type DraftCapFlag } from "@shared/hosted/capEnforcement";
import { benchIsReserve, isBenchSeat, isScoringSlot, normalizeCustomSlots, reserveRosterOf } from "@shared/hosted/rosterSlots";
import { etDate } from "@shared/hosted/etTime";
import { fieldAt } from "@shared/hosted/jsonRead";
import { requireLeague } from "./rows";

/**
 * A hosted_contracts row as either model reads it: the original columns always, the 0064 columns only where
 * contractsV2On says they exist (a read through the original model leaves them out).
 */
type ContractRow = HostedContract & Partial<typeof hostedContractsV2.$inferSelect>;

export function contractsV2On(db: HostedDb): Promise<boolean> {
  return columnExists(db, "hosted_contracts", CONTRACT_V2_PROBE_COLUMN);
}

/** Every contract in a league as engine terms, slot attached. */
export async function loadContracts(db: HostedDb, leagueId: string, franchiseId?: string): Promise<ContractTerms[]> {
  const v2 = await contractsV2On(db);
  const table = v2 ? hostedContractsV2 : hostedContracts;
  const where = franchiseId ? and(eq(table.leagueId, leagueId), eq(table.franchiseId, franchiseId)) : eq(table.leagueId, leagueId);
  const rows: ContractRow[] = await db.select().from(table).where(where);
  const roster: { playerId: string; slot: string }[] = await db.select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId));
  const slotOf = new Map<string, string>(roster.map((r) => [r.playerId, r.slot]));
  return rows.map((r) => ({
    playerId: r.playerId, franchiseId: r.franchiseId, salary: Number(r.salary), years: Number(r.years), startSeason: Number(r.startSeason),
    escalatorPct: Number(r.escalatorPct ?? 0), escalator: v2 ? (r.escalator ?? null) as ContractTerms["escalator"] : null, options: v2 ? (r.options ?? []) as ContractTerms["options"] : [],
    retained: v2 ? (r.retained ?? []) as ContractTerms["retained"] : [], contractType: v2 ? (r.contractType ?? "standard") as ContractTerms["contractType"] : "standard",
    acquisitionRound: v2 ? r.acquisitionRound ?? null : null, slot: slotOf.get(r.playerId) ?? null,
  }));
}

/**
 * A league that counts the Bench as reserve and holds an Active Roster Cap: a row on the bench is seated
 * into the lineup automatically each day, and a player in the lineup is on the active roster. So the Active Roster Cap's
 * books (capSheets, the move check, the team's cap summary) read each bench row at the seat today's lineup gives him (the
 * day's seat, dayLineups.snapshotDay); a row not in today's lineup stays on the bench. The caller hands in the league it
 * already holds, so every other league returns its contracts as they are with no read at all.
 */
export async function withTodaysSeats(db: HostedDb, league: { id: string; settings?: unknown; seasonYear?: number | null }, contracts: ContractTerms[]): Promise<ContractTerms[]> {
  if (!benchIsReserve(reserveRosterOf(league.settings)) || hostedCapConfig(league.settings, Number(league.seasonYear))?.activeCap == null) return contracts;
  const custom = normalizeCustomSlots(fieldAt(league.settings, "roster", "customSlots") ?? fieldAt(league.settings, "customSlots"));
  const days = (await db.select({ assignments: hostedLineups.assignments }).from(hostedLineups)
    .where(and(eq(hostedLineups.leagueId, league.id), eq(hostedLineups.periodKey, `D${etDate(clockNow())}`)))) as { assignments: Record<string, string[]> | null }[];
  const seatOf = new Map<string, string>();
  for (const d of days) for (const [seat, ids] of Object.entries(d.assignments ?? {})) if (isScoringSlot(seat, custom)) for (const id of ids ?? []) seatOf.set(id, seat);
  return contracts.map((c) => (isBenchSeat(c.slot) && seatOf.has(c.playerId) ? { ...c, slot: seatOf.get(c.playerId)! } : c));
}

export async function loadLedger(db: HostedDb, leagueId: string): Promise<LedgerEntry[]> {
  const rows: Pick<typeof hostedCapLedger.$inferSelect, "franchiseId" | "season" | "entryType" | "amount" | "ref">[] = await db.select({ franchiseId: hostedCapLedger.franchiseId, season: hostedCapLedger.season, entryType: hostedCapLedger.entryType, amount: hostedCapLedger.amount, ref: hostedCapLedger.ref })
    .from(hostedCapLedger).where(eq(hostedCapLedger.leagueId, leagueId));
  // The player a row names (a cut's dead money carries ref.playerId), for the Front Office's charges; the sheets never read it.
  return rows.map((r) => {
    const playerId = fieldAt(r.ref, "playerId");
    return { franchiseId: r.franchiseId, season: Number(r.season), entryType: r.entryType, amount: Number(r.amount), playerId: typeof playerId === "string" && playerId ? playerId : null };
  });
}

/**Only teams still over the cap in `sheets` keep their flag.
 */
export async function draftCapFlagsFor(db: HostedDb, leagueId: string, season: number, sheets?: CapSheet[]): Promise<Record<string, DraftCapFlag>> {
  const rows: { payload: unknown; at: Date }[] = await db.select({ payload: hostedLeagueAudit.payload, at: hostedLeagueAudit.createdAt }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, leagueId), eq(hostedLeagueAudit.action, "draft_over_cap")));
  const latest = rows.filter((r) => Number(fieldAt(r.payload, "season")) === Number(season)).sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())[0];
  const teams = (fieldAt(latest?.payload, "teams") ?? {}) as Record<string, DraftCapFlag>;
  if (!sheets) return teams;
  const room = new Map(sheets.map((s) => [s.franchiseId, s.room]));
  return Object.fromEntries(Object.entries(teams).filter(([fid]) => (room.get(fid) ?? 0) < 0));
}

/**
 * Cap sheets for every franchise (or one) in a season, with any hard-cap draft flags still open. `opts.contracts` lets a
 * read swap the rows first (the Cap Sheet page's projected later season, capSheetPage).
 */
export async function capSheets(db: HostedDb, leagueId: string, season: number, franchiseId?: string, opts: { contracts?: (rows: ContractTerms[], league: HostedLeague) => Promise<ContractTerms[]> } = {}): Promise<{ season: number; sheets: CapSheet[]; legacy: boolean; draftFlags: Record<string, DraftCapFlag> }> {
  const league = await requireLeague(db, leagueId);
  const cap = hostedCapConfig(league.settings, league.seasonYear);
  if (!cap) throw err("cap_disabled", "league does not use a salary cap");
  const [loaded, ledger, franchises]: [ContractTerms[], LedgerEntry[], { id: string }[]] = await Promise.all([
    loadContracts(db, leagueId).then((c) => withTodaysSeats(db, league, c)), loadLedger(db, leagueId),
    db.select({ id: hostedFranchises.id }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)),
  ]);
  const contracts = opts.contracts ? await opts.contracts(loaded, league) : loaded;
  const ids: string[] = franchiseId ? [franchiseId] : franchises.map((f) => f.id);
  const sheets = ids.map((id) => buildCapSheet(id, contracts, ledger, cap, season));
  const draftFlags = await draftCapFlagsFor(db, leagueId, season, sheets).catch(() => ({}));
  return { season, legacy: !!cap.cutPenaltyTiers, sheets, draftFlags };
}

/**
 * Book a season's luxury tax (plan 3.4): each team over a soft cap owes its overage times the league's rate, written
 * against the next season's books. Null when the league taxes nothing or the season is already booked; else the
 * settings.cap.luxuryTaxBooked map with the season added, for the caller to save with its own write. The nightly
 * legality sweep books a finished season, and the rollover books one the sweep has not (KE17).
 */
export async function bookLuxuryTax(db: HostedDb, league: { id: string; settings?: unknown }, season: number): Promise<LuxuryTaxBooked | null> {
  const enf = resolveEnforcement(league.settings);
  const booked: LuxuryTaxBooked = luxuryTaxBookedOf(league.settings) ?? {};
  if (!hostedCapConfig(league.settings) || enf.mode !== "soft" || booked[String(season)]) return null;
  const sheets = (await capSheets(db, league.id, season)).sheets;
  for (const sh of sheets) { const tax = luxuryTaxFor(sh, enf); if (tax > 0) await db.insert(hostedCapLedger).values({ leagueId: league.id, franchiseId: sh.franchiseId, season: season + 1, entryType: "luxury_tax", amount: String(tax), ref: { overage: -sh.room, pct: enf.luxuryTaxPct, season } }); }
  return { ...booked, [String(season)]: true };
}

/**
 * Commissioner sets a rostered player's salary for the season (whole dollars or cents, 0 to 100000). Creates the row
 * when the player has none (an imported or pre-cap roster); the row is always this season's. In a contract league an
 * existing deal changes its salary only: its years, start season and type stay, so Generate and Convert Salaries never
 * extend a deal, revive one in the Decision Window or restart a paused rookie clock, and the contract history keeps the change.
 */
export async function setSalary(db: HostedDb, leagueId: string, playerId: string, salary: number, actorUserId: string) {
  if (!(Number.isFinite(salary) && salary >= 0 && salary <= 100_000)) throw err("bad_request", "salary must be 0 to 100000");
  const amount = Math.round(salary * 100) / 100;
  return db.transaction(async (tx: HostedDb) => {
    const league = await requireLeague(tx, leagueId);
    if (!hostedCapConfig(league.settings)) throw err("cap_disabled", "league does not use a salary cap");
    const [row] = await tx.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.playerId, playerId)));
    if (!row) throw err("not_rostered", "player is not on a roster in this league");
    const [existing] = await tx.select().from(hostedContracts).where(and(eq(hostedContracts.leagueId, leagueId), eq(hostedContracts.playerId, playerId)));
    const season = Number(league.seasonYear);
    let saved: HostedContract;
    const contracts = contractModeOn(league.settings);
    if (existing && contracts) {
      [saved] = await tx.update(hostedContracts).set({ salary: String(amount) }).where(eq(hostedContracts.id, existing.id)).returning();
      const before: ContractFacts = { playerId, franchiseId: String(existing.franchiseId), salary: Number(existing.salary), years: Number(existing.years), startSeason: Number(existing.startSeason) };
      const change = contractEditChange(before, { ...before, salary: amount }, hostedCapConfig(league.settings, season)?.config.capUnit ?? "$");
      if (change) await recordContractEvents(tx, league, [{ playerId, franchiseId: before.franchiseId, event: "edited", season, salary: amount, years: before.years, startSeason: before.startSeason, actorUserId, detail: { change, byCommissioner: true } }]);
    } else if (existing) [saved] = await tx.update(hostedContracts).set({ salary: String(amount), startSeason: season, franchiseId: row.franchiseId }).where(eq(hostedContracts.id, existing.id)).returning();
    else [saved] = await tx.insert(hostedContracts).values({ leagueId, franchiseId: row.franchiseId, playerId, salary: String(amount), years: 1, startSeason: season, escalatorPct: "0" }).returning();
    await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "salary_set", payload: { playerId, franchiseId: row.franchiseId, salary: amount, season, from: existing ? Number(existing.salary) : null } });
    return saved;
  });
}

/** Lock salary terms into a player's contract in this league (contractMode.SalaryTerms, Dec 1 2026), in the signing's transaction. */
export async function lockSigningTerms(tx: HostedDb, leagueId: string, playerId: string, terms: SalaryTerms): Promise<void> {
  if (!(await contractsV2On(tx))) return;
  await tx.update(hostedContractsV2).set({ escalator: termsEscalator(terms) }).where(and(eq(hostedContractsV2.leagueId, leagueId), eq(hostedContractsV2.playerId, String(playerId))));
}

/** Mark the deals a draft just signed as waiting for their years (contract mode's auction fill, in its transaction). */
export async function markYearsUnset(tx: HostedDb, contractIds: string[], nowMs = clockNow()): Promise<void> {
  if (!contractIds.length || !(await contractsV2On(tx))) return;
  await tx.update(hostedContractsV2).set({ contractType: CONTRACT_YEARS_UNSET, createdAt: new Date(nowMs), updatedAt: new Date(nowMs) }).where(inArray(hostedContractsV2.id, contractIds));
}

/**
 * Contract mode: a pickup the roster engine just signed (addPlayer, a waiver award) is an in-season
 * pickup, the 1-year deal that cuts free. In its transaction; nothing in other leagues or without the 0064 columns.
 */
export async function markPickupDeal(tx: HostedDb, league: { id: string; settings?: unknown }, franchiseId: string, playerId: string): Promise<void> {
  if (!contractModeOn(league.settings) || !(await contractsV2On(tx))) return;
  // The every-player-kept model: he floats on the league's own share from today, so it is locked in now.
  const terms = keptModel(league.settings) ? { escalator: termsEscalator(salaryTermsAtSigning(league.settings, "floating")) } : {};
  await tx.update(hostedContractsV2).set({ contractType: CONTRACT_PICKUP, ...terms })
    .where(and(eq(hostedContractsV2.leagueId, league.id), eq(hostedContractsV2.franchiseId, franchiseId), eq(hostedContractsV2.playerId, playerId)));
}

export interface ContractTermsResult { contract: ContractFacts; change: string; term: string; yearsLeft: number }

/**
 * The commissioner changes any contract in a contract league (D12, Nov 16 2026; setContractTerms restored from before
 * #2895): its salary, years, start season and type, within contractEditProblem's limits. The edit is free of the slot
 * limits a team's own pick follows, and sets the years of a deal still waiting for them. Logged for the league as
 * contract_edited with what changed and the reason (the activity feed shows it). `franchiseId` names the team holding
 * him where more than one does.
 */
export async function setContractTerms(db: HostedDb, leagueId: string, playerId: string, patch: ContractEdit, actorUserId: string, opts: { reason?: string | null; franchiseId?: string | null } = {}, nowMs = clockNow()): Promise<ContractTermsResult> {
  const reason = opts.reason ? String(opts.reason).trim().slice(0, 200) : null;
  return db.transaction(async (tx: HostedDb) => {
    const league = await requireLeague(tx, leagueId);
    if (!contractModeOn(league.settings)) throw err("no_contracts", "This league does not sign contracts. Set a salary on the Cap Sheet instead.");
    const season = Number(league.seasonYear);
    const v2 = await contractsV2On(tx);
    const table = v2 ? hostedContractsV2 : hostedContracts;
    const rows: ContractRow[] = await tx.select().from(table).where(and(eq(table.leagueId, leagueId), eq(table.playerId, String(playerId))));
    const row = opts.franchiseId ? rows.find((r) => String(r.franchiseId) === String(opts.franchiseId)) : rows[0];
    if (!row) throw err("not_found", "That player has no contract in this league.");
    const before: ContractFacts = { playerId: String(playerId), franchiseId: String(row.franchiseId), salary: Number(row.salary), years: Number(row.years), startSeason: Number(row.startSeason), contractType: v2 ? String(row.contractType ?? "standard") : "standard" };
    const problem = contractEditProblem(before, patch, season);
    if (problem) throw err("bad_request", problem);
    if (patch.contractType != null && !v2) throw err("not_ready", "Contract types are not switched on yet.");
    const after: ContractFacts = {
      ...before,
      salary: patch.salary != null ? Math.round(patch.salary * 100) / 100 : before.salary,
      years: patch.years ?? before.years,
      startSeason: patch.startSeason ?? before.startSeason,
      // A deal still waiting for its years has them now.
      contractType: patch.contractType ?? (before.contractType === CONTRACT_YEARS_UNSET ? "standard" : before.contractType),
    };
    // contractType is written as the edit leaves it (ContractFacts allows it to be absent; a 0064 row always has one).
    const set: Partial<Omit<typeof hostedContractsV2.$inferInsert, "contractType">> & { contractType?: string | null } = { salary: String(after.salary), years: after.years, startSeason: after.startSeason };
    if (v2) { set.contractType = after.contractType; set.updatedAt = new Date(nowMs); }
    // The kept model: the years pick the kind, so a commissioner's change of years moves the salary rule with
    // it (1 year floats, 2 or more is locked at the league's raise). A tag keeps its own.
    if (v2 && keptModel(league.settings) && after.years !== before.years && !TAG_CONTRACT_TYPES.has(String(after.contractType))) set.escalator = termsEscalator(keptTermsFor(league.settings, after.years));
    await tx.update(table).set(set).where(eq(table.id, row.id));
    const unit = hostedCapConfig(league.settings, season)?.config.capUnit ?? "$";
    const change = contractEditChange(before, after, unit);
    const [team] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, before.franchiseId));
    const name = (await playerNamesFor(tx, [String(playerId)]))[String(playerId)] ?? null;
    await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "contract_edited", payload: { playerId: String(playerId), name, franchiseId: before.franchiseId, franchiseName: team?.name ?? null, season, before, after, change, reason } });
    await recordContractEvents(tx, league, [{ playerId: String(playerId), franchiseId: before.franchiseId, event: "edited", season, salary: after.salary, years: after.years, startSeason: after.startSeason, actorUserId, detail: { change, reason, byCommissioner: true } }], nowMs);
    return { contract: after, change, term: contractTermLine(after), yearsLeft: contractYearsLeft(after, season) };
  });
}

// ── Contract facts (contract mode, Nov 16 2026; the rules are shared/hosted/contractMode.ts) ──

/** Every contract in the league (or one team's) as the contract rules read it. */
export async function contractFactsFor(db: HostedDb, leagueId: string, franchiseId?: string): Promise<ContractFacts[]> {
  const v2 = await contractsV2On(db);
  const table = v2 ? hostedContractsV2 : hostedContracts;
  const where = franchiseId ? and(eq(table.leagueId, leagueId), eq(table.franchiseId, franchiseId)) : eq(table.leagueId, leagueId);
  const rows: ContractRow[] = await db.select().from(table).where(where);
  return rows.map((r) => ({
    playerId: String(r.playerId), franchiseId: String(r.franchiseId), salary: Number(r.salary), years: Number(r.years), startSeason: Number(r.startSeason),
    contractType: v2 ? String(r.contractType ?? "standard") : "standard", signedAt: r.createdAt ?? null,
    terms: v2 ? termsFromEscalator(r.escalator) : null,
  }));
}

/** A player's contract in the words beside his salary: the deal, the years left this season and whether they are still unset. */
export interface ContractYears { years: number; startSeason: number; left: number; text: string; term: string; unset: boolean }

/**
 * Each listed player's contract years in a contract league, by player id; empty in any other league. A Copies league's
 * player held by two teams shows the first row (contract leagues run one copy).
 */
export async function contractYearsFor(db: HostedDb, league: { id: string; seasonYear: number; settings?: unknown }, playerIds?: readonly string[]): Promise<Map<string, ContractYears>> {
  const out = new Map<string, ContractYears>();
  if (!contractModeOn(league.settings)) return out;
  const want = playerIds ? new Set(playerIds.map(String)) : null;
  const season = Number(league.seasonYear);
  for (const c of await contractFactsFor(db, league.id)) {
    if ((want && !want.has(c.playerId)) || out.has(c.playerId)) continue;
    const left = contractYearsLeft(c, season);
    out.set(c.playerId, { years: c.years, startSeason: c.startSeason, left, text: contractYearsText(left), term: contractTermLine(c), unset: yearsUnset(c) });
  }
  return out;
}

// ── The books: five seasons and a what-if (contract mode, Nov 16 2026; restored from before #2895) ──

/** A contract league's five-season books: every team's sheet for each season, and the league's totals. */
export interface CapBooks {
  season: number;
  seasons: number[];
  capUnit: string;
  cap: HostedCapSettings;
  /** Each team's sheets, one per season, in order. */
  teams: Record<string, CapSheet[]>;
  league: LeagueSeasonTotals[];
  contracts: ContractTerms[];
}

/** A contract league's cap, or the books' refusal (409 no_contracts) for any other league. The Front Office reads it too. */
export function contractCapOf(league: { settings?: unknown; seasonYear?: number | null }): HostedCapSettings {
  if (!contractModeOn(league.settings)) throw err("no_contracts", "This league does not sign contracts. Its Cap Sheet shows one season at a time.");
  const cap = hostedCapConfig(league.settings, league.seasonYear);
  if (!cap) throw err("cap_disabled", "league does not use a salary cap");
  return cap;
}

async function contractLeagueCap(db: HostedDb, leagueId: string): Promise<{ league: HostedLeague; cap: HostedCapSettings }> {
  const league = await requireLeague(db, leagueId);
  return { league, cap: contractCapOf(league) };
}

/**
 * The books from the league's season (contract league step 1 item 5): each team's committed salary, dead money and room
 * for `count` seasons. Contracts project as they are (today's salary carried forward; a deal that runs out drops off); dead money shows in
 * the season it is booked to. Contract leagues only (409 no_contracts otherwise).
 */
export async function capYears(db: HostedDb, leagueId: string, count = CAP_BOOK_SEASONS): Promise<CapBooks> {
  const { league, cap } = await contractLeagueCap(db, leagueId);
  const season = Number(league.seasonYear);
  const n = Math.max(1, Math.min(CAP_BOOK_SEASONS, count));
  const [contracts, ledger, franchises]: [ContractTerms[], LedgerEntry[], { id: string }[]] = await Promise.all([
    loadContracts(db, leagueId), loadLedger(db, leagueId),
    db.select({ id: hostedFranchises.id }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)),
  ]);
  const teams = multiYearSheets(contracts, ledger, cap, season, franchises.map((f) => String(f.id)), n);
  return { season, seasons: bookSeasons(season, n), capUnit: cap.config.capUnit, cap, teams, league: leagueTotals(teams, season, n), contracts };
}

export interface CapWhatIf {
  season: number;
  seasons: number[];
  capUnit: string;
  franchiseId: string;
  before: CapSheet[];
  after: CapSheet[];
  /** The other teams in the trade, before and after. */
  others: { franchiseId: string; before: CapSheet[]; after: CapSheet[] }[];
  /** What the scenario did, one sentence each, ready to print. */
  notes: string[];
}

/**
 * What-if (restored capWhatIf): apply a scenario (cuts, signings, a trade of players under contract) to one team's books
 * in memory and return its sheets before and after for each season, plus the other side of any trade. Nothing is
 * written. Contract leagues only.
 */
export async function capWhatIf(db: HostedDb, leagueId: string, franchiseId: string, scenario: Scenario, count = CAP_BOOK_SEASONS): Promise<CapWhatIf> {
  const { league, cap } = await contractLeagueCap(db, leagueId);
  const problem = validateScenario(scenario, resolveContracts(league.settings).maxYears);
  if (problem) throw err("bad_scenario", problem);
  const season = Number(league.seasonYear);
  const n = Math.max(1, Math.min(CAP_BOOK_SEASONS, count));
  const [contracts, ledger, franchises]: [ContractTerms[], LedgerEntry[], { id: string; name: string }[]] = await Promise.all([
    loadContracts(db, leagueId), loadLedger(db, leagueId),
    db.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)),
  ]);
  const teamIds = new Set<string>(franchises.map((f) => String(f.id)));
  if (!teamIds.has(franchiseId)) throw err("not_found", "That team is not in this league.");
  const trade = (scenario.trade ?? []).filter((a) => teamIds.has(String(a.to)));
  const ids = [...(scenario.cuts ?? []), ...trade.map((a) => a.playerId)];
  const names = ids.length ? await playerNamesFor(db, ids) : {};
  const teams = Object.fromEntries(franchises.map((f) => [String(f.id), String(f.name)]));
  const r = applyScenario(contracts, ledger, cap, season, franchiseId, { ...scenario, trade }, { names, teams });
  const all = [franchiseId, ...r.teamsTouched];
  const before = multiYearSheets(contracts, ledger, cap, season, all, n);
  const after = multiYearSheets(r.contracts, r.ledger, cap, season, all, n);
  return {
    season, seasons: bookSeasons(season, n), capUnit: cap.config.capUnit, franchiseId, before: before[franchiseId], after: after[franchiseId],
    others: r.teamsTouched.map((id) => ({ franchiseId: id, before: before[id], after: after[id] })), notes: r.notes,
  };
}
