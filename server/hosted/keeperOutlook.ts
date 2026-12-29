/**
 * The keeper outlook's reads: for one team, or one rostered
 * player, everything shared/hosted/keeperOutlook.ts prices from. Phase 2 reads the same through outlooksFor for the
 * Keepers desk and Team Rosters (dynastyBoard), the keeper and release sheet (rollover.keepersState) and, for free
 * agents, pickupValuesFor (the Players list). The keeper facts, salaries and finishes come from the
 * keeper ledger (playerCostsFor, finishesFor), Frank's seasons and the season's dollars for Round Value from
 * sevenYearStore, the cap by season from the cap engine (capTotalFor) and the cap sheet. No math here. Phase 3 reads
 * every team's kept set the same way for the League tab's Keeper Market, the trade preview and the trade page, the
 * draft room's keeper panel (the seats the draft engine writes, or will write) and the picks board. Phase 4 reads every
 * roster's Frank seasons for the League tab's Dynasty Power, and each team's outlooks for the deadline reminder.
 *
 * Every member sees every team's outlook: it shows what keeping a player costs and is worth, never
 * who was declared, so a league that hides keeper declarations hides nothing here.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { players } from "../../shared/models/players";
import { resolveKeeperSettings, assignKeeperSlots, heldRoundsFromPicks, type KeeperCost, type KeeperFacts, type PlayerFinish } from "@shared/hosted/keeperCost";
import { keeperRules, rolloverRosterRule } from "@shared/hosted/keeperRules";
import { resolveSalaryCap, resolveContracts } from "@shared/hosted/keeperSalaryCap";
import { hostedCapConfig, capTotalFor, capRoomLine } from "@shared/hosted/contracts";
import { isMinorsSlot } from "@shared/hosted/rosterSlots";
import { joinedOf, joinedLabel, leagueDraftKind, leagueAuctionBudget } from "@shared/hosted/keeperPreview";
import { resolveCalendar } from "@shared/hosted/calendar";
import { franchiseForPick, orderDrawWaits, orderKindOf, overallToRoundSlot, reversalRoundOf } from "@shared/hosted/draftMath";
import { pickLabel } from "@shared/hosted/pickLabel";
import { NO_LINEUP_VIEWER, type LineupViewer } from "@shared/hosted/lineupVisibility";
import { seatMask } from "./lineupVisibility";
import {
  keeperOutlookKind,
  keeperOutlook,
  outlookSeasons,
  outlookTiles,
  outlookChart,
  outlookHint,
  teamOutlook,
  roundValues,
  pickupValue,
  keeperDeskRules,
  nextSeasonValue,
  frankBySeason,
  type OutlookContext,
  type OutlookKind,
  type PlayerOutlook,
  type FrankSeason,
  type OutlookIdentity,
  type KeeperOutlookPayload,
  type PickupValue,
  type KeeperDeskRules,
  type DeskPlayer,
  type DeskTeam,
  type FrankBasis,
} from "@shared/hosted/keeperOutlook";
import { keeperMarket, tradeKeeperValue, draftKeeperSeats, auctionRoomKeepers, auctionTeamsBeforeStart, auctionTeamsFromBooks, picksKeeper, keeperMoveLabel, dynastyPower, keeperReminderValues, soldLot, type MarketTeamInput, type KeeperMarketPayload, type TradeKeeperImpact, type DraftKeepersPayload, type DraftSeatInput, type PicksKeeperPayload, type DynastyPowerPayload, type KeeperReminderValues } from "@shared/hosted/keeperBoards";
import type { PickupRule } from "@shared/hosted/salaryCost";
import { playerCostsFor, finishesFor, finishSeasonOf, draftRoundsFor, comingDraftRounds, type PlayerCost } from "./keeperLedger";
import { capSheets } from "./contracts";
import type { SevenYearSeasonRow } from "./frankValues";
import { tableExists } from "./schemaProbe";
import { leagueFrankPricing, frankBasisOf, frankSeasonsFor, frankSeasonPool } from "./leagueFrank";
import type { FrankLeaguePricing } from "./playerValues";
import { pickOwnersFor, picksHeldByRound, pickNoInRound, seatedKeepers, keeperDeclarationOrder } from "./draftEngine";
import type { HostedDb } from "./core/db";
import { auctionView } from "./auctionEngine";
import { loadPicks } from "./picks";
import { rosteredSlotsOf, teamNamesOf } from "./rows";

const NO_FACTS: KeeperFacts = { via: "unknown", round: null, kept: 0, keptTotal: 0, lockedRound: null };

/** Frank's standard 12-team dollars, for a season pool read without a league. */
const STANDARD_PRICING: FrankLeaguePricing = { kind: "standard" };

async function playerInfo(db: HostedDb, ids: string[]): Promise<Map<string, { name: string; team: string | null; positions: string[]; age: number | null }>> {
  const out = new Map<string, { name: string; team: string | null; positions: string[]; age: number | null }>();
  if (!ids.length || !(await tableExists(db, "players"))) return out;
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await db.select({ id: players.id, name: players.name, team: players.team, positions: players.positions, age: players.age }).from(players).where(inArray(players.id, ids.slice(i, i + 500)));
    for (const p of rows) out.set(String(p.id), { name: p.name ?? String(p.id), team: p.team ?? null, positions: Array.isArray(p.positions) ? p.positions.map(String) : [], age: Number.isFinite(Number(p.age)) && Number(p.age) > 0 ? Number(p.age) : null });
  }
  return out;
}

/** The cut for next season has run: the ledger froze each kept player's round or price for it, and the rest are gone. */
const priceSetFor = (league: any, baseSeason: number) => Number(league.settings?.keepers?.cutSeason) === baseSeason + 1;

export interface OutlookAsk {
  /** Who is reading, for Hide Rosters Until the Deadline: another team's seats wait for their lock. Unset reads as nobody's team. */
  lineupViewer?: LineupViewer;
  /** One team's Keeper Value view. */
  franchiseId?: string | null;
  /** One rostered player's Keeper Outlook; with several copies, the asking team's, else the viewer's, else the first. */
  playerId?: string | null;
  viewerFranchiseId?: string | null;
}

/** What the outlook priced a set of roster rows from, and each player's outlook (keyed by player). */
export interface OutlookRead {
  kind: OutlookKind;
  ctx: OutlookContext;
  outlooks: Map<string, PlayerOutlook>;
  finishes: Map<string, PlayerFinish>;
  costs: Map<string, PlayerCost>;
}

/**
 * Every rostered player's outlook for the rows given (Phase 1's reads, shared by the Keepers desk, Team Rosters and the
 * keeper sheet in Phase 2): the ledger's facts and salaries (`costs` when the caller has read them already), this
 * season's finishes, Frank's seasons and, in a pick league, Round Value. Null where the league keeps nobody.
 */
export async function outlooksFor(db: HostedDb, league: any, rows: any[], opts: { costs?: Map<string, PlayerCost>; teams?: number } = {}): Promise<OutlookRead | null> {
  const kind = keeperOutlookKind(league);
  if (!kind) return null;
  const rules = resolveKeeperSettings(league.settings);
  const baseSeason = finishSeasonOf(league);
  const seasons = outlookSeasons(baseSeason);
  const rounds = await comingDraftRounds(db, league);
  const teams = opts.teams ?? (Number(league.teamCount) || 12);
  const cap = hostedCapConfig(league.settings, league.seasonYear);
  const unit = cap?.config.capUnit ?? "$";
  const ids = Array.from(new Set(rows.map((r) => String(r.playerId))));
  // Frank's seasons in this league's own settings, not standard 12-team dollars (server/hosted/leagueFrank.ts).
  const pricing = await leagueFrankPricing(league);
  const [costs, finishes, frank] = await Promise.all([
    opts.costs ? Promise.resolve(opts.costs) : kind === "values" ? Promise.resolve(new Map<string, PlayerCost>()) : playerCostsFor(db, league, rows, { always: true }),
    finishesFor(db, league, rules, { always: true }),
    frankSeasonsFor(db, ids, pricing),
  ]);
  // Frank's year one: the set's first season, which the rows name (years_of_projection 1).
  const yearOnes = Array.from(frank.values()).flatMap((list) => list.filter((r) => r.yearsOut === 1).map((r) => r.season));
  const frankFrom = yearOnes.length ? Math.min(...yearOnes) : null;
  const rv = kind === "pick" && frank.size
    ? roundValues(Array.from((await frankSeasonPool(db, seasons[0], pricing)).values()), teams, rounds)
    : null;
  const ctx: OutlookContext = { kind, rules, baseSeason, rounds, teams, roundValues: rv, frankFrom, unit, priceSet: priceSetFor(league, baseSeason), valueBasis: frankBasisOf(pricing) };
  const list = keeperOutlook(ctx, rows.map((r) => {
    const pid = String(r.playerId);
    const c = costs.get(pid);
    return { playerId: pid, facts: c?.facts ?? NO_FACTS, salary: c?.salary ?? null, finish: finishes.get(pid) ?? null, frank: frankOf(frank, pid) };
  }));
  return { kind, ctx, outlooks: new Map(list.map((o) => [o.playerId, o] as const)), finishes, costs };
}

/**
 * The desk's league-wide pricing (keeperOutlook.keeperDeskRules) and each team's cap next season, where the league's
 * salaries sit under a team cap (contracts.capTotalFor). Over the Cap "Shown Only" sets no limit for Suggested Keepers.
 */
export function deskSetupFor(league: any, read: OutlookRead): { rules: KeeperDeskRules; capNext: (franchiseId: string) => number | null } {
  const sc = resolveSalaryCap(league.settings);
  const cap = read.kind === "salary" ? hostedCapConfig(league.settings, league.seasonYear) : null;
  const next = read.ctx.baseSeason + 1;
  return {
    rules: keeperDeskRules(read.ctx, { capLimits: !!cap && sc.overCap !== "shown", minorsPct: sc.minorsPct }),
    capNext: (fid) => (cap ? capTotalFor(cap, next, fid) : null),
  };
}

const frankOf = (frank: Map<string, SevenYearSeasonRow[]>, pid: string): FrankSeason[] =>
  (frank.get(pid) ?? []).filter((r) => r.dollars != null).map((r) => ({ season: r.season, dollars: r.dollars!, p25: r.p25, p75: r.p75 }));

/**
 * The Players list's Pickup Surplus (Phase 2, surface 7): for free agents in a league whose keepers cost a salary, Frank's
 * next season against the salary each one's bid (null for an add at once) signs him for (salaryCost.pickupSalary under
 * `rule`). Empty without Frank's set.
 */
export async function pickupValuesFor(db: HostedDb, league: any, bids: Map<string, number | null>, rule: PickupRule): Promise<Map<string, PickupValue>> {
  const out = new Map<string, PickupValue>();
  if (!bids.size) return out;
  const season = finishSeasonOf(league) + 1;
  const frank = await frankSeasonsFor(db, Array.from(bids.keys()), await leagueFrankPricing(league));
  for (const [pid, bid] of Array.from(bids)) {
    const row = (frank.get(pid) ?? []).find((r) => r.season === season && r.dollars != null);
    const v = row ? pickupValue(rule, { season, value: row.dollars }, bid) : null;
    if (v) out.set(pid, v);
  }
  return out;
}

/**
 * The outlook for a team or a player, or `{ available: false }` where the league keeps nobody
 * (keeperOutlook.keeperOutlookKind) or the player is on no roster here.
 */
export async function keeperOutlookFor(db: HostedDb, league: any, ask: OutlookAsk): Promise<KeeperOutlookPayload> {
  const kind = keeperOutlookKind(league);
  if (!kind) return { available: false };
  const franchises: { id: string; name: string }[] = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises)
    .where(eq(hostedFranchises.leagueId, league.id)).orderBy(asc(hostedFranchises.draftPosition));
  let rows: any[];
  if (ask.playerId) {
    const held = await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, ask.playerId)));
    const pick = held.find((r) => r.franchiseId === ask.franchiseId) ?? held.find((r) => r.franchiseId === ask.viewerFranchiseId) ?? held[0];
    if (!pick) return { available: false };
    rows = [pick];
  } else {
    const fid = ask.franchiseId ?? ask.viewerFranchiseId;
    if (!fid || !franchises.some((f) => f.id === fid)) return { available: false };
    rows = await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, fid)));
  }
  const franchiseId = String(ask.playerId ? rows[0].franchiseId : ask.franchiseId ?? ask.viewerFranchiseId);
  const teams = Number(league.teamCount) || franchises.length || 12;
  const ids = rows.map((r) => String(r.playerId));
  const [read, info] = await Promise.all([outlooksFor(db, league, rows, { teams }), playerInfo(db, ids)]);
  if (!read) return { available: false };
  const { ctx, costs, finishes } = read;
  const { rules, baseSeason } = ctx;
  const seasons = outlookSeasons(baseSeason);
  const cap = hostedCapConfig(league.settings, league.seasonYear);
  const outlooks = rows.map((r) => read.outlooks.get(String(r.playerId))!);
  const seatOf = await seatMask(db, league, ask.lineupViewer ?? NO_LINEUP_VIEWER, rows.map((r) => ({ franchiseId: r.franchiseId, playerId: String(r.playerId) })));
  const who = (r: any): OutlookIdentity => {
    const pid = String(r.playerId);
    const p = info.get(pid);
    const c = costs.get(pid);
    return {
      playerId: pid, name: p?.name ?? pid, mlb: p?.team ?? null, pos: p?.positions[0] ?? "", slot: seatOf(r.franchiseId, pid, r.slot), minors: isMinorsSlot(r.slot),
      how: kind === "values" || !c ? null : joinedLabel(rules, { joined: joinedOf(c.price, c.facts) }) || null,
    };
  };
  const base = { available: true as const, kind, baseSeason, seasons, teams };
  const fname = franchises.find((f) => f.id === franchiseId)?.name ?? "";
  if (ask.playerId) {
    const o = outlooks[0];
    const w = who(rows[0]);
    const chart = outlookChart(ctx, o);
    return {
      ...base,
      player: {
        playerId: w.playerId, name: w.name, franchiseId, franchiseName: fname,
        tiles: outlookTiles(ctx, o), seasons: o.seasons, chart: chart.points, summary: chart.summary,
        hint: outlookHint(ctx, { finish: finishes.get(w.playerId) ?? null, range: true }),
      },
    };
  }
  const salaryCap = kind === "salary" && cap ? cap : null;
  // The cap sheet's used and room for this season, as the Team tab's cap line reads it.
  const capLine = salaryCap
    ? await capSheets(db, league.id, Number(league.seasonYear), franchiseId).then((s) => (s.sheets[0] ? capRoomLine(s.sheets[0]) : null)).catch(() => null)
    : null;
  const team = teamOutlook(ctx, outlooks.map((o, i) => ({ o, who: who(rows[i]) })), {
    keepCount: rolloverRosterRule(league) === "keeper_cut" ? keeperRules(league.settings).count : null,
    caps: salaryCap ? seasons.map((s) => capTotalFor(salaryCap, s, franchiseId)) : null,
    minorsPct: resolveSalaryCap(league.settings).minorsPct,
  });
  return { ...base, team: { ...team, franchiseId, name: fname, capLine, note: `${team.note} ${outlookHint(ctx, { team: true })}` } };
}

// ── Phase 3: the Keeper Market, the trade's keeper side, the draft room, the picks board ──────────

/** Every team's desk rows and kept set, and what they were priced from. */
interface LeagueKeep {
  read: OutlookRead;
  rules: KeeperDeskRules;
  franchises: { id: string; name: string }[];
  teams: MarketTeamInput[];
  /** The coming draft's unused pick rows (pick leagues). */
  picks: any[];
}

/**
 * Every team's desk rows and kept set (Phase 3's reads): each rostered player's next season (outlooksFor), the picks
 * each team holds in the coming draft (pick leagues), its cap next season, and the players it keeps: its kept flags,
 * or the whole roster where the league keeps everyone or the cut for next season has run (the rest were released, as
 * seedKeeperSlots and the auction's seedKeepers read it). Null where the league keeps nobody.
 */
async function leagueKeep(db: HostedDb, league: any, viewerFranchiseId: string | null): Promise<LeagueKeep | null> {
  if (!keeperOutlookKind(league)) return null;
  const franchises: { id: string; name: string }[] = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises)
    .where(eq(hostedFranchises.leagueId, league.id)).orderBy(asc(hostedFranchises.draftPosition));
  const rows = await db.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot, keeper: hostedRosters.keeper, acquiredAt: hostedRosters.acquiredAt })
    .from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const desk = await deskTeamsFor(db, league, rows, { teams: Number(league.teamCount) || franchises.length || 12 });
  if (!desk) return null;
  const { read } = desk;
  const keepAll = keeperRules(league.settings).count <= 0 || read.ctx.priceSet;
  const teams = franchises.map((f): MarketTeamInput => ({
    franchiseId: f.id, name: f.name, mine: f.id === viewerFranchiseId,
    team: desk.teamOf(f.id),
    keptIds: new Set(rows.filter((r) => r.franchiseId === f.id && (keepAll || r.keeper)).map((r) => String(r.playerId))),
  }));
  return { read, rules: desk.rules, franchises, teams, picks: desk.picks };
}

/** Each team's desk (the Keepers desk's rows: next season's value against his cost), and what it was priced from. */
export interface DeskTeams {
  read: OutlookRead;
  rules: KeeperDeskRules;
  /** The coming draft's unused pick rows (pick leagues). */
  picks: any[];
  teamOf: (franchiseId: string) => DeskTeam;
}

/**
 * Every team's desk for the roster rows given (shared by the Keeper Market's reads and the keeper cut's late rule): each
 * player's next season (outlooksFor), the picks each team holds in the coming draft (pick leagues) and its cap next
 * season. `prospects` marks the players who fill a prospect spot (the desk's own rows read them; a market read does not).
 * Null where the league keeps nobody.
 */
export async function deskTeamsFor(db: HostedDb, league: any, rows: any[], opts: { teams?: number; prospects?: Map<string, boolean> } = {}): Promise<DeskTeams | null> {
  const kind = keeperOutlookKind(league);
  if (!kind) return null;
  const ids = Array.from(new Set(rows.map((r) => String(r.playerId))));
  const [read, info, allPicks] = await Promise.all([
    outlooksFor(db, league, rows, { teams: opts.teams }),
    playerInfo(db, ids),
    kind === "pick" ? loadPicks(db, league.id) : Promise.resolve([] as any[]),
  ]);
  if (!read) return null;
  const setup = deskSetupFor(league, read);
  const season = read.ctx.baseSeason + 1;
  const picks = allPicks.filter((p) => Number(p.season) === season && !p.usedByDraftId);
  const teamOf = (fid: string): DeskTeam => {
    const players: DeskPlayer[] = rows.filter((r) => r.franchiseId === fid).map((r) => {
      const pid = String(r.playerId);
      const o = read.outlooks.get(pid);
      return { playerId: pid, name: info.get(pid)?.name ?? pid, slot: r.slot ?? null, minors: isMinorsSlot(r.slot), prospect: opts.prospects?.get(pid) === true, positions: info.get(pid)?.positions ?? [], club: info.get(pid)?.team ?? null, age: info.get(pid)?.age ?? null, cost: read.costs.get(pid)?.cost, next: o ? nextSeasonValue(read.ctx, o) : null };
    });
    return { players, heldRounds: kind === "pick" ? heldRoundsFromPicks(picks, fid, read.ctx.rounds) : null, capNext: setup.capNext(fid) };
  };
  return { read, rules: setup.rules, picks, teamOf };
}

/**
 * One season's dollars for every player in Frank's set, by player; empty without the projections table. With `league`,
 * in that league's own settings (leagueFrank.frankSeasonPool); without it, Frank's standard 12-team dollars.
 */
export async function seasonPool(db: HostedDb, season: number, league?: any): Promise<Map<string, number>> {
  return frankSeasonPool(db, season, league ? await leagueFrankPricing(league) : STANDARD_PRICING);
}

/**
 * An auction's won lots against Frank (shared soldLot), by pick number: the price paid, the player's Proj $ and the
 * surplus. The dollars are the keeper panel's (seasonPool), for the league's season: the season the panel prices while
 * the draft runs (finishSeasonOf + 1 in setup, predraft and drafting), held there once the draft is over. Empty without
 * Frank's set.
 */
export async function auctionSoldValues(db: HostedDb, league: { seasonYear: number | string }, lots: readonly { pickNo: number; playerId: string; bid: number }[]): Promise<Map<number, ReturnType<typeof soldLot>>> {
  if (!lots.length) return new Map();
  const pool = await seasonPool(db, Number(league.seasonYear), league);
  return new Map(lots.map((l) => [l.pickNo, soldLot(l.bid, pool.get(String(l.playerId)))]));
}

/**
 * The League tab's Keeper Market. `hidden`: the league hides other teams'
 * keepers from the viewer until the deadline (dynastyBoard.keeperPicksHidden), so the card shows league totals only.
 * `startup` is the league's startup draft (draftSetup.startupDraftOf, which the route reads: draftSetup's error class
 * extends draftEngine's at load, and draftEngine's imports reach this module); without one the league's settings say
 * auction or snake and the budget, as the Keeper Preview reads them.
 */
export async function keeperMarketFor(db: HostedDb, league: any, viewer: { franchiseId: string | null; hidden: boolean }, startup: { draft: string; budget: number | null } | null): Promise<KeeperMarketPayload> {
  const lk = await leagueKeep(db, league, viewer.franchiseId);
  if (!lk) return { available: false };
  const pool = await seasonPool(db, lk.read.ctx.baseSeason + 1, league);
  const auction = (startup?.draft ?? leagueDraftKind(league.settings)) === "auction" ? { budget: startup?.budget ?? leagueAuctionBudget(league.settings) } : null;
  const cal = resolveCalendar(league.settings?.calendar, league.seasonYear, league.mode === "postseason" ? "postseason" : "season");
  const deadline = keeperRules(league.settings).count > 0 ? cal.keeperDeadline ?? null : null;
  return { available: true, market: keeperMarket({ r: lk.rules, teams: lk.teams, hidden: viewer.hidden, auction, spots: lk.read.ctx.rounds, pool, deadline }) };
}

/**
 * The keeper side of a proposed or stored deal: the trade preview and the trade page add it. The teams in the
 * deal and their rosters, each player's outlook and each team's cap next season. Null where keepers cost nothing or
 * no player moves (keeperOutlook.tradeKeeperValue).
 */
export async function tradeKeeperFor(db: HostedDb, league: any, assets: any[]): Promise<TradeKeeperImpact | null> {
  const kind = keeperOutlookKind(league);
  if (!kind || kind === "values") return null;
  const valid = (Array.isArray(assets) ? assets : []).filter((a) => a && typeof a.from === "string" && typeof a.to === "string");
  const moves = valid.filter((a) => a.kind === "player" && a.playerId).map((a) => ({ playerId: String(a.playerId), from: String(a.from), to: String(a.to) }));
  if (!moves.length) return null;
  const drops = valid.filter((a) => a.kind === "drop" && a.playerId).map((a) => ({ playerId: String(a.playerId), from: String(a.from) }));
  const teamIds = Array.from(new Set(valid.filter((a) => a.kind !== "drop").flatMap((a) => [String(a.from), String(a.to)])));
  const [franchises, rows] = await Promise.all([
    db.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)) as Promise<{ id: string; name: string }[]>,
    db.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters)
      .where(and(eq(hostedRosters.leagueId, league.id), inArray(hostedRosters.franchiseId, teamIds))) as Promise<any[]>,
  ]);
  const [read, info] = await Promise.all([outlooksFor(db, league, rows, { teams: Number(league.teamCount) || franchises.length || 12 }), playerInfo(db, rows.map((r) => String(r.playerId)))]);
  if (!read) return null;
  const setup = deskSetupFor(league, read);
  return tradeKeeperValue(read.ctx, {
    teams: teamIds.map((fid) => ({
      franchiseId: fid, name: franchises.find((f) => f.id === fid)?.name ?? "A team", capNext: setup.capNext(fid),
      roster: rows.filter((r) => r.franchiseId === fid).flatMap((r) => { const pid = String(r.playerId); const o = read.outlooks.get(pid); return o ? [{ playerId: pid, name: info.get(pid)?.name ?? pid, minors: isMinorsSlot(r.slot), o }] : []; }),
    })),
    moves, drops,
    keepCount: rolloverRosterRule(league) === "keeper_cut" ? keeperRules(league.settings).count : null,
    minorsPct: resolveSalaryCap(league.settings).minorsPct,
  });
}

/**
 * The draft room's keeper panel, for a startup draft in a league that
 * keeps players. An auction: each team's budget after its keepers and every available player's inflated price. A snake
 * draft in a pick league: the viewer's keepers with their seats at Round Value (the seats the start wrote, or before it
 * the ones it will write: draftEngine's own seating with the picks each team holds) and every overall pick whose keeper
 * moved past a traded or shared round. `hidden` keeps other teams' keepers out of the auction's budgets.
 */
export async function draftKeepersFor(db: HostedDb, league: any, draft: any, viewer: { franchiseId: string | null; hidden: boolean }): Promise<DraftKeepersPayload> {
  const kind = keeperOutlookKind(league);
  if (!kind || draft?.type !== "startup") return { available: false };
  const order: string[] = Array.isArray(draft.draftOrder) ? draft.draftOrder : [];
  if (!order.length) return { available: false };
  const franchises: { id: string; name: string }[] = await teamNamesOf(db, league.id);
  const fname = (fid: string) => franchises.find((f) => f.id === fid)?.name ?? "A team";
  const av = await auctionView(db, draft.id, viewer.franchiseId).catch(() => null);
  if (av) {
    const lk = av.selections.some((s) => s.madeBy === "keeper") || draft.status !== "scheduled" ? null : await leagueKeep(db, league, viewer.franchiseId);
    const ordered = (list: MarketTeamInput[]) => order.flatMap((fid) => list.filter((t) => t.franchiseId === fid));
    const teams = lk ? auctionTeamsBeforeStart(lk.rules, ordered(lk.teams), av.settings.budget)
      : auctionTeamsFromBooks(order.map((fid) => ({ franchiseId: fid, name: fname(fid), mine: fid === viewer.franchiseId })), av.books, av.selections.filter((s) => s.madeBy === "keeper"), av.settings.budget);
    const taken = lk ? new Set(lk.teams.flatMap((t) => Array.from(t.keptIds))) : new Set(av.selections.map((s) => String(s.playerId)));
    const pool = await seasonPool(db, finishSeasonOf(league) + 1, league);
    const hidden = !!lk && viewer.hidden;
    const ownTaken = hidden ? new Set(lk!.teams.filter((t) => t.mine).flatMap((t) => Array.from(t.keptIds))) : undefined;
    return { available: true, kind: "auction", auction: auctionRoomKeepers({ budget: av.settings.budget, spots: av.spots, unit: "$", teams, pool, taken, hidden, ownTaken, minBid: av.settings.minBid }) };
  }
  if (kind !== "pick") return { available: false };
  const n = order.length;
  const reversal = reversalRoundOf(draft);
  const orderKind = orderKindOf(draft);
  const rounds = draftRoundsFor(league, draft);
  const [seated, traded] = await Promise.all([seatedKeepers(db, draft.id), pickOwnersFor(db, draft)]);
  // A random order still waiting for its draw: the round a keeper costs is known, his slot in it is
  // not (the order on the row is the seat order), so a seat reads "Round 5" and no overall pick is marked as moved.
  const waits = orderDrawWaits(draft);
  const moved = waits ? [] : seated.seats.filter((s) => seated.moved.has(`${s.franchiseId}:${s.playerId}`)).map((s) => s.pickNo).sort((a, b) => a - b);
  const rules = resolveKeeperSettings(league.settings);
  const movedLabel = keeperMoveLabel(rules.cost.collision);
  const fid = viewer.franchiseId;
  if (!fid || !order.includes(fid)) return { available: true, kind: "snake", seats: null, moved, movedLabel };
  const mine = await db.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot, keeper: hostedRosters.keeper, acquiredAt: hostedRosters.acquiredAt })
    .from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, fid)));
  const [read, info] = await Promise.all([outlooksFor(db, league, mine, { teams: n }), playerInfo(db, mine.map((r) => String(r.playerId)))]);
  if (!read) return { available: true, kind: "snake", seats: null, moved, movedLabel };
  let seats: { playerId: string; round: number; pickNo: number; moved: boolean }[];
  if (seated.seats.length) {
    seats = seated.seats.filter((s) => s.franchiseId === fid).map((s) => ({ playerId: s.playerId, round: s.round, pickNo: s.pickNo, moved: seated.moved.has(`${fid}:${s.playerId}`) }));
  } else {
    // Before the start: the team's keepers seated as seedKeeperSlots will seat them (after the cut every rostered player is one).
    const kept = mine.filter((r) => read.ctx.priceSet || r.keeper).sort(keeperDeclarationOrder);
    const res = assignKeeperSlots(kept.map((r) => ({ playerId: String(r.playerId), cost: read.costs.get(String(r.playerId))?.cost ?? ({ kind: "slot" } as KeeperCost) })), rounds, rules, picksHeldByRound(fid, rounds, order, reversal, traded, orderKind));
    const used = new Set<number>();
    seats = res.slots.flatMap((s) => {
      const pickNo = pickNoInRound(fid, s.round, order, reversal, traded, used, orderKind);
      if (pickNo == null) return [];
      used.add(pickNo);
      return [{ playerId: s.playerId, round: s.round, pickNo, moved: res.moved.includes(s.playerId) }];
    });
  }
  // The team's own pick in a round, by its slot in the order: who holds it now says why a keeper moved.
  const ownPick = (round: number) => { for (let slot = 1; slot <= n; slot++) { const pn = (round - 1) * n + slot; if (franchiseForPick(pn, order, reversal, orderKind) === fid) return pn; } return null; };
  const inputs: DraftSeatInput[] = seats.map((s) => {
    const cost = read.costs.get(s.playerId)?.cost;
    const costRound = cost?.kind === "round" ? cost.round : null;
    const own = s.moved && costRound != null ? ownPick(costRound) : null;
    const holder = own != null ? traded[own]?.franchiseId ?? null : null;
    return {
      playerId: s.playerId, name: info.get(s.playerId)?.name ?? s.playerId, round: s.round, seat: waits ? `Round ${s.round}` : pickLabel(s.round, overallToRoundSlot(s.pickNo, n).slotInRound),
      costRound: s.moved ? costRound : s.round, plusNext: cost?.kind === "round" && cost.plusNext,
      holder: holder && holder !== fid ? fname(holder) : null, value: read.outlooks.get(s.playerId)?.seasons[0]?.value ?? null,
    };
  });
  return { available: true, kind: "snake", moved, movedLabel, seats: inputs.length ? draftKeeperSeats({ roundValues: read.ctx.roundValues, teams: n, unit: read.ctx.unit ?? "$", collision: rules.cost.collision }, inputs) : null };
}

/**
 * The picks board's Round Value and keeper marks (surface 9; GET /keeper-outlook?view=picks), in a league whose keepers
 * cost a round: "Rd 4 · $17.9" by round, and the coming draft's picks each team's keepers will use (only the viewer's
 * while the league hides other teams' keepers). A team's acquired picks in a round go in slot order (draft position
 * before the order is set).
 */
export async function picksKeeperFor(db: HostedDb, league: any, viewer: { franchiseId: string | null; hidden: boolean }): Promise<PicksKeeperPayload> {
  if (keeperOutlookKind(league) !== "pick") return { available: false };
  const lk = await leagueKeep(db, league, viewer.franchiseId);
  if (!lk) return { available: false };
  const position = new Map(lk.franchises.map((f, i) => [f.id, i] as const));
  const picks = lk.picks.map((p) => ({ round: Number(p.round), originalId: String(p.originalFranchiseId), ownerId: String(p.currentFranchiseId), order: p.slotNo != null ? Number(p.slotNo) : 1000 + (position.get(String(p.originalFranchiseId)) ?? 0) }));
  return { available: true, ...picksKeeper(lk.rules, { teams: lk.read.ctx.teams, picks, keep: viewer.hidden ? lk.teams.filter((t) => t.mine) : lk.teams, hidden: viewer.hidden }) };
}

// ── Phase 4: Dynasty Power and the deadline reminder ───────────────────────────────────────────────

/**
 * Dynasty Power on the League tab (surface 11; GET /keeper-outlook?view=power): every team's roster and each player's
 * Frank seasons (keeperOutlook.dynastyPower adds them up). A keeper-count league counts each team's best by Proj $
 * until its cut for next season has run; after it every rostered player was kept. Rosters, not declarations, so every
 * member sees every team. Only Frank's seasons are read: no ledger, salaries or Player Values.
 */
export async function dynastyPowerFor(db: HostedDb, league: any, viewer: { franchiseId: string | null }): Promise<DynastyPowerPayload> {
  if (!keeperOutlookKind(league)) return { available: false };
  const franchises: { id: string; name: string }[] = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises)
    .where(eq(hostedFranchises.leagueId, league.id)).orderBy(asc(hostedFranchises.draftPosition));
  const rows: { franchiseId: string; playerId: string; slot: string | null }[] = await rosteredSlotsOf(db, league.id);
  const ids = Array.from(new Set(rows.map((r) => String(r.playerId))));
  const pricing = await leagueFrankPricing(league);
  const [info, frank] = await Promise.all([playerInfo(db, ids), frankSeasonsFor(db, ids, pricing)]);
  const baseSeason = finishSeasonOf(league);
  const k = keeperRules(league.settings);
  const counts = rolloverRosterRule(league) === "keeper_cut" && !priceSetFor(league, baseSeason);
  return {
    available: true,
    power: dynastyPower({
      baseSeason, keepCount: counts ? k.count : null, minorsFree: k.minorsFree, unit: hostedCapConfig(league.settings, league.seasonYear)?.config.capUnit ?? "$", valueBasis: frankBasisOf(pricing),
      teams: franchises.map((f) => ({
        franchiseId: f.id, name: f.name, mine: f.id === viewer.franchiseId,
        players: rows.filter((r) => r.franchiseId === f.id).map((r) => { const pid = String(r.playerId); return { name: info.get(pid)?.name ?? pid, minors: isMinorsSlot(r.slot), frank: frankOf(frank, pid) }; }),
      })),
    }),
  };
}

/**
 * The keeper deadline reminder's values (surface 12): for each team, its three best keeps and the player under water who
 * costs the most over his worth (keeperOutlook.keeperReminderValues), from every rostered player's outlook. `decides`
 * keeps only the players the cut decides for (a dynasty release: those carried into the window, keeperCuts' rule).
 * Keyed by team; a team with nobody to name is absent.
 */
export async function keeperReminderValuesFor(db: HostedDb, league: any, opts: { decides?: (row: any) => boolean } = {}): Promise<Map<string, KeeperReminderValues>> {
  const out = new Map<string, KeeperReminderValues>();
  if (!keeperOutlookKind(league)) return out;
  const all = await db.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot, keeper: hostedRosters.keeper, acquiredAt: hostedRosters.acquiredAt, acquiredVia: hostedRosters.acquiredVia })
    .from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const rows = opts.decides ? all.filter(opts.decides) : all;
  if (!rows.length) return out;
  const [read, info] = await Promise.all([outlooksFor(db, league, rows), playerInfo(db, rows.map((r) => String(r.playerId)))]);
  if (!read) return out;
  for (const fid of Array.from(new Set(rows.map((r) => String(r.franchiseId))))) {
    const list = rows.filter((r) => String(r.franchiseId) === fid).flatMap((r) => { const pid = String(r.playerId); const o = read.outlooks.get(pid); return o ? [{ name: info.get(pid)?.name ?? pid, o }] : []; });
    const v = keeperReminderValues(read.ctx, list);
    if (v.best.length || v.underWater) out.set(fid, v);
  }
  return out;
}

/** Frank's dollars by season for each player, and what they are priced in (the notes' words: contractValueNote). */
export interface ContractValues { byPlayer: Map<string, (number | null)[]>; basis: FrankBasis }

/**
 * Frank's dollars by season for each player (contract leagues' contract card, books and Front Office, D10): from the
 * seven-year set in the league's own settings, null where Frank has no row. Empty where the league switched values off
 * (settings.keepers.contracts.showValues) or Frank's set is missing. `basis` says "standard" only where the league's
 * own pricing cannot be read. `pricing`: the league's, where the caller already read it.
 */
export async function contractValues(db: HostedDb, league: any, playerIds: readonly string[], seasons: readonly number[], pricing?: FrankLeaguePricing): Promise<ContractValues> {
  const byPlayer = new Map<string, (number | null)[]>();
  if (!resolveContracts(league.settings).showValues || !playerIds.length) return { byPlayer, basis: "league" };
  const priced = pricing ?? (await leagueFrankPricing(league));
  const frank = await frankSeasonsFor(db, Array.from(new Set(playerIds.map(String))), priced);
  for (const pid of playerIds) byPlayer.set(String(pid), frankBySeason(frankOf(frank, String(pid)), seasons));
  return { byPlayer, basis: frankBasisOf(priced) };
}

/** contractValues' dollars alone (the sample builder's market). */
export async function contractValuesFor(db: HostedDb, league: any, playerIds: readonly string[], seasons: readonly number[]): Promise<Map<string, (number | null)[]>> {
  return (await contractValues(db, league, playerIds, seasons)).byPlayer;
}
