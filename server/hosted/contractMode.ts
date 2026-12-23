/**
 * Contract mode's I/O, over the pure rules in shared/hosted/contractMode.ts:
 *
 *   - contractFactsFor: every contract in a league as the rules read it (hosted_contracts' years, start season, type and
 *     when it was signed). The contract facts later steps read (cap sheet, cut preview, contract card, history).
 *   - contractYearsFor: each player's years left this season, for the views that print them (team, trade).
 *   - Set Years: the read (a team's unset deals and its contract slots) and the write (setContractYears), the one write
 *     the website and the app both call; finalizeContractYears is the job that makes an unset deal the 1-year deal it
 *     already is once its time is up (rules v2: the season's start or the league's days after the auction).
 *   - the rollover's contract plan with the escalator's raises (contractRolloverPlanFor), and with names for the
 *     preview (contractRolloverFor).
 *
 * The commissioner's edit of a contract is the salary store's (server/hosted/contracts.ts setContractTerms). Contract
 * types live on the 0064 columns (contract_type), applied in production on Sep 3 2026; without them (the probe), every
 * deal reads as set and Set Years is refused.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { hostedContractsV2 } from "../../shared/models/hostedContractsV2";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { players } from "../../shared/models/players";
import {
  contractModeOn, resolveContracts, contractSlots, contractActiveIn, contractRolloverPlan, contractSlotsLine, assignYearsWindow, rolloverRaises, rolloverRaisesCount,
  setYearsDeadlineMs, setYearsOpen, setYearsLapsed, setYearsProblem, setYearsLine, setYearsPlayerNote, setYearsHelp, hoursLeft, contractSignedLine, contractTermLine, yearsUnset,
  salaryKindsOffered, salaryKindLabel, salaryKindLine, salaryKindProblem, defaultSalaryKind, salaryTermsAtSigning, termsEscalator, keptExpiring, keptKindFor,
  keptPickDeadlineMs, keptPickLine, keptTermsFor, lockedSalaryAhead, timeLeftWords, KEPT_ASSIGN_HELP, MINORS_NO_CONTRACT,
  keptRosterRow, keptRosterLegend, isLockedDeal, KEPT_DEAL_WORDS, KEPT_ROSTER_FILTERS, type KeptRosterRow, type KeptRosterKind, type KeptRosterFilterKey,
  CONTRACT_YEARS_UNSET, setYearsClosed, SET_YEARS_DONE, type ContractFacts, type ContractSlot, type ContractRolloverPlan, type RolloverRaises, type SalaryRaise,
} from "../../shared/hosted/contractMode";
import { hostedCapConfig, capTotalFor } from "../../shared/hosted/contracts";
import { keptModel } from "../../shared/hosted/keeperSalaryCap";
import { fmtMoney } from "../../shared/hosted/money";
import { rolloverPlanWithRookieClock, rookieClockSlot, minorsSeat, lastRolloverOf } from "../../shared/hosted/contractOffseason";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { ownMoveLockRefusal } from "../../shared/hosted/leagueGuards";
import { hostedLineups } from "../../shared/models/hostedRosters";
import { clockNow } from "../lib/clock";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { contractsV2On, contractFactsFor, capSheets, loadContracts } from "./contracts";
import { tableExists } from "./schemaProbe";
import { postSystemMessage } from "./fun/onboarding";
import { recordContractEvents } from "./contractHistory";
import { playerNamesFor } from "./transactions";
import { notDemoLeague } from "./demoLeagues";
import { requireLockedLeague } from "./rows";

/** The contract facts readers (the store holds them, so the roster and trade engines read them without this module). */
export { contractFactsFor, contractYearsFor, type ContractYears } from "./contracts";

async function franchisesOf(db: HostedDb, leagueId: string): Promise<{ id: string; name: string }[]> {
  return (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId));
}

async function playerFacts(db: HostedDb, ids: string[]): Promise<Map<string, { name: string; positions: string[]; mlbTeam: string | null; age: number | null }>> {
  const out = new Map<string, { name: string; positions: string[]; mlbTeam: string | null; age: number | null }>();
  if (!ids.length || !(await tableExists(db, "players"))) return out;
  try {
    const rows: any[] = await (db as any).select({ id: players.id, name: players.name, positions: players.positions, team: players.team, age: players.age }).from(players).where(inArray(players.id, ids));
    for (const r of rows) out.set(String(r.id), { name: String(r.name ?? r.id), positions: Array.isArray(r.positions) ? r.positions.map(String) : [], mlbTeam: r.team ?? null, age: r.age != null && Number.isFinite(Number(r.age)) ? Number(r.age) : null });
  } catch { /* names are a convenience */ }
  return out;
}

// ── Set Years ────────────────────────────────────────────────────────────────

export interface SetYearsPlayer {
  playerId: string; name: string; positions: string[]; mlbTeam: string | null;
  salary: number;
  /** When his time to pick ends (ISO), and the hours left, rounded up. */
  deadline: string; hoursLeft: number;
  /** The lengths the team can pick for him now (its slots left), 1 always. */
  choices: number[];
  /** "$45 to start · 6 days left". */
  note: string;
  /** The kept model: the years picked so far (1 = floats), null while unpicked; a pick can change until the deadline. */
  current?: number | null;
  /** The kept model: each choice's salary in words ("Floats: $24 this season...", "Locked 3 years at $24: $24, $27, $30."). */
  lines?: { years: number; line: string }[];
}

/** A contract type a team can pick when it gives a player his years (Team's Choice), with its rule in words. */
export interface SetYearsKind { kind: "floating" | "static"; label: string; line: string }

export interface SetYearsRead {
  /** The league runs contracts; false: show nothing. */
  on: boolean;
  teamId: string | null;
  teamName: string | null;
  season: number;
  maxYears: number;
  /** The team's slots this season, longest first; 1-year deals last with no count. */
  slots: ContractSlot[];
  slotsLine: string;
  /** The team's deals whose years are still open to pick, soonest deadline first. */
  players: SetYearsPlayer[];
  line: string;
  help: string;
  /**
   * The contract types the team picks from with the years: both under Team's Choice, else the league's
   * one, which the write uses without asking. Each locks into the contract the day it is signed.
   */
  kinds: SetYearsKind[];
  /** The kept model: startup picks run here, picks change until the deadline, and the years pick the kind. */
  kept?: boolean;
  /** The kept model: the team's locked salaries ahead, season by season (floating ones are set each winter). */
  lockedAhead?: { season: number; amount: number; /** Of the team salary cap, 0 to 100. */ capPct: number }[];
  /** The kept model: the team salary cap the locked salaries are measured against. */
  cap?: number;
}

const OFF: Omit<SetYearsRead, "season" | "help"> = { on: false, teamId: null, teamName: null, maxYears: 1, slots: [], slotsLine: "", players: [], line: "", kinds: [] };

/** The contract types a team picks from, in words. */
const kindsOf = (settings: unknown): SetYearsKind[] => salaryKindsOffered(settings).map((kind) => ({ kind, label: salaryKindLabel(kind), line: salaryKindLine(settings, kind) }));

/** The Set Contract Years panel for one team (the website's team page and the app). */
export async function setYearsRead(db: HostedDb, league: any, franchiseId: string | null, nowMs = clockNow()): Promise<SetYearsRead> {
  const season = Number(league.seasonYear);
  const rules = resolveContracts(league.settings);
  const help = setYearsHelp(rules.assignYearsDays, league.settings);
  if (!contractModeOn(league.settings) || !franchiseId) return { ...OFF, season, help };
  const [contracts, teams] = await Promise.all([contractFactsFor(db, league.id), franchisesOf(db, league.id)]);
  const team = teams.find((t) => t.id === franchiseId) ?? null;
  if (!team) return { ...OFF, season, help };
  const maxYears = rules.maxYears;
  const window = assignYearsWindow(league);
  const slots = contractSlots(league.settings, teams.length, contracts, franchiseId, season);
  const kept = keptModel(league.settings);
  // The kept model: a startup pick stays open to change until its deadline, so a picked player stays on the list.
  const deadlineOf = (c: ContractFacts) => (kept ? keptPickDeadlineMs(c, window, season, lastRolloverOf(league.settings) != null) : setYearsDeadlineMs(c, window));
  // A pick the commissioner made or edited is off the team's list (it can still see it on the roster).
  const byCommish = kept ? await commissionerSetPlayers(db, league.id, season) : new Set<string>();
  const open = contracts.filter((c) => { const end = deadlineOf(c); return c.franchiseId === franchiseId && end != null && nowMs < end && !(byCommish.has(c.playerId) && !yearsUnset(c)); }).sort((a, b) => (deadlineOf(a) ?? 0) - (deadlineOf(b) ?? 0) || b.salary - a.salary);
  const facts = await playerFacts(db, open.map((c) => c.playerId));
  const unit = hostedCapConfig(league.settings, season)?.config.capUnit ?? "$";
  // The kept model: a player in a Minors spot can only float.
  const inMinors = kept ? await minorsPlayers(db, league.id, franchiseId) : new Set<string>();
  const choices = rules.yearsBy === "same" ? [rules.sameYears] : [1, ...slots.filter((s) => s.years > 1 && (s.left == null || s.left > 0)).map((s) => s.years)].sort((a, b) => a - b);
  const players = open.map((c) => {
    const end = deadlineOf(c)!;
    const f = facts.get(c.playerId);
    const current = kept && !yearsUnset(c) ? c.years : null;
    // A picked player holds his own slot, so his length stays a choice even when that slot is full.
    const mine = inMinors.has(c.playerId) ? [1] : current && current > 1 && !choices.includes(current) ? [...choices, current].sort((a, b) => a - b) : choices;
    return {
      playerId: c.playerId, name: f?.name ?? c.playerId, positions: f?.positions ?? [], mlbTeam: f?.mlbTeam ?? null, salary: c.salary, deadline: new Date(end).toISOString(), hoursLeft: hoursLeft(end, nowMs), choices: mine, note: setYearsPlayerNote(c.salary, hoursLeft(end, nowMs), unit),
      ...(kept ? { current, lines: mine.map((y) => ({ years: y, line: keptPickLine(c.salary, y, keptTermsFor(league.settings, y), unit) })) } : {}),
    };
  });
  const unpicked = kept ? players.filter((p) => p.current == null).length : players.length;
  return {
    on: true, teamId: team.id, teamName: team.name, season, maxYears, slots, slotsLine: contractSlotsLine(slots), players,
    line: kept && players.length ? `${unpicked ? `${unpicked === 1 ? "1 player has" : `${unpicked} players have`} no pick yet. ` : ""}Picks close in ${timeLeftWords(players[0].hoursLeft)}.` : setYearsLine(players.length, players[0]?.hoursLeft ?? null),
    help: kept ? KEPT_ASSIGN_HELP : help, kinds: kept ? [] : kindsOf(league.settings),
    ...(kept ? (() => {
      const capCfg = hostedCapConfig(league.settings, season);
      const cap = capCfg ? capTotalFor(capCfg, season, franchiseId) : 0;
      return { kept: true, cap, lockedAhead: lockedSalaryAhead(contracts.filter((c) => c.franchiseId === franchiseId), season).map((x) => ({ ...x, capPct: cap > 0 ? Math.min(100, Math.round((x.amount / cap) * 100)) : 0 })) };
    })() : {}),
  };
}

/** The team's players in a Minors spot (every team's, with no `franchiseId`). */
export async function minorsPlayers(db: HostedDb, leagueId: string, franchiseId?: string): Promise<Set<string>> {
  const where = franchiseId ? and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, franchiseId)) : eq(hostedRosters.leagueId, leagueId);
  const rows: any[] = await (db as any).select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters).where(where);
  return new Set(rows.filter((r) => minorsSeat(r.slot)).map((r) => String(r.playerId)));
}

/**
 * The kept model: players whose contract the commissioner set this season (Edit Contract, or Set Years for the team).
 * A team cannot re-pick them, so it can never undo the commissioner's change (Claude Review on #4232).
 */
async function commissionerSetPlayers(db: HostedDb, leagueId: string, season: number): Promise<Set<string>> {
  const rows: any[] = await (db as any).select({ action: hostedLeagueAudit.action, payload: hostedLeagueAudit.payload }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, leagueId), inArray(hostedLeagueAudit.action, ["contract_edited", "contract_years_set"])));
  return new Set(rows.filter((r) => Number(r.payload?.season) === season && (r.action === "contract_edited" || r.payload?.byCommissioner === true)).map((r) => String(r.payload?.playerId)));
}
export const COMMISSIONER_SET_CONTRACT = "The commissioner set this player's contract. Ask the commissioner to change it.";

// ── My Team's contracts in the kept model ──

export interface KeptRosterRead {
  /** A kept-model league and a team to show; false: show nothing. */
  on: boolean;
  season: number;
  /** The league's cap unit, for the salaries the panel prints. */
  unit: string;
  teamId: string | null;
  teamName: string | null;
  /** Each player's contract row, Minors last, highest salary first. */
  rows: (KeptRosterRow & { name: string; positions: string[]; mlbTeam: string | null; age: number | null })[];
  /** Payroll, cap room, contract slots held, floating players: each a label, a value and a note, ready to print. */
  kpis: { label: string; value: string; note: string }[];
  /** What each kind of deal means, in this league's words. */
  legend: { kind: KeptRosterKind; label: string; line: string }[];
  /** The All / Floating / Locked filter: each choice's label and the row kinds it shows (empty when off). */
  filters: { key: KeptRosterFilterKey; label: string; kinds: KeptRosterKind[] }[];
}

/** My Team's contracts in a kept-model league: every player's kind of deal, salaries now and next season, and the cost to cut him. */
export async function keptRosterRead(db: HostedDb, league: any, franchiseId: string | null): Promise<KeptRosterRead> {
  const season = Number(league.seasonYear);
  const off: KeptRosterRead = { on: false, season, unit: "$", teamId: null, teamName: null, rows: [], kpis: [], legend: [], filters: [] };
  const cap = hostedCapConfig(league.settings, season);
  if (!keptModel(league.settings) || !franchiseId || !cap) return off;
  const teams = await franchisesOf(db, league.id);
  const team = teams.find((t) => t.id === franchiseId);
  if (!team) return off;
  const [{ sheets }, mine, all] = await Promise.all([capSheets(db, league.id, season, franchiseId), loadContracts(db, league.id, franchiseId), contractFactsFor(db, league.id)]);
  const sheet = sheets[0];
  const unit = cap.config.capUnit;
  const hits = new Map((sheet?.contracts ?? []).map((l) => [l.playerId, Number(l.hit)] as [string, number]));
  const live = mine.filter((c) => contractActiveIn({ years: c.years, startSeason: c.startSeason }, season));
  const facts = await playerFacts(db, live.map((c) => c.playerId));
  const rows = live.map((c) => {
    const f = facts.get(c.playerId);
    return { ...keptRosterRow(c, { minors: minorsSeat(c.slot), hit: hits.get(c.playerId) ?? Number(c.salary), season, cap, settings: league.settings, unit }), name: f?.name ?? c.playerId, positions: f?.positions ?? [], mlbTeam: f?.mlbTeam ?? null, age: f?.age ?? null };
  }).sort((a, b) => Number(a.kind === "minors") - Number(b.kind === "minors") || b.salary - a.salary || a.name.localeCompare(b.name));
  const slots = contractSlots(league.settings, teams.length, all, franchiseId, season).filter((x) => x.years > 1);
  const total = slots.reduce((a, x) => a + (x.count ?? 0), 0);
  const held = all.filter((c) => c.franchiseId === franchiseId && isLockedDeal(c) && contractActiveIn(c, season)).length;
  const money = (n: number) => fmtMoney(n, unit);
  const kpis = [
    { label: `${season} Payroll`, value: money(sheet?.used ?? 0), note: `Of a ${money(sheet?.capTotal ?? 0)} cap` },
    { label: "Cap Room", value: money(sheet?.room ?? 0), note: "For waiver bids and trades" },
    { label: "Contract Slots", value: `${held} of ${total}`, note: held >= total ? "All in use" : `${total - held} open, fill them next offseason` },
    { label: "Floating Players", value: String(rows.filter((r) => r.kind === "floating").length), note: `${KEPT_DEAL_WORDS.freeToCut} any time` },
  ];
  return { on: true, season, unit, teamId: team.id, teamName: team.name, rows, kpis, legend: keptRosterLegend(league.settings), filters: KEPT_ROSTER_FILTERS.map((f) => ({ key: f.key, label: f.label, kinds: [...f.kinds] })) };
}

export interface SetYearsResult { playerId: string; years: number; salary: number; term: string; slots: ContractSlot[] }

/**
 * Pick a deal's years (D3): the team holding a player it won at the auction, before the league's deadline (the season's
 * start or its days after the auction, whichever comes first), from its slots left. The commissioner may pick for any
 * team in the same window (`byCommissioner`). The salary stays as won; the deal starts this season. One write at a time per league (the league row is locked), so two picks never share the last slot.
 */
export async function setContractYears(db: HostedDb, league: { id: string }, franchiseId: string, playerId: string, years: number, actorUserId: string, nowMs = clockNow(), opts: { byCommissioner?: boolean; /** Floating or Static under Team's Choice; absent, the league's default. */ kind?: string | null } = {}): Promise<SetYearsResult> {
  if (!(await contractsV2On(db))) throw err("not_ready", "Contract years are not switched on yet.");
  const out = await (db as any).transaction(async (tx: any) => {
    const fresh = await requireLockedLeague(tx, league.id);
    if (!contractModeOn(fresh.settings)) throw err("no_contracts", "This league does not sign contracts.");
    { const locked = opts.byCommissioner ? null : ownMoveLockRefusal(fresh.settings, franchiseId); if (locked) throw err("team_locked", locked); }
    const season = Number(fresh.seasonYear);
    const contracts = await contractFactsFor(tx, fresh.id);
    const c = contracts.find((x) => x.playerId === String(playerId) && x.franchiseId === String(franchiseId));
    if (!c) throw err("not_found", "That player is not under contract with this team.");
    // The kept model: a startup pick can change until its deadline; everywhere else a deal's years are set once.
    const kept = keptModel(fresh.settings);
    const keptEnd = kept ? keptPickDeadlineMs(c, assignYearsWindow(fresh), season, lastRolloverOf(fresh.settings) != null) : null;
    const repick = kept && !yearsUnset(c) && keptEnd != null && nowMs < keptEnd;
    if (!yearsUnset(c) && !repick) throw err("years_set", SET_YEARS_DONE);
    if (repick && !opts.byCommissioner && (await commissionerSetPlayers(tx, fresh.id, season)).has(String(playerId))) throw err("years_set", COMMISSIONER_SET_CONTRACT);
    if (!repick && !setYearsOpen(c, nowMs, assignYearsWindow(fresh))) throw err("window_closed", setYearsClosed(fresh.settings));
    const teams = await franchisesOf(tx, fresh.id);
    const rules = resolveContracts(fresh.settings);
    if (repick && Number(years) === Number(c.years)) {
      return { result: { playerId: String(playerId), years, salary: c.salary, term: contractTermLine({ years, startSeason: season }), slots: contractSlots(fresh.settings, teams.length, contracts, franchiseId, season) }, chat: null };
    }
    if (kept && Number(years) >= 2 && (await minorsPlayers(tx, fresh.id, franchiseId)).has(String(playerId))) throw err("in_minors", MINORS_NO_CONTRACT);
    // A re-pick gives his own slot back first.
    const others = repick ? contracts.map((x) => (x === c ? { ...x, years: 1 } : x)) : contracts;
    const problem = rules.yearsBy === "same"
      ? (years === rules.sameYears ? null : `Every contract in this league runs ${rules.sameYears === 1 ? "1 year" : `${rules.sameYears} years`}.`)
      : setYearsProblem(contractSlots(fresh.settings, teams.length, others, franchiseId, season), years, rules.maxYears);
    if (problem) throw err("no_slot", problem);
    // The every-player-kept model: the years pick the kind. 1 year floats; 2 or more is a locked contract at
    // the league's yearly raise. Any kind sent is read past.
    const kind = keptModel(fresh.settings) ? keptKindFor(years) : opts.kind ?? defaultSalaryKind(fresh.settings);
    const kindProblem = salaryKindProblem(fresh.settings, kind);
    if (kindProblem) throw err("bad_kind", kindProblem);
    const terms = salaryTermsAtSigning(fresh.settings, kind as "floating" | "static");
    await tx.update(hostedContractsV2).set({ years, startSeason: season, contractType: "standard", escalator: termsEscalator(terms), updatedAt: new Date(nowMs) })
      .where(and(eq(hostedContractsV2.leagueId, fresh.id), eq(hostedContractsV2.franchiseId, franchiseId), eq(hostedContractsV2.playerId, String(playerId))));
    const team = teams.find((t) => t.id === franchiseId)?.name ?? "A team";
    const name = (await playerNamesFor(tx, [String(playerId)]))[String(playerId)] ?? String(playerId);
    await tx.insert(hostedLeagueAudit).values({ leagueId: fresh.id, actorUserId, action: "contract_years_set", payload: { playerId: String(playerId), name, franchiseId, franchiseName: team, years, salary: c.salary, season, kind: terms.kind, byCommissioner: !!opts.byCommissioner } });
    await recordContractEvents(tx, fresh, [{ playerId: String(playerId), franchiseId, event: "years_set", season, salary: c.salary, years, startSeason: season, actorUserId, detail: { terms, ...(salaryKindsOffered(fresh.settings).length > 1 ? { typePicked: true } : {}), ...(opts.byCommissioner ? { byCommissioner: true } : {}) } }], nowMs);
    const after = contracts.map((x) => (x === c ? { ...x, years, startSeason: season, contractType: "standard", terms } : x));
    const cap = hostedCapConfig(fresh.settings, season);
    return {
      result: { playerId: String(playerId), years, salary: c.salary, term: contractTermLine({ years, startSeason: season }), slots: contractSlots(fresh.settings, teams.length, after, franchiseId, season) },
      chat: contractSignedLine(team, name, years, c.salary, cap?.config.capUnit ?? "$"),
    };
  });
  if (out.chat) await postSystemMessage(db, league.id, out.chat).catch(() => {});
  return out.result;
}

/**
 * The Set Years job (hourly): every unset deal whose time to pick years has passed (its league's deadline,
 * contractMode.setYearsDeadlineMs) becomes the 1-year deal it already is (contract_type standard), with one league log
 * row per league. Nothing else changes: the row was a 1-year deal at the
 * won price all along, so a read before the job runs already counts it right.
 *
 * The job never touches a sample or a demo league, as the contract offseason, arbitration and RFA steps never do: each
 * lives on its own clock (a sample's build dates its deals to the story, a demo runs in 2026). `opts.leagueId` runs it
 * for that one league on its own clock (the sample seeder, sampleContracts.ts).
 */
export async function finalizeContractYears(db: HostedDb, nowMs = clockNow(), opts: { leagueId?: string } = {}): Promise<{ leagues: number; players: number }> {
  if (!(await contractsV2On(db))) return { leagues: 0, players: 0 };
  const scope = opts.leagueId
    ? eq(hostedContractsV2.leagueId, opts.leagueId)
    : and(sql`${hostedContractsV2.leagueId} not in (select id from hosted_leagues where visibility = 'sample')`, notDemoLeague(hostedContractsV2.leagueId));
  const rows: any[] = await (db as any).select({ id: hostedContractsV2.id, leagueId: hostedContractsV2.leagueId, playerId: hostedContractsV2.playerId, franchiseId: hostedContractsV2.franchiseId, salary: hostedContractsV2.salary, startSeason: hostedContractsV2.startSeason, createdAt: hostedContractsV2.createdAt })
    .from(hostedContractsV2).where(and(eq(hostedContractsV2.contractType, CONTRACT_YEARS_UNSET), scope));
  if (!rows.length) return { leagues: 0, players: 0 };
  const waiting = new Map<string, any[]>();
  for (const r of rows) waiting.set(String(r.leagueId), [...(waiting.get(String(r.leagueId)) ?? []), r]);
  // Each league's own deadline: its Season Start, or its Days to Assign Years after the auction filled the deal.
  const leagues: any[] = await (db as any).select({ id: hostedLeagues.id, settings: hostedLeagues.settings, seasonYear: hostedLeagues.seasonYear, mode: hostedLeagues.mode }).from(hostedLeagues).where(inArray(hostedLeagues.id, Array.from(waiting.keys())));
  const byLeague = new Map<string, any[]>();
  for (const lg of leagues) {
    const window = assignYearsWindow(lg);
    const lapsed = (waiting.get(String(lg.id)) ?? []).filter((r) => setYearsLapsed({ contractType: CONTRACT_YEARS_UNSET, signedAt: r.createdAt }, nowMs, window));
    if (lapsed.length) byLeague.set(String(lg.id), lapsed);
  }
  let players = 0;
  const settingsOf = new Map(leagues.map((lg) => [String(lg.id), lg.settings] as [string, unknown]));
  for (const [leagueId, list] of Array.from(byLeague)) {
    players += list.length;
    // The deal signs on the league's default type, locked now; a league whose contracts all run the same
    // length gives it that length, every other league leaves it the 1-year deal it already is.
    const settings = settingsOf.get(leagueId);
    const rules = resolveContracts(settings);
    const years = rules.yearsBy === "same" ? rules.sameYears : 1;
    await (db as any).transaction(async (tx: any) => {
      await tx.update(hostedContractsV2).set({ contractType: "standard", years, escalator: termsEscalator(salaryTermsAtSigning(settings, defaultSalaryKind(settings))), updatedAt: new Date(nowMs) })
        .where(and(inArray(hostedContractsV2.id, list.map((r) => r.id)), eq(hostedContractsV2.contractType, CONTRACT_YEARS_UNSET)));
      await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId: "system", action: "contract_years_defaulted", payload: { count: list.length, players: list.map((r) => ({ playerId: r.playerId, franchiseId: r.franchiseId })) } });
      const [lg] = await tx.select({ id: hostedLeagues.id, settings: hostedLeagues.settings, seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
      if (lg) await recordContractEvents(tx, lg, list.map((r) => ({ playerId: String(r.playerId), franchiseId: String(r.franchiseId), event: "years_defaulted" as const, season: Number(lg.seasonYear), salary: Number(r.salary), years, startSeason: Number(r.startSeason), actorUserId: "system" })), nowMs);
    });
  }
  return { leagues: byLeague.size, players };
}

// ── Rollover ─────────────────────────────────────────────────────────────────

export interface ContractRolloverRow { playerId: string; name: string; teamId: string; teamName: string; salary: number; term: string }
export interface ContractRolloverRead {
  expiring: ContractRolloverRow[]; countingDown: number;
  /** The every-player-kept model: floating players kept for next season on the same row (0 elsewhere). */
  renewing: number;
  /** Rules v2: what the escalator will do at this rollover (how many salaries rise and by how much in all). */
  raises: RolloverRaises;
}

/** A contract as the rollover reads it: the facts, and the roster spot his team holds him in. */
export type RolloverContract = ContractFacts & { slot: string | null };

/** The rollover's plan for a contract league: the deals that run out, count down or wait (the rookie clock), and the salaries that rise. */
export interface ContractRolloverWork { plan: ContractRolloverPlan<RolloverContract> & { paused: RolloverContract[]; /** The every-player-kept model's floating players, kept for next season (empty elsewhere). */ renewing: RolloverContract[] }; raises: SalaryRaise<RolloverContract>[] }

/**
 * The rollover's contract plan from the league's season, over the players their teams still hold: the deals that run out
 * (held for the Decision Window since step 2), the ones that count down, the rookie deals whose clock waits in a Minors
 * spot (D7), and the raises the escalator makes on `earned` (each player's dollars earned that season; rules v2). A rookie
 * deal whose clock waited takes no raise: he was not up. The preview and the rollover's write both read this, so they
 * agree. Null outside contract mode.
 */
export async function contractRolloverPlanFor(db: HostedDb, league: { id: string; seasonYear: number; settings?: unknown }, rostered: { franchiseId: string; playerId: string; slot?: string | null }[], earned: ReadonlyMap<string, number>): Promise<ContractRolloverWork | null> {
  if (!contractModeOn(league.settings)) return null;
  const key = (c: { franchiseId: string; playerId: string }) => `${c.franchiseId}:${c.playerId}`;
  const slotOf = new Map(rostered.map((r) => [key(r), r.slot ?? null] as [string, string | null]));
  const contracts: RolloverContract[] = (await contractFactsFor(db, league.id)).filter((c) => slotOf.has(key(c))).map((c) => ({ ...c, slot: slotOf.get(key(c)) ?? null }));
  // The rookie clock reads where a rookie deal spent most of the season, not his spot on rollover day.
  const rookies = contracts.filter((c) => c.contractType === "rookie");
  if (rookies.length) {
    const days = await seasonMinorsDays(db, league, rookies);
    for (const c of rookies) c.slot = rookieClockSlot(c.slot, days.get(key(c)));
  }
  // Step 2: a rookie deal still in a Minors spot neither runs out nor counts down (the rookie clock, D7).
  const config = hostedCapConfig(league.settings, league.seasonYear)?.config;
  const base = config ? rolloverPlanWithRookieClock(contracts, config, Number(league.seasonYear)) : { ...contractRolloverPlan(contracts, Number(league.seasonYear)), paused: [] as RolloverContract[] };
  // The every-player-kept model: a floating player whose 1-year row ran out is kept, not held: he renews
  // and takes his raise like a deal that counts down. Only locks and tags that ran out wait for the Decision Window.
  const split = keptModel(league.settings) ? keptExpiring(base.expiring) : { renewing: [] as RolloverContract[], held: base.expiring };
  const plan = { ...base, expiring: split.held, renewing: split.renewing };
  const waits = new Set(plan.paused.map(key));
  return { plan, raises: rolloverRaises([...plan.continuing.map((x) => x.contract), ...plan.renewing].filter((c) => !waits.has(key(c))), earned) };
}

/**
 * For each team's player, the days of the season his team's daily lineup seated him, and how many of them in a Minors spot
 * (the day snapshots, D<date> rows of hosted_lineups). A league that keeps no daily lineups gets nothing back.
 */
async function seasonMinorsDays(db: HostedDb, league: { id: string; seasonYear: number }, held: readonly { franchiseId: string; playerId: string }[]): Promise<Map<string, { minors: number; total: number }>> {
  const out = new Map<string, { minors: number; total: number }>();
  const franchiseIds = Array.from(new Set(held.map((c) => c.franchiseId)));
  if (!franchiseIds.length) return out;
  const wanted = new Set(held.map((c) => `${c.franchiseId}:${c.playerId}`));
  const rows: { franchiseId: string; assignments: unknown }[] = await (db as any).select({ franchiseId: hostedLineups.franchiseId, assignments: hostedLineups.assignments }).from(hostedLineups)
    .where(and(eq(hostedLineups.leagueId, league.id), inArray(hostedLineups.franchiseId, franchiseIds), sql`${hostedLineups.periodKey} LIKE ${`D${Number(league.seasonYear)}-%`}`));
  for (const r of rows) {
    for (const [seat, ids] of Object.entries((r.assignments ?? {}) as Record<string, unknown>)) {
      if (!Array.isArray(ids)) continue;
      for (const id of ids) {
        const k = `${r.franchiseId}:${String(id)}`;
        if (!wanted.has(k)) continue;
        const t = out.get(k) ?? { minors: 0, total: 0 };
        t.total++;
        if (minorsSeat(seat)) t.minors++;
        out.set(k, t);
      }
    }
  }
  return out;
}

/**
 * The rollover preview's contract lines, with names: the deals that run out, how many count down, and what the escalator
 * will do. `earned` null: the season's dollars earned could not be read, so the preview says no salary rises.
 */
export async function contractRolloverFor(db: HostedDb, league: { id: string; seasonYear: number; settings?: unknown }, rostered: { franchiseId: string; playerId: string; slot?: string | null }[], earned: ReadonlyMap<string, number> | null = null): Promise<ContractRolloverRead | null> {
  const work = await contractRolloverPlanFor(db, league, rostered, earned ?? new Map());
  if (!work) return null;
  const { plan, raises } = work;
  const [teams, facts] = await Promise.all([franchisesOf(db, league.id), playerFacts(db, plan.expiring.map((c) => c.playerId))]);
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  return {
    expiring: plan.expiring.map((c) => ({ playerId: c.playerId, name: facts.get(c.playerId)?.name ?? c.playerId, teamId: c.franchiseId, teamName: teamName.get(c.franchiseId) ?? "Team", salary: c.salary, term: contractTermLine(c) }))
      .sort((a, b) => a.teamName.localeCompare(b.teamName) || b.salary - a.salary),
    countingDown: plan.continuing.length,
    renewing: plan.renewing.length,
    raises: rolloverRaisesCount(raises, !!earned && earned.size > 0),
  };
}

/** Active contracts in `season` (cap readers and the second contract step use the same test). */
export const activeContracts = (contracts: readonly ContractFacts[], season: number) => contracts.filter((c) => contractActiveIn(c, season));

