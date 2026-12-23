/**
 * The dynasty Front Office's reads: every roster of a league that keeps every player, as assets for
 * the next seven seasons, and a trade or cuts tried on one team. The sums are shared/hosted/foDynasty.ts; this loads
 * what they read in one pass and hands it over. Nothing is written.
 *
 * Every number comes from its owner: Frank's dollars by season from the seven-year set in this league's own settings
 *, dollars earned
 * last season from this league's Player Values (keeperLedger.finishesFor, the read the keeper outlook prices from),
 * each player's salary and its yearly raise from the keeper outlook (keeperOutlook.outlooksFor) and each team's cap by
 * season from the cap engine (contracts.capTotalFor), last season's places from the league's history
 * (rollover.seasonHistory), the picks and their values from the Front Office's picks read (foPicks.ts), Rank By from
 * rankMetrics. Where the league has nothing honest on file the piece is left out.
 */
import { asc, eq, inArray } from "drizzle-orm";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { players } from "../../shared/models/players";
import { dynastyPage, dynastyWhatIf, dfoSeasons, type DfoInput, type DfoPlayerFacts, type DfoSalaryInput } from "@shared/hosted/foDynasty";
import type { DfoWhatIf, DynastyFrontOffice } from "@shared/hosted/foDynastyTypes";
import { foPicks, type FoPicks } from "@shared/hosted/foPicks";
import { foDates } from "@shared/hosted/foShared";
import { frontOfficeKindOf } from "@shared/hosted/frontOfficeKind";
import { leagueTypeChoiceOf, keyDateUses } from "@shared/hosted/leagueType";
import { keeperOutlookKind, OUTLOOK_SEASONS } from "@shared/hosted/keeperOutlook";
import { keeperCutKind, resolveKeeperSettings } from "@shared/hosted/keeperCost";
import { resolveSalaryCap } from "@shared/hosted/keeperSalaryCap";
import { hostedCapConfig, capTotalFor } from "@shared/hosted/contracts";
import { resolveCalendar } from "@shared/hosted/calendar";
import { isMinorsSlot, leagueRosterSlotsOf, slotCount } from "@shared/hosted/rosterSlots";
import { franchiseAbbr } from "@shared/hosted/franchiseColors";
import { positionOverrideOf } from "@shared/hosted/commishOverrides";
import { orderBasis } from "@shared/hosted/pickBoard";
import { futurePickSeasons } from "@shared/hosted/trades";
import { etDate } from "@shared/hosted/etTime";
import { decimalAge } from "@shared/baseball/playerAge";
import { clockNow } from "../lib/clock";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { columnExists, tableExists } from "./schemaProbe";
import { leagueFrankPricing, frankSeasonsFor, frankBasisOf } from "./leagueFrank";
import { finishesFor, finishSeasonOf } from "./keeperLedger";
import { outlooksFor } from "./keeperOutlook";
import { managerNames } from "./managerNames";
import { foPicksFor } from "./foPicks";
import { rankMetrics } from "./rankMetrics";
import { seasonHistory } from "./rollover";

/** Who is reading: his team, whether he runs the league, and his account (Rank By lists his own boards). */
export interface DynastyFoViewer { franchiseId: string | null; commissioner: boolean; userId?: string | null }

/** Test seams: the clock, and the reads that leave the database a test builds. */
export interface DynastyFoOpts {
  nowMs?: number;
  /** Dollars earned in `season` in this league's scoring, by player (Player Values); empty when it has no stats. */
  earned?: (league: any, season: number) => Promise<Map<string, number>>;
  /** Rank By's numbers (rankMetrics reads the site's rankings). */
  metrics?: (league: any, userId: string | null, playerIds: string[]) => Promise<DynastyFrontOffice["metrics"]>;
}

const DRAFT_WORD = "Rookie Draft";

async function playerFacts(db: HostedDb, ids: string[], settings: any, nowMs: number): Promise<Map<string, DfoPlayerFacts>> {
  const out = new Map<string, DfoPlayerFacts>();
  // Probe first: a failed statement would poison the caller's transaction, and older schemas lack birth_date.
  if (!ids.length || !(await tableExists(db, "players"))) return out;
  const withBirth = await columnExists(db, "players", "birth_date");
  for (let i = 0; i < ids.length; i += 500) {
    const cols: any = { id: players.id, name: players.name, team: players.team, positions: players.positions, age: players.age, ...(withBirth ? { birthDate: players.birthDate } : {}) };
    const rows = await (db as any).select(cols).from(players).where(inArray(players.id, ids.slice(i, i + 500)));
    for (const p of rows) {
      const id = String(p.id);
      out.set(id, { name: p.name ?? id, positions: positionOverrideOf(settings, id) ?? (Array.isArray(p.positions) ? p.positions.map(String) : []), mlbTeam: p.team ?? null, age: decimalAge(p.birthDate, p.age, nowMs) });
    }
  }
  return out;
}

const earnedFromFinishes = async (db: HostedDb, league: any): Promise<Map<string, number>> =>
  new Map(Array.from(await finishesFor(db, league, resolveKeeperSettings(league.settings), { always: true })).flatMap(([id, f]) => (f.earned != null && Number.isFinite(f.earned) ? [[id, Number(f.earned)] as [string, number]] : [])));

/** Last season's final places from the league's history: each current team's place and its line, when that season is archived. */
async function lastSeasonOf(db: HostedDb, league: any, season: number, teamIds: readonly string[]): Promise<DfoInput["last"]> {
  const history = await seasonHistory(db, league).catch((e: any) => { console.warn("[front-office] season history:", e?.message ?? e); return null; });
  const row = history?.on ? history.seasons.find((s: any) => Number(s.season) === season) : null;
  const standings: any[] = Array.isArray(row?.standings) ? row.standings : [];
  const byTeam = new Map<string, { place: number; line: string | null }>();
  for (const r of standings) {
    const fid = r?.franchiseId ? String(r.franchiseId) : null;
    if (fid && teamIds.includes(fid) && Number(r.rank) > 0) byTeam.set(fid, { place: Number(r.rank), line: typeof r.line === "string" && r.line ? r.line : null });
  }
  return byTeam.size ? { season, byTeam } : null;
}

/** A dynasty league's rosters as the sums read them (DfoInput), in one pass. Throws `not_dynasty` for any other league. */
async function loadAssets(db: HostedDb, league: any, viewer: DynastyFoViewer, opts: DynastyFoOpts = {}): Promise<DfoInput> {
  if (frontOfficeKindOf(league) !== "dynasty") throw err("not_dynasty", "This league does not carry every player over from year to year, so it has no dynasty Front Office.");
  const settings: any = league.settings ?? {};
  const nowMs = opts.nowMs ?? clockNow();
  const baseSeason = finishSeasonOf(league);
  const seasons = dfoSeasons(baseSeason);
  const [franchises, rows] = await Promise.all([
    (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name, abbrev: hostedFranchises.abbrev, userId: hostedFranchises.userId }).from(hostedFranchises)
      .where(eq(hostedFranchises.leagueId, league.id)).orderBy(asc(hostedFranchises.draftPosition)) as Promise<{ id: string; name: string; abbrev: string | null; userId: string | null }[]>,
    (db as any).select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot, keeper: hostedRosters.keeper, acquiredAt: hostedRosters.acquiredAt, acquiredVia: hostedRosters.acquiredVia })
      .from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)) as Promise<any[]>,
  ]);
  const teamIds = franchises.map((f) => String(f.id));
  const ids = Array.from(new Set(rows.map((r) => String(r.playerId))));
  const salaried = keeperOutlookKind(league) === "salary";
  const teamCount = Number(league.teamCount) || franchises.length || 12;
  const emptyPicks = (teams: { franchiseId: string; name: string; abbr: string; manager: string | null }[]): FoPicks =>
    foPicks({ picks: [], boards: [], teams, viewerFranchiseId: viewer.franchiseId, basis: orderBasis(settings), conditions: [], draftWord: DRAFT_WORD, futurePicks: futurePickSeasons(league) > 0, commissioner: viewer.commissioner });

  const pricing = await leagueFrankPricing(league);
  const [facts, frank, earned, last, managers, outlook, picksRead, metrics] = await Promise.all([
    playerFacts(db, ids, settings, nowMs),
    frankSeasonsFor(db, ids, pricing),
    (opts.earned ? opts.earned(league, baseSeason) : earnedFromFinishes(db, league)).catch((e: any) => { console.warn("[front-office] dollars earned:", e?.message ?? e); return new Map<string, number>(); }),
    lastSeasonOf(db, league, baseSeason, teamIds),
    managerNames(db, settings, franchises).catch(() => new Map<string, string | null>()),
    // A salary league: each player's salary now and after each season's raise, as the keeper outlook prices it.
    salaried && rows.length ? outlooksFor(db, league, rows, { teams: teamCount }).catch((e: any) => { console.warn("[front-office] salaries unavailable:", e?.message ?? e); return null; }) : Promise.resolve(null),
    foPicksFor(db, league, { franchiseId: viewer.franchiseId, commissioner: viewer.commissioner, draftWord: DRAFT_WORD, nowMs }).catch((e: any) => { console.warn("[front-office] picks:", e?.message ?? e); return null; }),
    (opts.metrics ? opts.metrics(league, viewer.userId ?? null, ids) : rankMetrics(db, league, viewer.userId ?? null, ids)).catch((e: any) => { console.warn("[front-office] rank metrics:", e?.message ?? e); return null; }),
  ]);

  const teams = franchises.map((f) => ({ franchiseId: String(f.id), name: String(f.name), abbr: franchiseAbbr(String(f.name), f.abbrev), manager: managers.get(f.id) ?? null }));
  let salary: DfoInput["salary"] = null;
  if (salaried && outlook && outlook.kind === "salary") {
    const cap = hostedCapConfig(settings, league.seasonYear);
    const sc = resolveSalaryCap(settings);
    const n = Math.min(seasons.length, OUTLOOK_SEASONS);
    const byPlayer = new Map<string, DfoSalaryInput>();
    for (const r of rows) {
      const o = outlook.outlooks.get(String(r.playerId));
      if (!o) continue;
      byPlayer.set(`${r.franchiseId}:${r.playerId}`, { now: o.now?.amount != null ? o.now.label : null, seasons: o.seasons.slice(0, n).map((s) => (s.cost.kind === "salary" ? s.cost.amount : null)), raiseLine: o.raiseLine });
    }
    salary = {
      byPlayer, seasons: n,
      caps: new Map(teamIds.map((fid) => [fid, seasons.slice(0, n).map((s) => (cap ? capTotalFor(cap, s, fid) : null))] as const)),
      minorsPct: sc.minorsPct, capLimits: !!cap && sc.overCap !== "shown", releases: keeperCutKind(league) === "releases",
    };
  }

  // The dates the page leads with: the release deadline where the league has one, the draft, the season's start, the trade deadline.
  const releases = !!salary?.releases;
  const cal = resolveCalendar(settings.calendar, league.seasonYear, league.mode === "postseason" ? "postseason" : "season");
  const dates = foDates(cal, etDate(nowMs), { ...keyDateUses(league), keepers: releases }, ["keeperDeadline", "draftDate", "openingDay", "tradeDeadline"],
    { keeperDeadline: "Release Deadline", draftDate: rows.length ? DRAFT_WORD : "Draft" });

  return {
    baseSeason, unit: hostedCapConfig(settings, league.seasonYear)?.config.capUnit ?? "$",
    teams, rosters: rows.map((r) => ({ franchiseId: String(r.franchiseId), playerId: String(r.playerId), minors: isMinorsSlot(r.slot) })),
    players: facts,
    frank: new Map(Array.from(frank, ([id, list]) => [id, list.filter((s) => s.dollars != null).map((s) => ({ season: s.season, dollars: s.dollars! }))] as const)),
    valueBasis: frankBasisOf(pricing),
    earned: earned.size ? earned : null,
    last, salary,
    picks: picksRead ?? emptyPicks(teams),
    dates,
    minorsSlots: slotCount(leagueRosterSlotsOf(settings), "MiLB") > 0,
    noCount: leagueTypeChoiceOf(league) === "keeper",
    metrics,
    viewer: { franchiseId: viewer.franchiseId, commissioner: viewer.commissioner },
  };
}

/**
 * GET /api/hosted/leagues/:id/front-office/dynasty: every roster as assets for seven seasons, every player, the rookie
 * picks and the charts. Dynasty Front Office leagues only (409 not_dynasty otherwise).
 */
export async function dynastyFrontOfficePage(db: HostedDb, league: any, viewer: DynastyFoViewer, opts: DynastyFoOpts = {}): Promise<DynastyFrontOffice> {
  return dynastyPage(await loadAssets(db, league, viewer, opts));
}

/**
 * POST /api/hosted/leagues/:id/front-office/dynasty/what-if: one team after a trade with one partner and any cuts, both
 * teams priced in Frank's dollars by season. Nothing is saved and no verdict is given. A scenario that cannot be read is
 * refused in plain words (409 bad_scenario).
 */
export async function dynastyFrontOfficeWhatIf(db: HostedDb, league: any, franchiseId: string, scenario: unknown, viewer: DynastyFoViewer = { franchiseId: null, commissioner: false }, opts: DynastyFoOpts = {}): Promise<DfoWhatIf> {
  // The what-if reads rosters, dollars, salaries and picks; Rank By's numbers play no part in it.
  const input = await loadAssets(db, league, viewer, { ...opts, metrics: async () => null });
  const out = dynastyWhatIf(input, String(franchiseId), scenario);
  if ("problem" in out) throw err("bad_scenario", out.problem);
  return out;
}
