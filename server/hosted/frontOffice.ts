/**
 * The Front Office's reads: a contract league's books for every team, five seasons out, and a what-if on
 * one team. The sums are shared/hosted/frontOffice.ts; this loads the books once (contracts, cap ledger, rosters, teams,
 * then player facts, Frank's dollars and Player Values together) and hands them over. Nothing is written.
 *
 * Every number comes from its owner: contracts and the ledger from the salary store (contracts.ts), Frank's dollars by
 * season from the keeper outlook's reads in the league's own settings (contractValues, leagueFrank.frankSeasonPool), dollars earned from Player Values (the league's
 * own scoring, never a projection; playerValues.earnedDollarsFor, which the rollover's escalator reads too), the offseason's phases from contractOffseason.ts,
 * who is a free agent from the player pool rules the Players list uses, and the roster limit from the add engine's.
 * Where the league has nothing honest on file (no stats yet, no rollover rows) the field is null and the page leaves it out.
 */
import { eq } from "drizzle-orm";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import { frontOfficePage as pageOf, frontOfficeWhatIf as whatIfOf, FO_FREE_AGENTS, type FoBooks, type FoPlayerFacts, type FoRosterRow, type FoPaidDeal, type FoViewer } from "@shared/hosted/frontOffice";
import type { FrontOfficePage, FoScenario, FoWhatIf } from "@shared/hosted/frontOfficeTypes";
import { bookSeasons } from "@shared/hosted/capWhatIf";
import { resolveContracts } from "@shared/hosted/contractMode";
import { arbitrationOn, faAuctionModeOf } from "@shared/hosted/keeperSalaryCap";
import { faAuctionCalendarHelp } from "@shared/hosted/blindAuction";
import { contractCalendar, lastRolloverOf, rolledInto } from "@shared/hosted/contractOffseason";
import { resolveAuctionSettings } from "@shared/hosted/auction";
import { resolveCopies, unavailableIds, resolvePool, playerInLeaguePool } from "@shared/hosted/playerPool";
import { poolMovesOf, positionOverrideOf } from "@shared/hosted/commishOverrides";
import { franchiseAbbr } from "@shared/hosted/franchiseColors";
import { etDate } from "@shared/hosted/etTime";
import { clockNow } from "../lib/clock";
import { seasonAge } from "../lib/playerStats";
import { getPlayersWithRankings } from "../storage/players.storage";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { loadContracts, loadLedger, contractCapOf } from "./contracts";
import { blindAuctionWindowOf } from "./blindAuction";
import { rolloverDealsFor } from "./contractHistory";
import { calendarsOf, playerFacts, rosteredOf } from "./contractOffseason";
import { contractValues } from "./keeperOutlook";
import { leagueFrankPricing, frankSeasonPool, frankBasisOf } from "./leagueFrank";
import { type FrankLeaguePricing, earnedDollarsFor } from "./playerValues";
import { leagueRules } from "./eligibility";
import { gameFor } from "./fun/dynastyShell";
import { rosterLimit, leaguePhase, pastCutDownOn } from "./fun/freeAgency";
import { poolIdentities, teamManagerName } from "./managerNames";
import { isSample } from "./leagueViewer";
import { draftHeldRows, milbHeldIds } from "./draftHolds";

/** Who is reading: his team, whether he runs the league, and his account (a sample league names only his own seat's manager). */
export interface FrontOfficeViewer extends FoViewer { userId?: string | null }

/** Test seams: the clock, and the reads that leave the database a test builds (Player Values and FanRanked's board). */
export interface FrontOfficeOpts {
  nowMs?: number;
  /** Player Values dollars earned in exactly that season, by player; empty when it has no stats. */
  earned?: (league: any, season: number) => Promise<Map<string, number>>;
  /** FanRanked's board, best first (the order of free agents where Frank's values do not show). */
  board?: () => Promise<{ id: string; team?: string | null }[]>;
  /** Players to load facts and values for besides the ones on the page (a what-if's targets). */
  alsoPlayers?: string[];
}

/** How deep into Frank's free agents to look where the league's player pool leaves clubs out (AL Only, NL Only, custom). */
const POOL_SCAN = 600;

/** The first of the seasons that has an answer: this one once it has stats, else the one before. */
async function latestWith<T extends { size: number }>(seasons: number[], read: (season: number) => Promise<T>): Promise<{ season: number; got: T } | null> {
  for (const season of seasons) {
    const got = await read(season).catch((e: any) => { console.warn("[front-office] season read:", e?.message ?? e); return null; });
    if (got && got.size) return { season, got };
  }
  return null;
}

/**
 * A contract league's books as the sums read them (FoBooks), in one pass. Throws the books' own refusal (no_contracts)
 * for any other league.
 */
async function loadBooks(db: HostedDb, league: any, viewer: FrontOfficeViewer, opts: FrontOfficeOpts = {}): Promise<FoBooks> {
  const cap = contractCapOf(league);
  const season = Number(league.seasonYear);
  const seasons = bookSeasons(season);
  const settings: any = league.settings ?? {};
  const valuesOn = resolveContracts(settings).showValues;
  const nowMs = opts.nowMs ?? clockNow();
  // Frank's dollars in this league's own settings, read once for the books and the free-agent market.
  const pricing: FrankLeaguePricing = valuesOn ? await leagueFrankPricing(league) : { kind: "standard" };

  const [contracts, ledger, franchises, rostered, frank] = await Promise.all([
    loadContracts(db as any, league.id), loadLedger(db as any, league.id),
    (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name, abbrev: hostedFranchises.abbrev, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)) as Promise<{ id: string; name: string; abbrev: string | null; userId: string | null }[]>,
    rosteredOf(db, league.id),
    valuesOn ? frankSeasonPool(db, season, pricing) : Promise.resolve(new Map<string, number>()),
  ]);
  const rosters: FoRosterRow[] = Array.from(rostered, ([key, slot]) => { const cut = key.indexOf(":"); return { franchiseId: key.slice(0, cut), playerId: key.slice(cut + 1), slot }; });

  // Free agents: on no team in this league and inside its player pool, as the Players list decides it. A player let go
  // is off his roster, so he is one; a deal held for the Decision Window is still on its team, so he is not.
  // PD1 and PD2: a player picked in a draft still running, or held by the split league's MiLB draft, is no free agent.
  const taken = new Set(unavailableIds([...rosters, ...(await draftHeldRows(db, league.id))], null, resolveCopies(settings)));
  for (const id of await milbHeldIds(db, league.id)) taken.add(id);
  const lp = resolvePool(settings);
  const moves = poolMovesOf(settings);
  const everyClub = lp.mode === "all";
  let freeAgents: string[] = [];
  let pool: number[] | null = null;
  let clubs = new Map<string, { mlbTeam: string | null }>();
  if (frank.size) {
    const open = Array.from(frank).filter(([id]) => !taken.has(id)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    // A pool that leaves clubs out needs each candidate's club; the whole of MLB does not.
    if (!everyClub) clubs = await playerFacts(db, open.slice(0, POOL_SCAN).map(([id]) => id));
    const inPool = (everyClub ? open : open.slice(0, POOL_SCAN)).filter(([id]) => playerInLeaguePool({ id, team: clubs.get(id)?.mlbTeam ?? null }, lp, moves));
    freeAgents = inPool.slice(0, FO_FREE_AGENTS).map(([id]) => id);
    pool = inPool.map(([, dollars]) => dollars);
  } else {
    // Frank's values are off (or he has none for this season): the free agents come in FanRanked's board order.
    const board = await (opts.board ?? (() => getPlayersWithRankings("dynasty")))().catch((e: any) => { console.warn("[front-office] board:", e?.message ?? e); return [] as { id: string; team?: string | null }[]; });
    for (const p of board) {
      if (taken.has(String(p.id)) || !playerInLeaguePool({ id: String(p.id), team: p.team ?? null }, lp, moves)) continue;
      freeAgents.push(String(p.id));
      if (freeAgents.length >= FO_FREE_AGENTS) break;
    }
  }

  const ids = Array.from(new Set([...contracts.map((c) => c.playerId), ...freeAgents, ...ledger.map((l) => l.playerId).filter((id): id is string => !!id), ...(opts.alsoPlayers ?? [])]));
  const earnedOf = opts.earned ?? earnedDollarsFor;
  const last = lastRolloverOf(settings);
  const [facts, values, identity, earnedRead] = await Promise.all([
    playerFacts(db, ids),
    contractValues(db, league, ids, seasons, pricing).then((v) => v.byPlayer).catch((e: any) => { console.warn("[front-office] the projected values:", e?.message ?? e); return new Map<string, (number | null)[]>(); }),
    poolIdentities(db, franchises.map((f) => f.userId)),
    // The last season with stats in this league's scoring: this one once it has any, else the one before.
    latestWith([season, season - 1], (s) => earnedOf(league, s).catch((e: any) => { console.warn("[front-office] dollars earned:", e?.message ?? e); return new Map<string, number>(); })),
  ]);

  // Paid: this season's books while it is being played; for a finished season, the deals each team held when it ended,
  // which only the contract history's rollover rows still have (a tag or a rollover raise rewrites the contract itself).
  let paid: FoBooks["paid"] = null;
  if (earnedRead?.season === season) paid = { season, deals: null };
  else if (earnedRead && rolledInto(last, season)) {
    const deals: FoPaidDeal[] = (await rolloverDealsFor(db, league.id, season - 1)).map((d) => ({ franchiseId: d.franchiseId, playerId: d.playerId, paid: d.rookieClock ? 0 : d.salary }));
    if (deals.length) paid = { season: season - 1, deals };
  }

  const players = new Map<string, FoPlayerFacts>(Array.from(facts, ([id, f]) => [id, {
    name: f.name, positions: positionOverrideOf(settings, id) ?? f.positions, mlbTeam: f.mlbTeam, age: seasonAge(f.birthDate, season) ?? f.age,
  }] as [string, FoPlayerFacts]));

  // A Free-Agent Auction is ahead when the league is in the offseason it rolled into and the auction's day has not passed.
  const { cal, next } = calendarsOf(league);
  const calendar = contractCalendar({ cal, next, season, last, today: etDate(nowMs), arbitration: arbitrationOn(settings), faAuctionHelp: faAuctionCalendarHelp(settings), faAuctionDaily: faAuctionModeOf(settings) === "blind" });
  const fa = calendar.phases.find((p) => p.key === "faAuction");
  // A blind daily auction runs for weeks: it is ahead until its own window says it ended (the season, full rosters or
  // the quiet days), and while it is open the market says through which day.
  const blind = await blindAuctionWindowOf(db, league, nowMs);
  const ahead = blind ? blind.season === season && blind.state !== "ended" : calendar.season === season && !!fa && fa.state !== "past";
  const through = blind && ahead && blind.state === "open" ? blind.lastDay : null;
  const auction = resolveAuctionSettings(settings.draft?.auction, "live", null);
  const sample = isSample(league);

  return {
    settings, season, cap, contracts, ledger, rosters,
    teams: franchises.map((f) => ({ franchiseId: String(f.id), name: String(f.name), abbr: franchiseAbbr(String(f.name), f.abbrev), manager: teamManagerName(f, identity, { sample, readerId: viewer.userId ?? null }) })),
    rosterLimit: rosterLimit(gameFor(league), leagueRules(league), leaguePhase(league, nowMs), pastCutDownOn(league, nowMs)),
    players, valuesOn, values, valueBasis: frankBasisOf(pricing),
    earned: earnedRead ? { season: earnedRead.season, dollars: earnedRead.got } : null,
    paid,
    freeAgents, pool,
    auction: { ahead, date: ahead ? (blind ? blind.opensOn : fa!.from) : null, through, minBid: auction.minBid, step: auction.increment },
  };
}

/**
 * GET /api/hosted/leagues/:id/front-office: every team's books for five seasons with Frank's value beside them, every
 * contract, the free-agent market and the league's totals. Contract leagues only (409 no_contracts otherwise).
 */
export async function frontOfficePage(db: HostedDb, league: any, viewer: FrontOfficeViewer, opts: FrontOfficeOpts = {}): Promise<FrontOfficePage> {
  return pageOf(await loadBooks(db, league, viewer, opts), viewer);
}

/**
 * POST /api/hosted/leagues/:id/front-office/what-if: one team as it would stand after cuts and auction targets. Nothing is saved. A scenario that cannot be run is refused in plain words (409 bad_scenario).
 */
export async function frontOfficeWhatIf(db: HostedDb, league: any, franchiseId: string, scenario: FoScenario, viewer: FrontOfficeViewer = { franchiseId: null, commissioner: false }, opts: FrontOfficeOpts = {}): Promise<FoWhatIf> {
  const targets = Array.isArray((scenario as any)?.targets) ? (scenario as any).targets.map((t: any) => t?.playerId).filter((id: unknown): id is string => typeof id === "string" && !!id).slice(0, 20) : [];
  const books = await loadBooks(db, league, viewer, { ...opts, alsoPlayers: targets });
  const out = whatIfOf(books, String(franchiseId), scenario, viewer);
  if ("problem" in out) throw err("bad_scenario", out.problem);
  return out;
}
