/**
 * Dynasty Management tab. One payload: every team's roster ranked by Player Values with
 * keeper flags, the league's keeper rules, and the draft picks for the next three seasons laid out slot by slot.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedFranchises, hostedRosters } from "@shared/schema";
import { players } from "../../shared/models/players";
import { type HostedDb } from "./core/db";
import { loadPicks } from "./picks";
import { columnExists, tableExists } from "./schemaProbe";
import { projectedDraftRanking, rankedFranchiseIds } from "./draftOrder";
import { valuesFor } from "./playerValues";
import { resolveCalendar } from "@shared/hosted/calendar";
import { isMinorsSlot, isIlSlot } from "@shared/hosted/rosterSlots";
import { keeperRules, keeperSplit, veteranLimit } from "@shared/hosted/keeperRules";
import { type KeeperRaiseParts, type PlayerFinish, resolveKeeperSettings, costLabel, keeperRuleSentences, raisePartsLine, playerCostKind, keeperSeatRounds, heldPicksOf, heldRoundsFromPicks, keeperStatusOf, keepersSaved, PLAYER_COST_HEAD, type KeeperCost, type KeeperStatus } from "@shared/hosted/keeperCost";
import { playerCostsFor, comingDraftRounds } from "./keeperLedger";
import { prospectFlags } from "./rollover";
import { prospectMarksFor } from "./prospectMarks";
import { managerNames } from "./managerNames";
import { outlooksFor, deskSetupFor } from "./keeperOutlook";
import { seatMask } from "./lineupVisibility";
import { etEndOfDayMs } from "@shared/hosted/etTime";
import type { LineupViewer } from "@shared/hosted/lineupVisibility";
import { nextSeasonValue, keptHead, type NextSeasonValue, type KeptHeadItem, type KeeperDeskRules } from "@shared/hosted/keeperOutlook";

export interface BoardPlayer {
  playerId: string; name: string; mlb: string | null; positions: string[]; age: number | null; slot: string | null; minors: boolean; il: boolean; keeper: boolean; value: number | null; rank: number | null; prospect: boolean;
  /** The orange P and the purple M beside his name, by the Players lists' rule (prospectMarks.ts, Dec 9 2026). */
  prospectMark: boolean; minorsMark: boolean;
  /** Keeper customization: what keeping him costs under the league's rule, and what he would cost next year if kept again. */
  cost: KeeperCost; costLabel: string; nextCost: KeeperCost; nextCostLabel: string;
  /** Keeper price in dollars (contract salary or last price, plus the keeper raise), and next year's if kept again; null without one. */
  price: number | null; nextPrice: number | null;
  /** How the price was reached ("$38 +$3 yearly +$10 finish #2"), when a raise or the finish raise added to it. */
  priceLine: string | null;
  /** The parts of that price and his finish, for the desk's breakdown (keeperCost.raiseSteps); null without a price. */
  raise: { parts: KeeperRaiseParts; finish: PlayerFinish | null } | null;
  /** The cost basis (round at the last draft, seasons kept), for the commissioner's Set Cost control. */
  basis: { via: string; round: number | null; kept: number; keptTotal: number };
  /** This season's salary (keeperLedger.playerCostsFor), null without one. */
  salary: number | null;
  /** The Team Rosters cell under keepers.costHead: "$52" or "Rd 14"; null when the league shows no cost. */
  costCell: string | null;
  /** Keeper and Dynasty Values, Phase 2: next season's keeper cost, Frank's Next Season $ and the surplus (keeperOutlook.nextSeasonValue); null where the league keeps nobody. */
  next: NextSeasonValue | null;
}
export interface BoardTeam { id: string; name: string; /** The Manager column. */ manager: string | null; mine: boolean; rosterSize: number;
  /**
   * The kept figures: how many, the veteran and prospect split, their value, and (draft-round model) the rounds they fill,
   * low to high, seated like the draft (traded picks and collisions). Null for a team whose keeper flags are masked for
   * this viewer (a league that hides keepers until the deadline, not the viewer's team, not the commissioner): they would
   * name the hidden keepers, the rounds beside each player's "Rd 3" cost above all.
   */
  kept: number | null; keptVeterans: number | null; keptProspects: number | null; keptValue: number | null; keptRounds: number[] | null;
  /** Where the team's keeper list stands, from its real count, so a masked team still shows it (Teams Declared); null where the league keeps everyone. */
  status: KeeperStatus | null;
  /** Picks held per round this season, null without pick rows (keeperCost.heldPicksOf). */ heldRounds: Record<string, number> | null;
  /** The team's cap next season, where its salaries sit under a team cap; null without one. */ capNext: number | null;
  /** The Team Rosters header's kept figures (keeperOutlook.keptHead); null where the league hides this team's keepers or keeps nobody. */ keptHead: KeptHeadItem[] | null;
  players: BoardPlayer[] }
import { seasonOrder, buildSeasonBoard, type PickCell, type SeasonBoard } from "@shared/hosted/pickBoard";
import { decimalAge } from "@shared/baseball/playerAge";
export { seasonOrder, buildSeasonBoard, type PickCell, type SeasonBoard };

/**
 * Keeper customization: with hidden visibility, other teams' keeper picks stay private until the deadline (the
 * commissioner sees all). Every read that returns another team's keeper flags asks this (the board, a team's
 * roster, the rosters export).
 */
export function keeperPicksHidden(league: any, nowMs = clockNow(), isCommissioner = false): boolean {
  if (isCommissioner) return false;
  if (resolveKeeperSettings(league.settings).visibility !== "hidden" || !(keeperRules(league.settings).count > 0)) return false;
  // Keepers locked for this season (the nightly cut, Lock Keepers, or a startup draft's start before the deadline day):
  // every team's list is final, so nothing is hidden, in the draft room least of all.
  const cutSeason = Number(league.settings?.keepers?.cutSeason);
  if (Number.isInteger(cutSeason) && cutSeason === Number(league.seasonYear)) return false;
  const cal = resolveCalendar(league.settings?.calendar, league.seasonYear, league.mode === "postseason" ? "postseason" : "season");
  return nowMs <= etEndOfDayMs(cal.keeperDeadline);
}

export async function dynastyBoard(db: HostedDb, league: any, viewerFranchiseId: string | null, nowMs = clockNow(), opts: { isCommissioner?: boolean } = {}) {
  const rules = keeperRules(league.settings);
  const full = resolveKeeperSettings(league.settings);
  const cal = resolveCalendar(league.settings?.calendar, league.seasonYear, league.mode === "postseason" ? "postseason" : "season");
  const deadlineMs = etEndOfDayMs(cal.keeperDeadline);
  const open = rules.count > 0 && nowMs <= deadlineMs;
  const hidden = keeperPicksHidden(league, nowMs, !!opts.isCommissioner);
  const franchises = await (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises)
    .where(eq(hostedFranchises.leagueId, league.id)).orderBy(asc(hostedFranchises.draftPosition));
  const rows = await (db as any).select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot, keeper: hostedRosters.keeper, acquiredVia: hostedRosters.acquiredVia, acquiredAt: hostedRosters.acquiredAt })
    .from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  // Every player's cost (keeperLedger.playerCostsFor): a keeper count league as before, and now a dynasty league that
  // keeps everyone at a salary or any salary cap league, so Team Rosters shows the salaries.
  const costKind = playerCostKind(league);
  const costs = await playerCostsFor(db, league, rows, { always: rules.count > 0 });
  const noCost = { facts: { via: "unknown", round: null, kept: 0, keptTotal: 0, lockedRound: null }, cost: { kind: "none" as const }, nextCost: { kind: "none" as const }, price: null, salary: null, view: null };
  const ids: string[] = Array.from(new Set(rows.map((r: any) => String(r.playerId))));
  const info = new Map<string, any>();
  // Probe first: a failed statement would poison the caller's transaction, and older schemas lack birth_date.
  if (ids.length && (await tableExists(db, "players"))) {
    const withBirth = await columnExists(db, "players", "birth_date");
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const cols: any = { id: players.id, name: players.name, team: players.team, positions: players.positions, ...(withBirth ? { birthDate: players.birthDate } : {}) };
      const got = await (db as any).select(cols).from(players).where(inArray(players.id, chunk));
      for (const p of got) info.set(p.id, p);
    }
  }
  const values = ids.length ? await valuesFor(league, ids).catch(() => ({} as Record<string, any>)) : {};
  // Keeper and Dynasty Values, Phase 2: every rostered player's next season, the desk's pricing, each
  // team's cap next season. Every member sees every team's values; the kept figures follow the keeper flags' masking.
  const read = rows.length ? await outlooksFor(db, league, rows, { costs, teams: Number(league.teamCount) || franchises.length || 12 }).catch((err) => { console.warn("[dynastyBoard] keeper values unavailable:", err?.message ?? err); return null; }) : null;
  const setup = read ? deskSetupFor(league, read) : null;
  // Prospect or rookie eligible: only worked out when the league reserves keeper spots for them.
  const prospects = rules.prospectSpots > 0 ? await prospectFlags(db, league, rows.map((r: any) => ({ playerId: r.playerId, slot: r.slot ?? null }))) : new Map<string, boolean>();
  const marks = await prospectMarksFor(db, ids);
  const now = new Date(nowMs);
  const managers = await managerNames(db, league.settings, franchises);
  const picks = (await loadPicks(db, league.id)).filter((p: any) => !p.usedByDraftId || p.season >= league.seasonYear);
  // The picks each team holds per round this season, so the desk seats keepers the way
  // the draft will. A league with no pick rows this season holds one pick a round (null).
  const seasonPicks = picks.filter((p: any) => Number(p.season) === Number(league.seasonYear) && !p.usedByDraftId);
  const rounds = await comingDraftRounds(db, league);
  const heldRoundsOf = (fid: string): Record<string, number> | null => heldRoundsFromPicks(seasonPicks, fid, rounds);
  const teams: BoardTeam[] = franchises.map((f: any) => {
    const mask = hidden && f.id !== viewerFranchiseId;
    const list: BoardPlayer[] = rows.filter((r: any) => r.franchiseId === f.id).map((r: any) => {
      const p = info.get(r.playerId);
      const v = (values as any)[r.playerId];
      const c = costs.get(r.playerId) ?? noCost;
      return {
        playerId: r.playerId, name: p?.name ?? r.playerId, mlb: p?.team ?? null, positions: Array.isArray(p?.positions) ? p.positions : [],
        age: decimalAge(p?.birthDate, null, now.getTime()), slot: r.slot ?? null, minors: isMinorsSlot(r.slot), il: isIlSlot(r.slot), keeper: mask ? false : !!r.keeper,
        value: v ? Math.round(Number(v.dollars) * 10) / 10 : null, rank: v ? Number(v.rank) : null, prospect: prospects.get(r.playerId) === true,
        prospectMark: marks.get(String(r.playerId))?.prospect === true, minorsMark: marks.get(String(r.playerId))?.inMinors === true,
        cost: c.cost, costLabel: costLabel(c.cost), nextCost: c.nextCost, nextCostLabel: costLabel(c.nextCost),
        price: c.price?.price ?? null, nextPrice: c.price?.next ?? null,
        priceLine: raisePartsLine(c.price?.parts, c.price?.finish, full.escalator.rankBy),
        raise: c.price?.parts ? { parts: c.price.parts, finish: c.price.finish ?? null } : null,
        basis: { via: c.facts.via, round: c.facts.round, kept: c.facts.kept, keptTotal: c.facts.keptTotal },
        salary: c.salary, costCell: c.view?.cell ?? null,
        next: read && read.outlooks.has(String(r.playerId)) ? nextSeasonValue(read.ctx, read.outlooks.get(String(r.playerId))!) : null,
      };
    });
    list.sort((a, b) => (b.value ?? -999) - (a.value ?? -999) || a.name.localeCompare(b.name));
    // A masked team's figures come from the unmasked rows, so its status is real; the figures themselves go out null.
    const keptRows = rows.filter((r: any) => r.franchiseId === f.id && r.keeper);
    const keptPlayers = mask ? keptRows.map((r: any) => ({ slot: r.slot ?? null, minors: isMinorsSlot(r.slot), prospect: prospects.get(r.playerId) === true, value: (values as any)[r.playerId] ? Math.round(Number((values as any)[r.playerId].dollars) * 10) / 10 : null, cost: (costs.get(r.playerId) ?? noCost).cost })) : list.filter((p) => p.keeper);
    const split = keeperSplit(keptPlayers, rules);
    const capNext = setup ? setup.capNext(f.id) : null;
    // A league that keeps everyone (no keeper count) keeps the whole roster.
    const keptIds = new Set(rules.count > 0 ? list.filter((p) => p.keeper).map((p) => p.playerId) : list.map((p) => p.playerId));
    const keptValue = Math.round(keptPlayers.reduce((s: number, p: any) => s + (p.value ?? 0), 0) * 10) / 10;
    const keptRounds = full.cost.model === "draft_round" ? keeperSeatRounds(keptPlayers.map((p: any) => p.cost).filter((c: KeeperCost) => c.kind === "round"), rounds, full, heldPicksOf(heldRoundsOf(f.id))).rounds : keptPlayers.map((p: any) => p.cost).filter((c: KeeperCost) => c.kind === "round").map((c: any) => Number(c.round)).sort((a: number, b: number) => a - b);
    return {
      id: f.id, name: f.name, manager: managers.get(f.id) ?? null, mine: f.id === viewerFranchiseId, rosterSize: list.length,
      // Hidden keepers: a masked team's kept figures go out null on the website and in the app alike.
      kept: mask ? null : split.total, keptVeterans: mask ? null : split.veterans, keptProspects: mask ? null : split.prospects, keptValue: mask ? null : keptValue,
      keptRounds: mask ? null : keptRounds,
      status: keeperStatusOf(split.total, { count: rules.count, min: full.min }, keepersSaved(league.settings, String(f.id), Number(league.seasonYear))),
      heldRounds: heldRoundsOf(f.id),
      capNext,
      keptHead: setup && !mask ? keptHead(setup.rules, { players: list, heldRounds: heldRoundsOf(f.id), capNext }, keptIds) : null,
      players: list,
    };
  });
  const ranked = await rankedFranchiseIds(db, league.id, { shared: true }).catch(() => ({ ranked: franchises.map((f: any) => f.id), source: "draft_position" as const }));
  const projected = await projectedDraftRanking(db, league, ranked);
  const fids = franchises.map((f: any) => f.id);
  const seasons = [0, 1, 2].map((k) => Number(league.seasonYear) + k);
  const boards = seasons.map((season) => { const o = seasonOrder(picks, season, projected, fids, projected.basis); return buildSeasonBoard(picks, season, o.order, o.source); });
  return {
    keepers: {
      count: rules.count, minorsFree: rules.minorsFree, prospectSpots: rules.prospectSpots, veteranLimit: veteranLimit(rules), deadline: cal.keeperDeadline, open,
      // Keeper customization: the rule in words and the knobs the desk needs.
      min: full.min, costModel: full.cost.model, caps: full.caps, years: full.years, late: full.late, hidden, rounds,
      // The pick cost rules the desk seats keepers with (keeperCost.keeperSeatRounds).
      seatCost: full.cost,
      rule: keeperRuleSentences(league.settings, Number(league.teamCount) || 12).join(" "), priceBasis: full.priceBasis, showPrice: full.priceBasis === "last_price" || Array.from(costs.values()).some((c) => c.price != null), canSetCost: !!opts.isCommissioner && full.cost.model === "draft_round",
      // The Team Rosters cost column's head ("Salary", "Keeper Cost"), null when the league shows no cost.
      costHead: costKind ? PLAYER_COST_HEAD[costKind] : null,
      // Keeper and Dynasty Values, Phase 2: what the desk prices a set with (keeperOutlook.keeperDeskRules), null where the league keeps nobody.
      desk: (setup?.rules ?? null) as KeeperDeskRules | null,
    },
    teams, seasons, boards,
  };
}

/**
 * The board as one viewer reads it (GET /dynasty and the iPhone app's Dynasty read): every roster shows, while another
 * team's seats wait for their lock in a league that hides lineups (Hide Rosters Until the Deadline, Nov 6 2026), and
 * other teams' keeper flags and kept figures stay hidden where the league hides them until the deadline (dynastyBoard).
 */
export async function dynastyBoardFor(db: HostedDb, league: any, viewer: { franchiseId: string | null; isCommissioner: boolean; lineupViewer: LineupViewer }, nowMs = clockNow()) {
  const board = await dynastyBoard(db, league, viewer.franchiseId, nowMs, { isCommissioner: viewer.isCommissioner });
  const seatOf = await seatMask(db, league, viewer.lineupViewer, board.teams.flatMap((t) => t.players.map((p) => ({ franchiseId: t.id, playerId: p.playerId }))));
  return { ...board, teams: board.teams.map((t) => ({ ...t, players: t.players.map((p) => ({ ...p, slot: seatOf(t.id, p.playerId, p.slot) })) })) };
}
