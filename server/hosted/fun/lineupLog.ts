/**
 * The Team Log's rows: the I/O around shared/hosted/lineupLog.ts. The team-day route hands
 * over the counted lines its Total row adds up (seasonEngine.teamCountedLines over the same days) and the side each
 * player's line counts on, so every logged line lands on the side the Total puts it and the log's Total rows are the
 * Total. This reads the roster history for days on the team and each stay's way in and out, and shapes each row the way
 * a team-day roster row is shaped (stats, box, points), so the page prints both with the same cells.
 *
 * A season the league played on Yahoo comes in already read from the Yahoo Team Log
 * (./importedLog.ts): the same lines and counted days, with its own days on the team, the games each player played
 * and each stay's way in and out.
 *
 * Not in Your Lineup: every player the team held over the days, each with his ledger line over the
 * days he was on it and out of its starting lineup (a Yahoo season: the Yahoo Team Log's line over his other days).
 */
import { eq } from "drizzle-orm";
import { derivedStat, type ScoringContext, type StatLine } from "@shared/hosted/scoringFormats";
import { leagueScoringRead } from "@shared/hosted/scoringExtras";
import { countedSideTotals, dayRowScore, splitCounted, starterRuns } from "@shared/hosted/teamDayTotals";
import { benchByDay, benchGames, byBenchGames, byLineupDays, logDays, logStays, pctUsed, type LineupLog, type LineupLogRow, type LogDays, type LogStay } from "@shared/hosted/lineupLog";
import { isPitcherOnlyPos } from "@shared/hosted/rosterSlots";
import { hostedFranchises } from "@shared/models/hostedLeagues";
import type { HostedDb } from "../core/db";
import { franchiseStints, playerStints, stintHolder } from "../rosterHistory";
import { playerGamesByDay, playerTotalsForRuns } from "../scoring/ledger";
import { canonicalPlayerId, expandForScoring, twoWayRule } from "../twoWay";
import { catStats } from "@shared/hosted/ledgerLines";
import { withSingles } from "./roundTotals";
import type { ImportedTeamSeason } from "./importedLog";

export type { LineupLog, LineupLogRow };

export interface LineupLogInput {
  /** The scored days the Total counts. */
  days: string[];
  /** teamCountedLines over `days`. */
  team: { lines: Map<string, StatLine>; countedByDay: Map<string, string[]> };
  /** The side each counted player's line counts on (true: pitchers), as the Total splits it. */
  sideOf: Map<string, boolean>;
  nameOf: (playerId: string) => { name?: string | null; team?: string | null; positions?: string[] | null } | undefined;
  /** Names and positions for players `nameOf` and `sideOf` don't know (one the team held but never started). */
  loadPlayers?: (playerIds: string[]) => Promise<Map<string, { name?: string | null; team?: string | null; positions?: string[] | null }>>;
  /** The team's roster now (a player with no roster history is on the team while he is on it). */
  rosterIds: Set<string>;
  cats: { hitters: string[]; pitchers: string[] };
  ctx: ScoringContext | null;
  weights: Record<string, number>;
  format: string | null | undefined;
}

/** The Team Log for one team over the days its Total counts. */
export async function teamLineupLog(db: HostedDb, league: { id: string; settings?: any; mode?: string | null }, franchiseId: string, input: LineupLogInput): Promise<LineupLog> {
  const tw = twoWayRule(league.settings);
  const canonical = (id: string) => canonicalPlayerId(id, tw);
  const ex = leagueScoringRead(league);
  const sorted = Array.from(new Set(input.days)).sort();
  const first = sorted[0] ?? "", last = sorted[sorted.length - 1] ?? "";
  const counted = new Set(Array.from(input.team.countedByDay.values()).flat());
  // Everyone the team held over the days (Not in Your Lineup): its stints that overlap them and its roster now, each
  // two-way player with his partner record.
  const own = sorted.length ? (await franchiseStints(db, league.id, franchiseId)).filter((s) => s.from <= last && (s.to == null || s.to >= first)).map((s) => s.playerId) : [];
  const heldIds = expandForScoring(Array.from(new Set([...own, ...Array.from(input.rosterIds)].map(canonical))), tw).filter((id) => !counted.has(id));
  const everyone = [...Array.from(counted), ...heldIds];
  const stints = await playerStints(db, league.id, Array.from(new Set(everyone.map(canonical))));
  const holder = stintHolder(stints.filter((s) => s.franchiseId === franchiseId));
  // A player with no stint here (a ledger gap) is on the team every day only while he is on the roster now.
  const held = (id: string, day: string) => holder(id, day) ?? input.rosterIds.has(id);
  // The other team in a trade, by name.
  const teamNames = new Map<string, string>((await (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id))).map((f: any) => [String(f.id), String(f.name)]));
  // The games each player played each day, read as the Total reads the ledger (the league's excluded games left out);
  // a two-way partner record's games are its roster record's.
  const games = new Map<string, Set<string>>();
  if (sorted.length) {
    for (const [id, byDay] of Array.from(await playerGamesByDay(db, everyone, first, last, ex))) {
      for (const [day, ids] of Array.from(byDay)) {
        const key = `${canonical(id)}|${day}`;
        const set = games.get(key) ?? games.set(key, new Set()).get(key)!;
        for (const g of Array.from(ids)) set.add(g);
      }
    }
  }
  // Each player's ledger line over his days out of the lineup, read the way the Total reads the lineup's.
  const outOf = benchByDay(sorted, input.team.countedByDay, everyone, held, canonical);
  const bench = sorted.length ? await playerTotalsForRuns(db, starterRuns(sorted, (day) => outOf.get(day)), ex) : new Map<string, StatLine>();
  // A player the team held who never started takes his name and side from his record.
  const sideOf = new Map(input.sideOf);
  const unknown = heldIds.filter((id) => !sideOf.has(id) || !input.nameOf(id));
  const more = unknown.length && input.loadPlayers ? await input.loadPlayers(unknown) : new Map<string, { name?: string | null; team?: string | null; positions?: string[] | null }>();
  for (const id of heldIds) if (!sideOf.has(id)) sideOf.set(id, isPitcherOnlyPos(more.get(id)?.positions ?? []));
  return logRows({ ...input, sideOf }, {
    held,
    staysOf: (who) => logStays(franchiseId, stints.filter((s) => s.playerId === who), first, last, (fid) => teamNames.get(fid) ?? null),
    canonical,
    linked: () => true,
    nameOf: (id) => input.nameOf(id) ?? more.get(id),
    games: (who, day) => games.get(`${who}|${day}`)?.size ?? 0,
    also: heldIds,
    bench,
  });
}

/** The Team Log for a season the league played on Yahoo: its days, lines and players as importedTeamSeason read them. */
export function importedLineupLog(imported: ImportedTeamSeason, input: Omit<LineupLogInput, "days" | "team" | "sideOf" | "rosterIds" | "loadPlayers">): LineupLog {
  const log = logRows({ ...input, days: imported.days, team: imported.team, sideOf: imported.sideOf }, {
    held: imported.held,
    staysOf: (who) => imported.stays.get(who) ?? [],
    canonical: (id) => id,
    linked: (id) => imported.linked.has(id),
    nameOf: (id) => input.nameOf(id) ?? { name: imported.names.get(id) },
    games: imported.games ?? undefined,
    // Every player the team held has a side.
    also: Array.from(imported.sideOf.keys()),
    bench: imported.bench,
  });
  return { ...log, source: "yahoo" };
}

interface LogRowsWith {
  held: (playerId: string, day: string) => boolean;
  /** A player's (his canonical id) stays with the team over the log's days. */
  staysOf: (playerId: string) => LogStay[];
  canonical: (playerId: string) => string;
  linked: (playerId: string) => boolean;
  nameOf?: LineupLogInput["nameOf"];
  /** The games a player (his canonical id) played on a day (logDays). */
  games?: (playerId: string, day: string) => number;
  /** Players the team held who never started (logDays `also`). */
  also: string[];
  /** Each player's line over his days on the team out of its lineup; null when the season doesn't have them. */
  bench: Map<string, StatLine> | null;
}

function logRows(input: Omit<LineupLogInput, "rosterIds" | "loadPlayers">, w: LogRowsWith): LineupLog {
  const { team } = input;
  const nameOf = w.nameOf ?? input.nameOf;
  const days = logDays(input.days, team.countedByDay, w.held, w.canonical, w.games, w.also);
  const counted = new Set(Array.from(team.countedByDay.values()).flat());
  const sorted = Array.from(new Set(input.days)).sort();
  const rowOf = (id: string, d: LogDays, raw: StatLine | undefined): LineupLogRow | null => {
    const played = !!raw && Object.keys(raw).length > 0;
    // A two-way partner record rides along with the roster record every lineup day; it gets a row only for a line of its own.
    if (w.canonical(id) !== id && !played) return null;
    const pitcher = !!input.sideOf.get(id);
    const line = withSingles(raw ?? {});
    const n = nameOf(id);
    return {
      playerId: id, name: n?.name ?? id, team: n?.team ?? null, positions: n?.positions ?? [], pitcher, linked: w.linked(id),
      stays: w.staysOf(w.canonical(id)),
      inLineup: d.inLineup, onTeam: d.onTeam, pct: pctUsed(d), cal: d.cal,
      played,
      stats: catStats(pitcher ? input.cats.pitchers : input.cats.hitters, played ? line : null, undefined, input.ctx),
      box: { AB: line.AB ?? 0, H: line.H ?? 0, IP: derivedStat("IP", line) },
      // A dynasty row's points carry no round multiplier (kinds.dayRowMultiplier), as the Total's do.
      points: played ? dayRowScore(line, input.weights, input.ctx, { format: input.format, mlbOnly: false, multiplier: 1 }).points : null,
    };
  };
  const rows: LineupLogRow[] = [], out: LineupLogRow[] = [];
  for (const [id, d] of Array.from(days.entries())) {
    const row = counted.has(id) ? rowOf(id, d, team.lines.get(id)) : null;
    if (row) rows.push(row);
    // Not in Your Lineup: a player who played a game for the team out of its lineup.
    const off = w.bench && benchGames(d) > 0 ? rowOf(id, d, w.bench.get(id)) : null;
    if (off) out.push(off);
  }
  rows.sort(byLineupDays);
  out.sort(byBenchGames);
  return {
    from: sorted[0] ?? null, to: sorted[sorted.length - 1] ?? null, days: sorted.length,
    hitters: rows.filter((r) => !r.pitcher), pitchers: rows.filter((r) => r.pitcher),
    bench: w.bench ? benchSide(out, w.bench, input) : null,
  };
}

/** Not in Your Lineup's rows by side, and the Total rows their lines add up to (the Stats view's Total, from them). */
function benchSide(rows: LineupLogRow[], lines: Map<string, StatLine>, input: Omit<LineupLogInput, "rosterIds" | "loadPlayers">): NonNullable<LineupLog["bench"]> {
  const ids = new Set(rows.map((r) => r.playerId));
  const split = splitCounted(new Map(Array.from(lines).filter(([id]) => ids.has(id))), (id) => !!input.sideOf.get(id));
  const opts = { format: input.format, weights: input.weights, playing: 0 };
  return {
    hitters: rows.filter((r) => !r.pitcher), pitchers: rows.filter((r) => r.pitcher),
    totals: { hitters: countedSideTotals(split.hitters, input.cats.hitters, input.ctx, opts), pitchers: countedSideTotals(split.pitchers, input.cats.pitchers, input.ctx, opts) },
  };
}
