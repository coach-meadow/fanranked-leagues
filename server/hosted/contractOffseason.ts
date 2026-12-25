/**
 * A contract league's offseason, the I/O, over the pure rules in
 * shared/hosted/contractOffseason.ts:
 *
 *   - offseasonRead: the seven phases, the Decision Window, a team's held deals with Tag priced and Let Go, and who still
 *     owes a decision. The website's Team tab panel and the app read it;
 *   - decideContract: the one write for a decision (the website and the app both call it): Tag (the tag price, one a team
 *     a season, never two years running) or Let Go (into the Free-Agent Auction, through the rollover's releaseToPool).
 *     Rules v2: a request to extend or to tender is refused in plain words;
 *   - runContractOffseason: the hourly job's step (with Set Years' default): it lets go every deal still undecided when
 *     the Decision Window closes, and sends the window's opening and closing notices and the Roster Deadline's.
 *
 * Every decision is logged for the league (contract_tagged, contract_let_go; Undo Rollover reads them as contract
 * changes) and in the contract history (0135, behind its own guard).
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { hostedContractsV2 } from "../../shared/models/hostedContractsV2";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit, hostedNotifications } from "../../shared/models/hostedLeagues";
import { players } from "../../shared/models/players";
import type { Tender } from "@shared/hosted/contractRfa";
import { arbitrationOn, faAuctionModeOf, keptModel } from "@shared/hosted/keeperSalaryCap";
import { faAuctionCalendarHelp } from "@shared/hosted/blindAuction";
import {
  contractModeOn, resolveContracts, contractSlots, contractSlotsLine, contractTermLine, contractFinalSeason, CONTRACT_TYPE_LABELS, type ContractFacts, type ContractSlot,
  contractActiveIn, isFloatingDeal, keptTermsFor, lockPrice, lockProblem, lockYearsOpen, lockYearsProblem, lockedLine, termsEscalator, LOCK_WINDOW_CLOSED, MINORS_NO_CONTRACT,
} from "@shared/hosted/contractMode";
import {
  contractCalendar, decisionWindowOf, decisionChoices, decisionsLeftLine, owedByTeam, owedLine, owedTotals, heldForDecision, lastRolloverOf, tagPrice, tagProblem,
  decisionChatLine, decisionNoticeDue, rosterDeadlineNoticeDue, minorsSeat,
  CONTRACT_OFFSEASON_NOTICE, DECISION_HELP, KEPT_DECISION_HELP, DECISION_CLOSED, DECISION_NOT_HELD, EXTENSIONS_REMOVED, TENDERS_REMOVED,
  type ContractCalendar, type DecisionAction, type DecisionChoices, type DecisionWindow, type OwedTeam, type OffseasonNoticeStage,
} from "@shared/hosted/contractOffseason";
import { hostedCapConfig } from "@shared/hosted/contracts";
import { resolveCalendar } from "@shared/hosted/calendar";
import { leagueNoticePath } from "@shared/hosted/funRules";
import { ownMoveLockRefusal } from "@shared/hosted/leagueGuards";
import { etDate } from "@shared/hosted/etTime";
import { clockNow } from "../lib/clock";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { contractFactsFor, contractsV2On, capSheets } from "./contracts";
import { earnedDollarsFor } from "./playerValues";
import { frankSeasonPool, leagueFrankPricing } from "./leagueFrank";
import { recordContractEvents } from "./contractHistory";
import { releaseToPool, shiftCalendar } from "./rollover";
import { positionsFor } from "./keeperLedger";
import { postSystemMessage } from "./fun/onboarding";
import { notifyTeam } from "./notifyEvents";
import { playerNamesFor } from "./transactions";
import { tableExists } from "./schemaProbe";
import { notDemo } from "./demoLeagues";
import { lockLeague, requireLockedLeague, rosteredSlotsOf } from "./rows";

const modeOf = (league: any): "season" | "postseason" => (league.mode === "postseason" ? "postseason" : "season");

export async function teamsOf(db: HostedDb, leagueId: string): Promise<{ id: string; name: string; userId: string | null }[]> {
  return db.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId));
}

export async function rosteredOf(db: HostedDb, leagueId: string): Promise<Map<string, string | null>> {
  const rows = await rosteredSlotsOf(db, leagueId);
  return new Map(rows.map((r) => [`${r.franchiseId}:${r.playerId}`, r.slot ?? null] as [string, string | null]));
}

/** A player's line in a contract league's reads: his name, positions and MLB team, and (for the Front Office) his age and birth date as the players table has them. */
export interface ContractPlayerFacts { name: string; positions: string[]; mlbTeam: string | null; age: number | null; birthDate: string | null }

export async function playerFacts(db: HostedDb, ids: string[]): Promise<Map<string, ContractPlayerFacts>> {
  const out = new Map<string, ContractPlayerFacts>();
  if (!ids.length || !(await tableExists(db, "players"))) return out;
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await db.select({ id: players.id, name: players.name, positions: players.positions, team: players.team, age: players.age, birthDate: players.birthDate }).from(players).where(inArray(players.id, ids.slice(i, i + 500)));
    for (const r of rows) out.set(String(r.id), {
      name: String(r.name ?? r.id), positions: Array.isArray(r.positions) ? r.positions.map(String) : [], mlbTeam: r.team ?? null,
      age: r.age != null && Number.isFinite(Number(r.age)) ? Number(r.age) : null, birthDate: r.birthDate ? String(r.birthDate).slice(0, 10) : null,
    });
  }
  return out;
}

/** This season's tenders (restricted free agency, step 2b; none are written since rules v2), from the league log (the latest per player). contractRfa.ts reads them. */
export async function tendersOf(db: HostedDb, leagueId: string, season: number): Promise<(Tender & { name: string | null })[]> {
  const rows: any[] = await db.select({ payload: hostedLeagueAudit.payload, at: hostedLeagueAudit.createdAt }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, leagueId), eq(hostedLeagueAudit.action, "contract_tendered")));
  const out = new Map<string, Tender & { name: string | null }>();
  for (const r of rows) {
    if (Number(r.payload?.forSeason) !== season) continue;
    const t = { playerId: String(r.payload?.playerId ?? ""), franchiseId: String(r.payload?.franchiseId ?? ""), season, atMs: new Date(r.at).getTime(), name: r.payload?.name ?? null };
    const prev = out.get(t.playerId);
    if (!prev || t.atMs > prev.atMs) out.set(t.playerId, t);
  }
  return Array.from(out.values());
}

/** The tags this league has used, from its log: each team's tags by season, and each player's tagged seasons. */
async function tagsUsed(db: HostedDb, leagueId: string): Promise<{ franchiseId: string; playerId: string; forSeason: number }[]> {
  const rows: any[] = await db.select({ payload: hostedLeagueAudit.payload }).from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, leagueId), eq(hostedLeagueAudit.action, "contract_tagged")));
  return rows.map((r) => ({ franchiseId: String(r.payload?.franchiseId ?? ""), playerId: String(r.payload?.playerId ?? ""), forSeason: Number(r.payload?.forSeason) }));
}

/** The league's calendars for its offseason: this season's and next season's (saved dates a year on), with the contract defaults. */
export function calendarsOf(league: any): { cal: ReturnType<typeof resolveCalendar>; next: ReturnType<typeof resolveCalendar> } {
  const s: any = league.settings ?? {};
  const season = Number(league.seasonYear);
  // A blind daily Free-Agent Auction opens Dec 1 by default; a live one is a day in March.
  const opts = { contracts: true, blindAuction: faAuctionModeOf(s) === "blind" };
  return {
    cal: resolveCalendar(s.calendar, season, modeOf(league), opts),
    next: resolveCalendar(shiftCalendar(s.calendar), season + 1, modeOf(league), opts),
  };
}

/** The Decision Window for a league now. */
export function windowFor(league: any, nowMs = clockNow()): DecisionWindow {
  return decisionWindowOf(calendarsOf(league).cal, Number(league.seasonYear), lastRolloverOf(league.settings), etDate(nowMs));
}

/** Where the kept model reads last season's dollars earned (Player Values); tests pass their own. */
export type EarnedReader = (league: any, season: number) => Promise<ReadonlyMap<string, number>>;

/** Where Frank's dollars for a season come from (leagueFrank); tests pass their own. */
type FrankReader = (db: HostedDb, league: any, season: number) => Promise<ReadonlyMap<string, number>>;

/** Each player's dollars earned in the season before the league's season (the season a contract given now follows), or none. */
async function lastSeasonEarned(league: any, read: EarnedReader = earnedDollarsFor): Promise<ReadonlyMap<string, number>> {
  try { return await read(league, Number(league.seasonYear) - 1); } catch (e: any) { console.warn("[contractOffseason] earned:", e?.message ?? e); return new Map(); }
}

/** The held deals in a league: contracts that ran out before this season whose teams still hold the player. */
async function heldDeals(db: HostedDb, league: any): Promise<(ContractFacts & { slot: string | null })[]> {
  const season = Number(league.seasonYear);
  const [contracts, rostered] = await Promise.all([contractFactsFor(db, league.id), rosteredOf(db, league.id)]);
  return contracts.filter((c) => rostered.has(`${c.franchiseId}:${c.playerId}`) && heldForDecision(c, season))
    .map((c) => ({ ...c, slot: rostered.get(`${c.franchiseId}:${c.playerId}`) ?? null }));
}

// ── The read ─────────────────────────────────────────────────────────────────

/** What each held player earned last season and Frank's dollars for the season ahead, in the league's own settings. */
async function decisionWorth(db: HostedDb, league: any, playerIds: string[], read: { earned?: EarnedReader; frank?: FrankReader }): Promise<(playerId: string) => { earned: number | null; value: number | null }> {
  const frank = read.frank ?? (async (d, l, s) => frankSeasonPool(d, s, await leagueFrankPricing(l)));
  const none = new Map<string, number>();
  const [earned, values] = playerIds.length === 0 ? [none, none] : await Promise.all([
    lastSeasonEarned(league, read.earned),
    resolveContracts(league.settings).showValues ? frank(db, league, Number(league.seasonYear)).catch((e: any) => { console.warn("[contractOffseason] frank:", e?.message ?? e); return none; }) : none,
  ]);
  const num = (n: number | undefined) => (n != null && Number.isFinite(n) ? n : null);
  return (id) => ({ earned: num(earned.get(id)), value: num(values.get(id)) });
}

export interface DecisionPlayer {
  playerId: string; name: string; positions: string[]; mlbTeam: string | null;
  /** His age as the players table has it (null when unknown). */
  age: number | null;
  salary: number; term: string; finalSeason: number; contractType: string; typeLabel: string;
  choices: DecisionChoices;
  /** The kept model: his dollars earned last season, which a re-sign's price reads (null when none are on file or elsewhere). */
  earned?: number | null;
  /** The website's desktop table (`opts.worth`): what he earned last season, and Frank's dollars for the season ahead
   *  where the league shows Frank's values. Null when there is none on file; never part of a choice's price. */
  worth?: { earned: number | null; value: number | null };
}

/** The every-player-kept model: a floating player the team may lock into a contract now. */
export interface LockablePlayer {
  playerId: string; name: string; positions: string[]; mlbTeam: string | null;
  /** His age as the players table has it (null when unknown). */
  age: number | null;
  /** His salary now, and his dollars earned last season (null when none are on file). */
  salary: number; earned: number | null;
  /** What a contract given now starts at: the greater of the two. */
  price: number;
  /** The lengths with a slot open. */
  years: number[];
  /** Each length's salaries: "Locked 3 years at $20: $20, $22, $25." */
  lines: { years: number; line: string }[];
}

export interface OffseasonRead {
  /** The league runs contracts; false: show nothing. */
  on: boolean;
  /** The every-player-kept model: held deals can be re-signed and floating players locked. */
  kept: boolean;
  /** The team can lock floating players now (the window is open, or the commissioner acts). */
  canLock: boolean;
  /** The team's floating players, highest price first (kept model only; empty elsewhere). */
  lockable: LockablePlayer[];
  season: number;
  capUnit: string;
  calendar: ContractCalendar | null;
  window: DecisionWindow | null;
  teamId: string | null;
  teamName: string | null;
  /** The team can decide now (the window is open, or the commissioner acts while a deal is held). */
  canDecide: boolean;
  /** The team's held deals, highest salary first. */
  players: DecisionPlayer[];
  line: string;
  help: string;
  /** The team's slots in the new season. */
  slots: ContractSlot[];
  slotsLine: string;
  /** Who still owes a decision (team and count; names stay with the team and the commissioner). */
  owed: OwedTeam[];
  owedLine: string;
  /** The same as figures: how many teams still owe a decision, and how many decisions in all. */
  owedTeams: number;
  owedDecisions: number;
}

const OFF = { on: false, kept: false, canLock: false, lockable: [] as LockablePlayer[], capUnit: "$", calendar: null, window: null, teamId: null, teamName: null, canDecide: false, players: [], line: "", help: DECISION_HELP, slots: [], slotsLine: "", owed: [], owedLine: "", owedTeams: 0, owedDecisions: 0 };

/** Each choice for a team's held deals (the tag price or why not, and Let Go), for the read and the write. */
async function choicesFor(db: HostedDb, league: any, franchiseId: string, held: readonly (ContractFacts & { slot?: string | null })[], opts: { contracts?: ContractFacts[]; earned?: ReadonlyMap<string, number> } = {}): Promise<Map<string, DecisionChoices>> {
  const out = new Map<string, DecisionChoices>();
  if (!held.length) return out;
  const season = Number(league.seasonYear);
  const cap = hostedCapConfig(league.settings, season);
  if (!cap) return out;
  const rules = resolveContracts(league.settings);
  const contracts = opts.contracts ?? (await contractFactsFor(db, league.id));
  const tags = await tagsUsed(db, league.id);
  const teamTags = tags.filter((t) => t.franchiseId === franchiseId && t.forSeason === season).length;
  const positions = await positionsFor(db, contracts.map((c) => c.playerId));
  const pool = contracts.map((c) => ({ playerId: c.playerId, franchiseId: c.franchiseId, salary: c.salary, position: positions.get(c.playerId)?.[0] ?? null }));
  // The every-player-kept model: a held deal can be re-signed from an open slot at the greater of earned and salary.
  const kept = keptModel(league.settings);
  const slots = kept ? contractSlots(league.settings, (await teamsOf(db, league.id)).length, contracts, franchiseId, season) : [];
  const earned = kept ? opts.earned ?? new Map<string, number>() : new Map<string, number>();
  for (const c of held) {
    const problem = tagProblem({ on: rules.tags, teamTagsThisSeason: teamTags, tagSeasons: tags.filter((t) => t.playerId === c.playerId).map((t) => t.forSeason), season });
    const pos = positions.get(c.playerId)?.[0] ?? "";
    const resign = kept ? { years: lockYearsOpen(slots, rules.maxYears), price: lockPrice(c.salary, earned.get(c.playerId)), ...(minorsSeat(c.slot) ? { why: MINORS_NO_CONTRACT } : {}) } : undefined;
    out.set(c.playerId, decisionChoices({ season, tag: { problem, price: problem ? null : tagPrice(pos, c.salary, pool, season, cap.config) }, ...(resign ? { resign } : {}), unit: cap.config.capUnit }));
  }
  return out;
}

/**
 * The contract offseason for one team (the website's Team tab panel and the app): the phases, the Decision Window, the
 * team's held deals with each choice priced, and who still owes a decision. `commissioner`: the commissioner may decide
 * for any team while a deal is held, window open or not.
 */
export async function offseasonRead(db: HostedDb, league: any, franchiseId: string | null, opts: { nowMs?: number; commissioner?: boolean; earned?: EarnedReader; /** Send each held player's worth (the website's table). */ worth?: boolean; frank?: FrankReader } = {}): Promise<OffseasonRead> {
  const season = Number(league.seasonYear);
  if (!contractModeOn(league.settings)) return { ...OFF, season };
  const nowMs = opts.nowMs ?? clockNow();
  const today = etDate(nowMs);
  const { cal, next } = calendarsOf(league);
  const last = lastRolloverOf(league.settings);
  const calendar = contractCalendar({ cal, next, season, last, today, arbitration: arbitrationOn(league.settings), faAuctionHelp: faAuctionCalendarHelp(league.settings), faAuctionDaily: faAuctionModeOf(league.settings) === "blind" });
  const window = decisionWindowOf(cal, season, last, today);
  const unit = hostedCapConfig(league.settings, season)?.config.capUnit ?? "$";
  const [teams, contracts, held] = await Promise.all([teamsOf(db, league.id), contractFactsFor(db, league.id), heldDeals(db, league)]);
  const owed = owedByTeam(held, teams);
  const team = franchiseId ? teams.find((t) => t.id === franchiseId) ?? null : null;
  const kept = keptModel(league.settings);
  const base = { ...OFF, on: true, kept, season, capUnit: unit, calendar, window, owed, owedLine: owedLine(owed), owedTeams: owedTotals(owed).teams, owedDecisions: owedTotals(owed).decisions, help: kept ? KEPT_DECISION_HELP : DECISION_HELP };
  if (!team) return base;
  const mine = held.filter((c) => c.franchiseId === team.id).sort((a, b) => b.salary - a.salary);
  const slots = contractSlots(league.settings, teams.length, contracts, team.id, season);
  const earned = kept ? await lastSeasonEarned(league, opts.earned) : new Map<string, number>();
  // A player in a Minors spot is never offered a contract, so he is not on the list to lock.
  const seats = kept ? await rosteredOf(db, league.id) : new Map<string, string | null>();
  const floating = kept ? contracts.filter((c) => c.franchiseId === team.id && isFloatingDeal(c) && contractActiveIn(c, season) && seats.has(`${c.franchiseId}:${c.playerId}`) && !minorsSeat(seats.get(`${c.franchiseId}:${c.playerId}`))) : [];
  const [choices, facts] = await Promise.all([choicesFor(db, league, team.id, mine, { contracts, earned }), playerFacts(db, [...mine, ...floating].map((c) => c.playerId))]);
  const list: DecisionPlayer[] = mine.filter((c) => choices.has(c.playerId)).map((c) => {
    const f = facts.get(c.playerId);
    const type = c.contractType ?? "standard";
    return { playerId: c.playerId, name: f?.name ?? c.playerId, positions: f?.positions ?? [], mlbTeam: f?.mlbTeam ?? null, age: f?.age ?? null, salary: c.salary, term: contractTermLine(c), finalSeason: contractFinalSeason(c), contractType: type, typeLabel: CONTRACT_TYPE_LABELS[type] ?? type, choices: choices.get(c.playerId)!, ...(kept ? { earned: Number.isFinite(earned.get(c.playerId)) ? earned.get(c.playerId)! : null } : {}) };
  });
  if (opts.worth) {
    const worthOf = await decisionWorth(db, league, list.map((p) => p.playerId), opts);
    for (const p of list) p.worth = worthOf(p.playerId);
  }
  const canDecide = list.length > 0 && (window.open || !!opts.commissioner);
  const maxYears = resolveContracts(league.settings).maxYears;
  const open = lockYearsOpen(slots, maxYears);
  const lockTerms = keptTermsFor(league.settings, 2);
  const lockable: LockablePlayer[] = floating.map((c) => {
    const f = facts.get(c.playerId);
    const got = earned.get(c.playerId);
    const price = lockPrice(c.salary, got);
    return { playerId: c.playerId, name: f?.name ?? c.playerId, positions: f?.positions ?? [], mlbTeam: f?.mlbTeam ?? null, age: f?.age ?? null, salary: c.salary, earned: got != null && Number.isFinite(got) ? got : null, price, years: open, lines: open.map((y) => ({ years: y, line: lockedLine(price, y, lockTerms, unit) })) };
  }).sort((a, b) => b.price - a.price || a.name.localeCompare(b.name));
  return {
    ...base, teamId: team.id, teamName: team.name, canDecide, players: list, slots, slotsLine: contractSlotsLine(slots),
    lockable, canLock: kept && lockable.length > 0 && (window.open || !!opts.commissioner),
    line: list.length ? `${decisionsLeftLine(list.length)} ${window.line}` : window.rolled ? decisionsLeftLine(0) : window.line,
  };
}

// ── The write ────────────────────────────────────────────────────────────────

/** `years` is unused since rules v2 (only an extension carried it); the app's request still sends the field. */
export interface DecisionAsk { action: DecisionAction; years?: number | null }
export interface DecisionResult { playerId: string; name: string; action: DecisionAction; salary: number | null; years: number | null; term: string | null; line: string }

/**
 * A decision on one held deal (the website's and the app's one write): the team holding him, while the Decision Window is
 * open; the commissioner (`byCommissioner`) for any team while the deal is held. One write at a time per league (the
 * league row is locked), so a team never tags twice. Tag or Let Go: a request to extend or to tender (rules v2) is
 * refused, whoever asks.
 */
export async function decideContract(db: HostedDb, league: { id: string }, franchiseId: string, playerId: string, ask: DecisionAsk, actorUserId: string, nowMs = clockNow(), opts: { byCommissioner?: boolean; earned?: EarnedReader } = {}): Promise<DecisionResult> {
  if (!(await contractsV2On(db))) throw err("not_ready", "Contract decisions are not switched on yet.");
  if (ask.action === "tender") throw err("no_rfa", TENDERS_REMOVED);
  if (!["tag", "let_go", "extend", "resign"].includes(String(ask.action))) throw err("bad_request", "Pick Tag or Let Go.");
  const out = await db.transaction(async (tx) => {
    const fresh = await requireLockedLeague(tx, league.id);
    if (!contractModeOn(fresh.settings)) throw err("no_contracts", "This league does not sign contracts.");
    // The every-player-kept model re-signs a contract that ran out; the app's older request names it extend.
    // Everywhere else an extension (and a re-sign) is refused, as since rules v2.
    const resign = ask.action === "resign" || ask.action === "extend";
    if (resign && !keptModel(fresh.settings)) throw err("no_extensions", EXTENSIONS_REMOVED);
    { const locked = opts.byCommissioner ? null : ownMoveLockRefusal(fresh.settings, franchiseId); if (locked) throw err("team_locked", locked); }
    const season = Number(fresh.seasonYear);
    const held = (await heldDeals(tx, fresh)).filter((c) => c.franchiseId === String(franchiseId));
    const c = held.find((x) => x.playerId === String(playerId));
    if (!c) {
      const any = (await contractFactsFor(tx, fresh.id, String(franchiseId))).some((x) => x.playerId === String(playerId));
      throw err(any ? "not_held" : "not_found", any ? DECISION_NOT_HELD : "That player is not under contract with this team.");
    }
    const window = windowFor(fresh, nowMs);
    if (!window.open && !opts.byCommissioner) throw err("window_closed", DECISION_CLOSED);
    const teams = await teamsOf(tx, fresh.id);
    const team = teams.find((t) => t.id === String(franchiseId))?.name ?? "A team";
    const name = (await playerNamesFor(tx, [String(playerId)]))[String(playerId)] ?? String(playerId);
    const cap = hostedCapConfig(fresh.settings, season);
    const unit = cap?.config.capUnit ?? "$";
    const base = { playerId: String(playerId), name, franchiseId: String(franchiseId), franchiseName: team, season, byCommissioner: !!opts.byCommissioner, from: c.salary };
    const where = and(eq(hostedContractsV2.leagueId, fresh.id), eq(hostedContractsV2.franchiseId, String(franchiseId)), eq(hostedContractsV2.playerId, String(playerId)));
    const detail = opts.byCommissioner ? { byCommissioner: true } : {};
    let result: DecisionResult;
    if (resign) {
      const years = Number(ask.years);
      const rules = resolveContracts(fresh.settings);
      const contracts = await contractFactsFor(tx, fresh.id);
      const slots = contractSlots(fresh.settings, (await teamsOf(tx, fresh.id)).length, contracts, String(franchiseId), season);
      if (minorsSeat(c.slot)) throw err("in_minors", MINORS_NO_CONTRACT);
      const problem = lockYearsProblem(slots, years, rules.maxYears);
      if (problem) throw err("no_slot", problem);
      const salary = lockPrice(c.salary, (await lastSeasonEarned(fresh, opts.earned)).get(String(playerId)));
      const terms = keptTermsFor(fresh.settings, years);
      await tx.update(hostedContractsV2).set({ salary: String(salary), years, startSeason: season, contractType: "standard", escalator: termsEscalator(terms), updatedAt: new Date(nowMs) }).where(where);
      await tx.insert(hostedLeagueAudit).values({ createdAt: new Date(nowMs), leagueId: fresh.id, actorUserId, action: "contract_resigned", payload: { ...base, salary, years } });
      await recordContractEvents(tx, fresh, [{ playerId: String(playerId), franchiseId: String(franchiseId), event: "resigned", season, salary, years, startSeason: season, actorUserId, detail: { ...detail, from: c.salary, terms } }], nowMs);
      result = { playerId: String(playerId), name, action: "resign", salary, years, term: contractTermLine({ years, startSeason: season }), line: decisionChatLine({ team, player: name, action: "resign", salary, years, season }, unit) };
    } else if (ask.action === "let_go") {
      await releaseToPool(tx, fresh.id, [{ franchiseId: String(franchiseId), playerId: String(playerId), why: "contract_let_go", slot: c.slot }], { season }, nowMs);
      await tx.insert(hostedLeagueAudit).values({ createdAt: new Date(nowMs), leagueId: fresh.id, actorUserId, action: "contract_let_go", payload: base });
      await recordContractEvents(tx, fresh, [{ playerId: String(playerId), franchiseId: String(franchiseId), event: "let_go", season, salary: c.salary, years: c.years, startSeason: c.startSeason, actorUserId, detail }], nowMs);
      result = { playerId: String(playerId), name, action: "let_go", salary: null, years: null, term: null, line: decisionChatLine({ team, player: name, action: "let_go", season }, unit) };
    } else {
      if (!cap) throw err("cap_disabled", "league does not use a salary cap");
      const choices = (await choicesFor(tx, fresh, String(franchiseId), [c])).get(String(playerId))!;
      if (!choices.tag.allowed) throw err("no_tag", choices.tag.why ?? "He cannot be tagged.");
      const salary = Number(choices.tag.salary);
      await tx.update(hostedContractsV2).set({ salary: String(salary), years: 1, startSeason: season, contractType: "franchise", updatedAt: new Date(nowMs) }).where(where);
      await tx.insert(hostedLeagueAudit).values({ createdAt: new Date(nowMs), leagueId: fresh.id, actorUserId, action: "contract_tagged", payload: { ...base, salary, forSeason: season } });
      await recordContractEvents(tx, fresh, [{ playerId: String(playerId), franchiseId: String(franchiseId), event: "tagged", season, salary, years: 1, startSeason: season, actorUserId, detail: { ...detail, from: c.salary } }], nowMs);
      result = { playerId: String(playerId), name, action: "tag", salary, years: 1, term: contractTermLine({ years: 1, startSeason: season }), line: decisionChatLine({ team, player: name, action: "tag", salary, season }, unit) };
    }
    return result;
  });
  await postSystemMessage(db, league.id, out.line).catch(() => {});
  return out;
}

export interface LockResult { playerId: string; name: string; salary: number; years: number; term: string; line: string; slots: ContractSlot[] }

/**
 * The every-player-kept model: lock a floating player into a contract of `years` (2 to the longest),
 * from an open slot of that length, at the greater of what he earned last season and his salary, rising each season by
 * the league's yearly raise. The team holding him while the offseason window (the Decision Window) is open; the
 * commissioner (`byCommissioner`) for any team at any time. One write at a time per league (the league row is locked),
 * so two locks never share the last slot.
 */
export async function lockContract(db: HostedDb, league: { id: string }, franchiseId: string, playerId: string, years: number, actorUserId: string, nowMs = clockNow(), opts: { byCommissioner?: boolean; earned?: EarnedReader } = {}): Promise<LockResult> {
  if (!(await contractsV2On(db))) throw err("not_ready", "Contracts are not switched on yet.");
  const out = await db.transaction(async (tx) => {
    const fresh = await requireLockedLeague(tx, league.id);
    if (!keptModel(fresh.settings)) throw err("no_locks", "This league's contracts are signed after the auction. There is nothing to lock.");
    { const locked = opts.byCommissioner ? null : ownMoveLockRefusal(fresh.settings, franchiseId); if (locked) throw err("team_locked", locked); }
    const season = Number(fresh.seasonYear);
    const contracts = await contractFactsFor(tx, fresh.id);
    const c = contracts.find((x) => x.playerId === String(playerId) && x.franchiseId === String(franchiseId) && contractActiveIn(x, season));
    if (!c) throw err("not_found", "That player is not on this team.");
    const teams = await teamsOf(tx, fresh.id);
    const rules = resolveContracts(fresh.settings);
    const slots = contractSlots(fresh.settings, teams.length, contracts, String(franchiseId), season);
    const open = windowFor(fresh, nowMs).open || !!opts.byCommissioner;
    const minors = minorsSeat((await rosteredOf(tx, fresh.id)).get(`${franchiseId}:${playerId}`));
    const problem = lockProblem({ open, contract: c, slots, years: Number(years), maxYears: rules.maxYears, minors });
    if (problem) throw err(!open ? "window_closed" : problem === MINORS_NO_CONTRACT ? "in_minors" : "no_slot", problem === LOCK_WINDOW_CLOSED ? "Contracts can be given only while the offseason window is open." : problem);
    const salary = lockPrice(c.salary, (await lastSeasonEarned(fresh, opts.earned)).get(String(playerId)));
    const terms = keptTermsFor(fresh.settings, years);
    await tx.update(hostedContractsV2).set({ salary: String(salary), years, startSeason: season, contractType: "standard", escalator: termsEscalator(terms), updatedAt: new Date(nowMs) })
      .where(and(eq(hostedContractsV2.leagueId, fresh.id), eq(hostedContractsV2.franchiseId, String(franchiseId)), eq(hostedContractsV2.playerId, String(playerId))));
    const team = teams.find((t) => t.id === String(franchiseId))?.name ?? "A team";
    const name = (await playerNamesFor(tx, [String(playerId)]))[String(playerId)] ?? String(playerId);
    await tx.insert(hostedLeagueAudit).values({ createdAt: new Date(nowMs), leagueId: fresh.id, actorUserId, action: "contract_locked", payload: { playerId: String(playerId), name, franchiseId: String(franchiseId), franchiseName: team, season, years, salary, from: c.salary, byCommissioner: !!opts.byCommissioner } });
    await recordContractEvents(tx, fresh, [{ playerId: String(playerId), franchiseId: String(franchiseId), event: "locked", season, salary, years, startSeason: season, actorUserId, detail: { from: c.salary, terms, ...(opts.byCommissioner ? { byCommissioner: true } : {}) } }], nowMs);
    const after = contracts.map((x) => (x === c ? { ...x, salary, years, startSeason: season, contractType: "standard", terms } : x));
    const unit = hostedCapConfig(fresh.settings, season)?.config.capUnit ?? "$";
    return { playerId: String(playerId), name, salary, years, term: contractTermLine({ years, startSeason: season }), line: decisionChatLine({ team, player: name, action: "lock", salary, years, season }, unit), slots: contractSlots(fresh.settings, teams.length, after, String(franchiseId), season) };
  });
  await postSystemMessage(db, league.id, out.line).catch(() => {});
  return out;
}

// ── The job ──────────────────────────────────────────────────────────────────

const LIVE_STATES = ["setup", "predraft", "drafting", "in_season", "offseason"];

/** Let go every deal still held once the league's Decision Window has closed (the job; one league). Returns how many. */
export async function closeDecisionWindow(db: HostedDb, leagueId: string, nowMs = clockNow()): Promise<number> {
  const out = await db.transaction(async (tx) => {
    const fresh = await lockLeague(tx, leagueId);
    if (!fresh || !contractModeOn(fresh.settings) || !windowFor(fresh, nowMs).closed) return { n: 0, names: [] as string[] };
    const held = await heldDeals(tx, fresh);
    if (!held.length) return { n: 0, names: [] as string[] };
    const season = Number(fresh.seasonYear);
    const teams = new Map((await teamsOf(tx, fresh.id)).map((t) => [t.id, t.name]));
    const names = await playerNamesFor(tx, held.map((c) => c.playerId));
    await releaseToPool(tx, fresh.id, held.map((c) => ({ franchiseId: c.franchiseId, playerId: c.playerId, why: "contract_let_go", slot: c.slot })), { season, auto: true }, nowMs);
    for (const c of held) {
      await tx.insert(hostedLeagueAudit).values({ createdAt: new Date(nowMs), leagueId: fresh.id, actorUserId: "system", action: "contract_let_go", payload: { playerId: c.playerId, name: (names as any)[c.playerId] ?? null, franchiseId: c.franchiseId, franchiseName: teams.get(c.franchiseId) ?? null, season, auto: true, from: c.salary } });
    }
    await recordContractEvents(tx, fresh, held.map((c) => ({ playerId: c.playerId, franchiseId: c.franchiseId, event: "let_go" as const, season, salary: c.salary, years: c.years, startSeason: c.startSeason, actorUserId: "system", detail: { auto: true } })), nowMs);
    return { n: held.length, names: held.map((c) => (names as any)[c.playerId] ?? c.playerId) };
  });
  if (out.n) await postSystemMessage(db, leagueId, `The Decision Window closed. ${out.n === 1 ? "1 player whose deal ran out goes" : `${out.n} players whose deals ran out go`} into the Free-Agent Auction: ${out.names.join(", ")}.`).catch(() => {});
  return out.n;
}

/** The notices already sent for a stage this season, by team. */
async function noticesSent(db: HostedDb, leagueId: string, season: number, stage: OffseasonNoticeStage): Promise<Set<string>> {
  const rows: any[] = await db.select({ payload: hostedNotifications.payload }).from(hostedNotifications)
    .where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, CONTRACT_OFFSEASON_NOTICE), sql`${hostedNotifications.payload}->>'season' = ${String(season)}`, sql`${hostedNotifications.payload}->>'stage' = ${stage}`));
  return new Set(rows.map((r) => String(r.payload?.forFranchiseId ?? "")));
}

/** The Decision Window's notice due now (opened, or closing in 2 days) to each team still holding undecided deals, once each. */
async function decisionNotices(db: HostedDb, league: any, nowMs: number): Promise<number> {
  const window = windowFor(league, nowMs);
  const stage = decisionNoticeDue(window);
  if (!stage) return 0;
  const season = Number(league.seasonYear);
  const held = await heldDeals(db, league);
  if (!held.length) return 0;
  const sent = await noticesSent(db, league.id, season, stage);
  let n = 0;
  for (const t of await teamsOf(db, league.id)) {
    const count = held.filter((c) => c.franchiseId === t.id).length;
    if (!count || sent.has(t.id)) continue;
    if (await notifyTeam(db, league.id, t, CONTRACT_OFFSEASON_NOTICE, { stage, season: String(season), forFranchiseId: t.id, count, closesOn: window.closesOn, leagueName: league.name, url: leagueNoticePath(league.id, "team") }, { nowMs })) n++;
  }
  return n;
}

/** The Roster Deadline's notice (3 days out) to each team over the cap, once each. */
async function rosterDeadlineNotices(db: HostedDb, league: any, nowMs: number): Promise<number> {
  const { cal } = calendarsOf(league);
  const season = Number(league.seasonYear);
  if (!rosterDeadlineNoticeDue(cal, etDate(nowMs)) || !hostedCapConfig(league.settings, season)) return 0;
  const { sheets } = await capSheets(db, league.id, season);
  const over = sheets.filter((s) => s.room < 0);
  if (!over.length) return 0;
  const sent = await noticesSent(db, league.id, season, "roster_deadline");
  const teams = new Map((await teamsOf(db, league.id)).map((t) => [t.id, t]));
  const unit = hostedCapConfig(league.settings, season)?.config.capUnit ?? "$";
  let n = 0;
  for (const s of over) {
    const t = teams.get(s.franchiseId);
    if (!t || sent.has(t.id)) continue;
    if (await notifyTeam(db, league.id, t, CONTRACT_OFFSEASON_NOTICE, { stage: "roster_deadline", season: String(season), forFranchiseId: t.id, deadline: cal.rosterDeadline, over: Math.round(-s.room * 100) / 100, unit, leagueName: league.name, url: leagueNoticePath(league.id, "team") }, { nowMs })) n++;
  }
  return n;
}

/**
 * The hourly step for every live contract league (never a demo or sample league): let go the deals left undecided when
 * the Decision Window closed, then send the notices due. Safe to rerun: a held deal is let go once, and each notice goes
 * once a team a stage a season.
 */
export async function runContractOffseason(db: HostedDb, nowMs = clockNow()): Promise<{ leagues: number; letGo: number; notices: number }> {
  const leagues = await db.select().from(hostedLeagues).where(and(
    inArray(hostedLeagues.state, LIVE_STATES), sql`${hostedLeagues.visibility} <> 'sample'`, notDemo(),
    sql`${hostedLeagues.settings}->'keepers'->'contracts'->>'enabled' = 'true'`,
  ));
  let seen = 0, letGo = 0, notices = 0;
  for (const league of leagues) {
    if (!contractModeOn(league.settings)) continue;
    seen++;
    try {
      letGo += await closeDecisionWindow(db, league.id, nowMs);
      notices += await decisionNotices(db, league, nowMs);
      notices += await rosterDeadlineNotices(db, league, nowMs);
    } catch (e: any) {
      console.warn(`[contract-offseason] ${league.id}:`, e?.message ?? e);
    }
  }
  return { leagues: seen, letGo, notices };
}
