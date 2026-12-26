/**
 * Matchup preview and recap, record book, awards, dues payouts (dynasty
 * build plan 5.5). Reads the schedule, the results the week scorer stored,
 * the ledger and the standings; writes nothing.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { clockNow } from "../lib/clock";


import { matchupScope } from "./seasonEngine";
import { isReserveSlot } from "../../shared/hosted/rosterSlots";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { h2hStandings, matchupCapLeftOut, previewWeek, scoringSeats } from "./seasonEngine";
import { cachedSeasonStandings } from "./seasonReadCache";
import { scoresByDay, countedSeatsByDay, countedFromSeats, daysBetween } from "./dayLineups";
import { capLeftOutNote, outsOf, seatedLine } from "../../shared/hosted/rules";
import { capUsage } from "../../shared/hosted/rulesBook";
import { customSlotsFor } from "./fun/dynastyShell";
import { twoWayRule, expandForScoring, canonicalPlayerId } from "./twoWay";
import { playerTotals } from "./scoring/ledger";
import { playerNamesFor } from "./transactions";
import { rankedFranchiseIds } from "./draftOrder";
import { standingsSnapshot, seasonHistory, archivedSeasonDetail, seasonAwardsAsDecided } from "./rollover";
import { playoffsWithPodium } from "@shared/hosted/commishOverrides";
import { importedFinals, importedStandings } from "./seasonHistoryRead";
import { pastPairRecord } from "./historyParts";
import { duesSummary } from "./duesImport";
import { derivedStat, pointsScore, isLowerBetter, beatsCategoryValue, scoringContext, DEFAULT_ROTO_CATS, DEFAULT_POINTS_WEIGHTS, type StatLine } from "@shared/hosted/scoringFormats";
import { resolvePayouts, payoutLines, payoutLabel, placesPay, placeOrder } from "@shared/hosted/payouts";
import { matchupColumns, type WeekResult } from "./seasonEngine";
import { NO_LINEUP_VIEWER, type LineupViewer } from "@shared/hosted/lineupVisibility";
import { hidesTeamLineup, seatMask } from "./lineupVisibility";
import { players } from "../../shared/models/players";
import { getRawAvailability } from "./availability";
import { gamesBetween, isFinalStatus, isVoidStatus, type ScheduleGame } from "./fun/daySchedule";
import { teamIdFor } from "./fun/mlbTeams";
import { etDate } from "../../shared/hosted/etTime";
import { cachedLeagueRead } from "./leagueReadCache";
import { isSample } from "./leagueViewer";
import { leagueScoringRead } from "../../shared/hosted/scoringExtras";
import { matchupOptimal } from "./optimalLineup";
import { franchiseLogo } from "../../shared/hosted/franchiseLogo";
import { withBoxPoints, tallyScoredSlots, weekSlot, lessLeftOut, type LeftOutTally } from "../../shared/hosted/pointsMatchup";
import { winnerOf, weekLeader, type LeaderGame, matchupScores, matchupMarks, markKinds, markUnits, markValues, statSpread, titleCounts, finalSeason, finalOrder, pairRecords, FULL_SAMPLE_STATS, fullSample, bookSeasons, seasonRecords, recordCover, type MarkKind, type MatchupScore, type PairFinal, type RecordLine, type StatSpread, type LineSpread, type BestWeekLine, type RecordBookResponse, type SeasonTotals } from "../../shared/hosted/recordBook";
import { recordLine } from "../../shared/hosted/pastStandings";
import { cleanAliases } from "../../shared/hosted/historyEdits";
import { historyFinals, type HistoryFinal } from "../../shared/hosted/archivedSeason";
import { mostPointsWords, archivedSeasonAwards, type SeasonAwardsResponse, type TeamOfTheWeek } from "../../shared/hosted/seasonAwards";
import { seasonScope } from "../../shared/hosted/seasonView";
import type { HistoryKind } from "../../shared/hosted/historyShapes";
import { teamManagersOf, teamNameMap } from "./rows";

const r1 = (n: number) => Math.round(n * 10) / 10;

async function loadMatchup(db: HostedDb, leagueId: string, matchupId: string) {
  const [m] = await db.select(await matchupColumns(db)).from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, leagueId), eq(hostedMatchups.id, matchupId)));
  if (!m) throw err("not_found", "matchup not found");
  return m;
}

/** Before the week: records, the season series, the all-time series, and which categories each side has owned this
 *  season. `seriesFromB` turns the sentence's series round for the app, which can seat side b first; the website never does. */
export async function matchupPreview(db: HostedDb, league: any, matchupId: string, seriesFromB = false) {
  const m = await loadMatchup(db, league.id, matchupId);
  const names = await teamNameMap(db, league.id);
  const format = league.settings?.scoring?.format ?? "h2h_categories";
  const standings = await h2hStandings(db, league.id);
  const rec = (id: string | null) => { const r = standings.find((s) => s.franchiseId === id); return r ? { w: r.w, l: r.l, t: r.t, pct: r.pct, pointsFor: r.pointsFor, rank: standings.indexOf(r) + 1 } : null; };
  const priors = m.franchiseB ? await db.select(await matchupColumns(db)).from(hostedMatchups).where(and(await matchupScope(db, league), eq(hostedMatchups.status, "final"))) : [];
  // The season series is A's head-to-head record against B (recordBook pairRecords): a game no side won counts for neither.
  const pairFinals = priors.map((p: Omit<PairFinal, "season"> & { seasonYear?: number | null }): PairFinal => ({ ...p, season: finalSeason(p, league.seasonYear) }));
  const vs = m.franchiseB ? pairRecords(pairFinals, m.franchiseA, null, () => "").find((r) => r.opp === m.franchiseB) : undefined;
  const series = { aWins: vs?.all.w ?? 0, bWins: vs?.all.l ?? 0, ties: vs?.all.t ?? 0 };
  // The all-time series: every completed season's meetings, read from the Teams core the
  // Franchise Card's Head to Head reads (aliases and import-first included), plus this season's. The core holds
  // completed seasons only, so no game counts twice. The franchises carry their managers' user ids, as the hub's reads
  // do, so both read one cached core.
  const current = m.franchiseB ? await teamManagersOf(db, league.id) : [];
  const past = m.franchiseB ? await pastPairRecord(db, { league, franchises: current, viewerFranchiseId: null }, m.franchiseA, m.franchiseB) : null;
  const allTime = { aWins: (past?.w ?? 0) + series.aWins, bWins: (past?.l ?? 0) + series.bWins, ties: (past?.t ?? 0) + series.ties };
  const edges: { cat: string; a: number | null; b: number | null; favored: "a" | "b" | "even" }[] = [];
  if (format === "h2h_categories" && m.franchiseB) {
    const categories: string[] = league.settings?.scoring?.categories ?? DEFAULT_ROTO_CATS;
    const s: any = await cachedSeasonStandings(db, league).catch(() => null);
    const lines = new Map<string, StatLine>();
    if (s?.standings?.categories) {
      // The roto engine ranks per category; rebuild each side's derived value from its lines.
      for (const [cat, rows] of Object.entries(s.standings.categories as Record<string, any[]>)) for (const row of rows) { const l = lines.get(row.franchiseId) ?? {}; l[`__${cat}`] = row.value; lines.set(row.franchiseId, l); }
      for (const cat of categories) {
        const a = lines.get(m.franchiseA)?.[`__${cat}`] ?? null; const b = lines.get(m.franchiseB)?.[`__${cat}`] ?? null;
        let favored: "a" | "b" | "even" = "even";
        if (a != null && b != null && Math.abs(a - b) > 1e-9) favored = (isLowerBetter(cat, scoringContext(league.settings)) ? a < b : a > b) ? "a" : "b";
        edges.push({ cat, a, b, favored });
      }
    }
  }
  const aFav = edges.filter((e) => e.favored === "a").length, bFav = edges.filter((e) => e.favored === "b").length;
  const lead = format === "h2h_categories" && edges.length ? (aFav > bFav ? "a" : bFav > aFav ? "b" : "even") : (() => { const ra = rec(m.franchiseA), rb = rec(m.franchiseB); if (!ra || !rb) return "even"; return ra.pct > rb.pct ? "a" : rb.pct > ra.pct ? "b" : ra.pointsFor > rb.pointsFor ? "a" : rb.pointsFor > ra.pointsFor ? "b" : "even"; })();
  const an = names.get(m.franchiseA) ?? "Team A", bn = m.franchiseB ? names.get(m.franchiseB) ?? "Team B" : null;
  const seriesWords = (r: typeof series) => (seriesFromB ? recordLine(r.bWins, r.aWins, r.ties) : recordLine(r.aWins, r.bWins, r.ties));
  const line = !m.franchiseB ? `${an} has the bye.` : lead === "even" ? `${an} and ${bn} come in even.` : `${lead === "a" ? an : bn} comes in ahead${format === "h2h_categories" && edges.length ? ` in ${lead === "a" ? aFav : bFav} of ${edges.length} categories this season` : " in the standings"}.${series.aWins + series.bWins + series.ties > 0 ? ` Season series ${seriesWords(series)}.` : ""}${past && past.w + past.l + past.t > 0 ? ` All-time series ${seriesWords(allTime)}.` : ""}`;
  return { matchup: m, a: { id: m.franchiseA, name: an, record: rec(m.franchiseA) }, b: m.franchiseB ? { id: m.franchiseB, name: bn, record: rec(m.franchiseB) } : null, series, allTime, edges, lead, line };
}

/** After the week: the result, the swing categories, and each side's top performers. */
export async function matchupRecap(db: HostedDb, league: any, matchupId: string, nowMs = clockNow(), viewer: LineupViewer = NO_LINEUP_VIEWER) {
  const m = await loadMatchup(db, league.id, matchupId);
  const names = await teamNameMap(db, league.id);
  const [live] = (await previewWeek(db, league.id, m.week, { matchupId: m.id })).filter((r: any) => r.matchup.id === m.id);
  const result = m.status === "final" ? m.result as WeekResult | null : live?.result ?? null;
  const sides = [m.franchiseA, m.franchiseB].filter(Boolean) as string[];
  const rosters = await db.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), inArray(hostedRosters.franchiseId, sides)));
  // Hide Rosters Until the Deadline: another team's seats wait for their lock. Today's seat is the only one
  // a past day cannot vouch for, so a row keeps the seats he scored from on closed days and loses today's until it locks.
  const seatOf = await seatMask(db, league, viewer, rosters, { nowMs });
  const shownSeats = (fid: string, day: string | null, slotOf: Record<string, string>): Record<string, string> => {
    if (day != null && day < etDate(nowMs)) return slotOf;
    return Object.fromEntries(Object.entries(slotOf).filter(([pid, slot]) => seatOf(fid, pid, slot) === slot));
  };
  const weights = league.settings?.scoring?.weights ?? DEFAULT_POINTS_WEIGHTS;
  // What each player actually contributed: the same players and days the scoring engine counted, so the
  // box score adds up to the matchup. A day-by-day league counts each day's seated starters on that day only; a
  // weekly league counts the week's scoring players over the window. A bench day contributes nothing.
  const tw = twoWayRule(league.settings);
  // Excluded games and dates: the box score leaves them out, as the score does.
  const ex = leagueScoringRead(league);
  const today = etDate(nowMs);
  const counted = new Map<string, Map<string, StatLine>>(sides.map((fid) => [fid, new Map<string, StatLine>()]));
  const add = (fid: string, pid: string, line: StatLine) => { const side = counted.get(fid)!; const cur = side.get(pid) ?? {}; for (const [k, v] of Object.entries(line)) cur[k] = (cur[k] ?? 0) + Number(v ?? 0); side.set(pid, cur); };
  // The slot each player scored from: each counted day's seat, so the matchup
  // screen pairs a player benched since under the slot he started in, not his roster slot now.
  const seatDays = new Map<string, Record<string, string>[]>(sides.map((fid) => [fid, []]));
  // A starter with no line yet is a row only where the viewer may see his seat: another team's unlocked starters stay
  // out of the counted rows, the stars and the box order until they lock, as their seats do (Hide Rosters).
  const blankShows = (fid: string, day: string | null, shown: Record<string, string>, pid: string) =>
    (day != null && day < today) || !hidesTeamLineup(league, viewer, fid) || canonicalPlayerId(pid, tw) in shown;
  if (scoresByDay(league)) {
    // The counted seats: best ball's pick in a best ball league, as the score counts it.
    const days = daysBetween(m.startsOn, m.endsOn).filter((d) => d <= today);
    const seatsBy = new Map<string, Map<string, { starters: string[]; slotOf: Record<string, string> }>>();
    const custom = customSlotsFor(league);
    for (const fid of sides) seatsBy.set(fid, await countedSeatsByDay(db, league, fid, days, today, ex));
    for (const day of days) {
      for (const fid of sides) {
        const seats = seatsBy.get(fid)!.get(day)!;
        // R8: a line counted from a pitcher seat is its pitching only, as the score counts it.
        const { ids: starters, pitcherSeat } = countedFromSeats(seats, tw, custom);
        if (!starters.length) continue;
        const shown = shownSeats(fid, day, seats.slotOf);
        seatDays.get(fid)!.push(shown);
        const lines = await playerTotals(db, starters, day, day, ex);
        for (const pid of starters) { const l = lines.get(pid) && seatedLine(lines.get(pid)!, pitcherSeat.has(pid)); if (l && Object.keys(l).length) add(fid, pid, l); else if (!counted.get(fid)!.has(pid) && blankShows(fid, day, shown, pid)) counted.get(fid)!.set(pid, {}); }
      }
    }
  } else {
    for (const fid of sides) {
      const seats = await scoringSeats(db, league.id, fid, m.week, league.seasonYear);
      const shown = shownSeats(fid, null, seats.slotOf);
      seatDays.get(fid)!.push(shown);
      const ids = expandForScoring(seats.ids, tw);
      const lines = ids.length ? await playerTotals(db, ids, m.startsOn, m.endsOn, ex) : new Map<string, StatLine>();
      for (const pid of ids) { const l = lines.get(pid) ?? {}; if (Object.keys(l).length || blankShows(fid, null, shown, pid)) add(fid, pid, l); }
    }
  }
  // The caps: what the score left out (a start past the starts cap, a game past a games cap)
  // comes off each player's line, so the rows and subtotals add up to the score, and the row says it did not count.
  const capped = await matchupCapLeftOut(db, league, m, sides);
  const leftTally = new Map<string, Map<string, LeftOutTally>>();
  if (capped) for (const fid of sides) { const r = lessLeftOut(counted.get(fid)!, capped.leftOut.get(fid) ?? []); counted.set(fid, r.side); leftTally.set(fid, r.tally); }
  const totals = new Map<string, StatLine>();
  for (const side of counted.values()) for (const [pid, l] of side) totals.set(pid, l);
  // The rest of each active roster rides along with an empty line: the box shows contributors first and
  // can expand to the players who have not contributed.
  const activeIds = new Set<string>(rosters.filter((r: any) => !isReserveSlot(r.slot)).map((r: any) => String(r.playerId)));
  const ids: string[] = Array.from(new Set<string>([...totals.keys(), ...activeIds]));
  const pnames = await playerNamesFor(db, ids);
  // Box score: the contributors with the lines they contributed, hitters and pitchers apart. Pitchers by roster slot
  // first (the seat they scored from), then by position for a player no longer on the roster.
  const pmeta = ids.length ? await db.select({ id: players.id, team: players.team, positions: players.positions }).from(players).where(inArray(players.id, ids)).catch(() => []) : [];
  const metaOf = new Map<string, any>(pmeta.map((r: any) => [r.id, r]));
  const slotOf = new Map<string, string | null>(rosters.map((r: any) => [r.playerId, seatOf(r.franchiseId, r.playerId, r.slot)]));
  const isPitcherSlot = (s: string | undefined) => s === "SP" || s === "RP" || s === "P";
  const isHitterSlot = (s: string | undefined) => !!s && ["C", "1B", "2B", "3B", "SS", "CI", "MI", "IF", "LF", "CF", "RF", "OF", "UTIL", "DH"].includes(s);
  const pitcherByPos = (pos: any) => { const list: string[] = Array.isArray(pos) ? pos : []; return list.length > 0 && list.every((x) => ["SP", "RP", "P"].includes(String(x).toUpperCase())); };
  const pointsLeague = (league.settings?.scoring?.format ?? "h2h_categories") === "h2h_points";
  const box = (fid: string) => {
    const side = new Map(counted.get(fid) ?? new Map<string, StatLine>());
    const rest = rosters.filter((r: any) => r.franchiseId === fid && !isReserveSlot(r.slot) && !side.has(r.playerId));
    // Another team's hidden lineup: the players with no line follow by name, never in an order its seats could set.
    if (hidesTeamLineup(league, viewer, fid)) rest.sort((x: any, y: any) => String(pnames[x.playerId] ?? x.playerId).localeCompare(String(pnames[y.playerId] ?? y.playerId)));
    for (const r of rest) side.set(r.playerId, {});
    const left = leftTally.get(fid);
    const rows = Array.from(side.entries()).map(([pid, line]) => {
      const meta = metaOf.get(pid);
      // A player whose only start the cap left out still played: his row stays up with the note and no points.
      const capNote = capped && left?.has(pid) ? capLeftOutNote(left.get(pid)!, capped.rules) : null;
      return { playerId: pid, name: pnames[pid] ?? pid, team: meta?.team ?? null, positions: Array.isArray(meta?.positions) ? meta.positions : [], slot: slotOf.get(pid) ?? null, line, contributed: Object.values(line).some((v) => Number(v ?? 0) !== 0) || capNote != null, capNote };
    });
    const pitchers = rows.filter((x) => isPitcherSlot(x.slot ?? undefined) || (!isHitterSlot(x.slot ?? undefined) && pitcherByPos(metaOf.get(x.playerId)?.positions)));
    const seen = new Set(pitchers.map((x: any) => x.playerId));
    const hitters = rows.filter((x) => !seen.has(x.playerId));
    const sum = (list: any[]) => { const t: StatLine = {}; for (const x of list) for (const [k, v] of Object.entries(x.line as StatLine)) t[k] = (t[k] ?? 0) + Number(v ?? 0); return t; };
    const byPlayed = (x: any, y: any) => Object.keys(y.line).length - Object.keys(x.line).length;
    // The slot a row pairs under on the matchup screen's week view: where he scored from; a contributor never reads BN.
    const scored = tallyScoredSlots(seatDays.get(fid) ?? []);
    const withSlot = (list: typeof rows, pitcher: boolean) => list.map((x) => ({ ...x, scoredSlot: x.contributed ? weekSlot(scored[x.playerId], x.slot, x.positions, pitcher) : scored[x.playerId] ?? null }));
    // The side's use of the starts and innings caps this matchup: "Counted: 8 of 10 starts".
    const all = sum(rows);
    const usage = capped && (capped.rules.startsMax > 0 || capped.rules.ipMax > 0) ? capUsage(capped.rules, Number(all.GS ?? 0), outsOf(all)).line : "";
    const out = { hitters: withSlot(hitters, false).sort(byPlayed), pitchers: withSlot(pitchers, true).sort(byPlayed), hitTotal: sum(hitters), pitTotal: sum(pitchers), capLine: usage ? `Counted: ${usage}` : null };
    // Points leagues: every row's points and each side's hitter and pitcher points,
    // so the matchup screen shows numbers the server computed.
    return pointsLeague ? { ...out, ...withBoxPoints(out, weights, scoringContext(league.settings)) } : out;
  };
  const cats: string[] = league.settings?.scoring?.categories ?? DEFAULT_ROTO_CATS;
  const top = (fid: string) => rosters.filter((r: any) => r.franchiseId === fid && totals.has(r.playerId)).map((r: any) => { const t = totals.get(r.playerId)!; return { playerId: r.playerId, name: pnames[r.playerId] ?? r.playerId, points: r1(pointsScore(t, weights, scoringContext(league.settings))), line: t }; }).sort((x: any, y: any) => y.points - x.points).slice(0, 3);
  const an = names.get(m.franchiseA) ?? "Team A", bn = m.franchiseB ? names.get(m.franchiseB) ?? "Team B" : null;
  const w = winnerOf(result);
  let line = !m.franchiseB ? `${an} had the bye.` : !result ? "Not scored yet." : w === "tie" || result.notCounted ? `${an} and ${bn} tied.` : result.kind === "h2h_points" ? `${w === "a" ? an : bn} beat ${w === "a" ? bn : an} ${r1(Math.max(result.a!, result.b!))} to ${r1(Math.min(result.a!, result.b!))}.` : `${w === "a" ? an : bn} took ${Math.max(result.wins!, result.losses!)} of ${result.perCategory?.length ?? result.wins! + result.losses! + result.ties!} categories over ${w === "a" ? bn : an}.`;
  const swings = result?.kind === "h2h_categories" ? (result.perCategory ?? []).filter((c: any) => c.winner !== "tie").map((c: any) => ({ cat: c.cat, a: c.a, b: c.b, winner: c.winner })) : [];
  const stars = { a: top(m.franchiseA), b: m.franchiseB ? top(m.franchiseB) : [] };
  if (stars.a[0]) line += ` ${stars.a[0].name} led ${an}${stars.b[0] ? `; ${stars.b[0].name} led ${bn}` : ""}.`;
  const intel = m.status !== "final" && m.franchiseB && result && result.kind !== "bye" ? await matchupIntel(db, m, result, rosters, nowMs).catch(() => null) : null;
  const logoOf = (fid: string) => franchiseLogo(league.settings, fid);
  // Optimal lineup and bench points: points leagues with daily lineups; read only.
  const optimal = await matchupOptimal(db, league, m, nowMs).catch(() => null);
  return { matchup: m, result, live: m.status !== "final", optimal, a: { id: m.franchiseA, name: an, logo: logoOf(m.franchiseA), stars: stars.a, box: box(m.franchiseA) }, b: m.franchiseB ? { id: m.franchiseB, name: bn, logo: logoOf(m.franchiseB), stars: stars.b, box: box(m.franchiseB) } : null, swings, line, intel, cats, scoring: { customCats: Array.isArray(league.settings?.scoring?.customCats) ? league.settings.scoring.customCats : [], lowerIsBetter: Array.isArray(league.settings?.scoring?.lowerIsBetter) ? league.settings.scoring.lowerIsBetter : undefined } };
}

/** A matchup line's spread: the mark's value `at`, and its average and median in the mark's units. */
function lineSpread(kind: MarkKind, sp: StatSpread | null | undefined, at: number): { spread?: LineSpread } {
  return sp ? { spread: { ...sp, at, meanText: markUnits(kind, sp.mean), medianText: markUnits(kind, sp.median), minText: markUnits(kind, sp.min), maxText: markUnits(kind, sp.max) } } : {};
}

/** The categories the league scores now, in its order; any other after, in the order it came (a stable sort). */
function byCategoryOrder(order: readonly string[]): (x: { cat: string }, y: { cat: string }) => number {
  const at = (c: string) => { const i = order.indexOf(c); return i < 0 ? 999 : i; };
  return (x, y) => at(x.cat) - at(y.cat);
}

/** The record book's lines and best weeks from finals that already carry `season` and are sorted (season, then week):
 *  each result kind's marks, the longest win streak (inside a season), and the best single-week mark in every scored
 *  category. `weeks` is the last week among the finals, 0 for none. Pure; recordBook loads the finals. */
export function bookFrom(finals: any[], nm: (id: string | null) => string, f: { format: string; categoryOrder: readonly string[]; lower: (cat: string) => boolean }): { weeks: number; lines: RecordLine[]; bestWeek: BestWeekLine[] } {
  const { format, categoryOrder: order, lower } = f;
  const lines: RecordLine[] = [];
  const { scores, streak } = matchupScores(finals);
  // Best single-week mark in every scored category, from the per-category totals each final matchup keeps.
  const bestByCat = new Map<string, BestWeekLine>();
  // Every counted team-week in each category, for the record's spread.
  const valuesByCat = new Map<string, number[]>();
  // Several opponents a period: a team's weekly total is the same in each of its games, so it counts once.
  const counted = new Set<string>();
  for (const m of finals) {
    const r = m.result; if (!r || r.kind !== "h2h_categories" || !Array.isArray(r.perCategory) || !m.franchiseB) continue;
    const season: number | null = m.season;
    for (const p of r.perCategory) {
      const cat = String(p.cat ?? ""); if (!cat) continue;
      for (const [fid, raw, side] of [[m.franchiseA, p.a, "a"], [m.franchiseB, p.b, "b"]] as [string, any, "a" | "b"][]) {
        const v = Number(raw); if (!Number.isFinite(v)) continue;
        if (!fullSample(cat, side === "a" ? m.statsA : m.statsB)) continue;
        const key = `${season}|${m.week}|${fid}|${cat}`;
        if (counted.has(key)) continue;
        counted.add(key);
        const seen = valuesByCat.get(cat);
        if (seen) seen.push(v); else valuesByCat.set(cat, [v]);
        const cur = bestByCat.get(cat);
        if (beatsCategoryValue(v, cur?.value, lower(cat))) bestByCat.set(cat, { cat, value: v, franchiseId: fid, name: nm(fid), week: Number(m.week), season });
      }
    }
  }
  const bestWeek = [...bestByCat.values()].map((b) => { const spread = statSpread(valuesByCat.get(b.cat) ?? []); return spread ? { ...b, spread } : b; }).sort(byCategoryOrder(order));
  // Points marks and categories marks stay apart.
  for (const { kind, labels: L } of markKinds(scores, format)) {
    const marks = matchupMarks(scores, kind)!;
    const at = (s: MatchupScore) => ({ franchiseId: s.fid, name: nm(s.fid), week: s.week, season: s.season });
    // Each mark's spread among every value of its kind (markValues), its average and median in the mark's units.
    const spreadOf = (mark: "best" | "worst" | "rout" | "closest", v: number) => lineSpread(kind, statSpread(markValues(scores, kind, mark)), v);
    lines.push({ key: "best", label: L.best, ...at(marks.best), value: markUnits(kind, marks.best.score), detail: `vs ${nm(marks.best.opp)}`, ...spreadOf("best", marks.best.score) });
    lines.push({ key: "worst", label: L.worst, ...at(marks.worst), value: markUnits(kind, marks.worst.score), detail: `vs ${nm(marks.worst.opp)}`, ...spreadOf("worst", marks.worst.score) });
    lines.push({ key: "rout", label: L.rout, ...at(marks.rout), value: `by ${markUnits(kind, marks.rout.margin)}`, detail: `over ${nm(marks.rout.opp)}`, ...spreadOf("rout", marks.rout.margin) });
    if (marks.closest) lines.push({ key: "closest", label: L.closest, ...at(marks.closest), value: `by ${markUnits(kind, marks.closest.margin)}`, detail: `over ${nm(marks.closest.opp)}`, ...spreadOf("closest", marks.closest.margin) });
  }
  if (streak && streak.length >= 2) lines.push({ key: "streak", label: "Longest Win Streak", franchiseId: streak.fid, name: nm(streak.fid), value: `${streak.length} weeks`, week: streak.endWeek, season: streak.season, detail: `weeks ${streak.startWeek} to ${streak.endWeek}` });
  return { weeks: finals.length ? Math.max(...finals.map((m: any) => m.week)) : 0, lines, bestWeek };
}

/** The past season `season` names, or null for the league's own season (or none). A season not played yet throws
 *  not_found. One rule for the record book and the awards (League History PR 7c). */
function pastSeasonOf(league: any, season: number | null | undefined): number | null {
  if (season == null) return null;
  const scope = seasonScope(season, league.seasonYear);
  if (scope === "future") throw err("not_found", "Season not found");
  return scope === "past" ? season : null;
}

/**
 * One past season's stored finals in week order, each carrying `season` (RecordFinal reads `season`; historyFinals rows
 * carry `seasonYear`), the name each team played under that season, and the season read (archivedSeasonDetail: the
 * import first, else the league's own finals when the archive row exists). Imported weeks keep `keepStats` of their
 * counting totals for fullSample; weeks built from the league's own finals keep none, so they pass as All Time passes
 * the engine's rows. Throws not_found when the season has no archive row and none of `kinds` stored, the history
 * parts' answer for a season with nothing stored. The record book and the awards read a past season through this.
 */
async function pastSeasonRead(db: HostedDb, league: any, season: number, kinds: readonly HistoryKind[], keepStats?: readonly string[], opts: { asPlayed?: boolean } = {}): Promise<{ d: any; finals: (HistoryFinal & { season: number })[]; nm: (id: string | null) => string; names: Map<string, string> }> {
  const d: any = await archivedSeasonDetail(db, league.id, season, { kinds, settings: opts.asPlayed ? undefined : league.settings });
  if (!d.archive && kinds.every((k) => d[k] == null)) throw err("not_found", "Season not found");
  const f = historyFinals(d.matchups, season, { keepStats: d.fromArchive.includes("matchups") ? [] : keepStats });
  const finals = f.rows.map((r) => ({ ...r, season: r.seasonYear })).sort((a, b) => a.week - b.week);
  const names = await teamNameMap(db, league.id);
  // The name a team played under that season, else its current name; "" for no team, as the record book's own.
  const nm = (id: string | null) => (id ? f.teams.get(id)?.name ?? names.get(id) ?? "Team" : "");
  return { d, finals, nm, names };
}

/** How the league's scoring ranks a category, and its categories in order, for the record book's best weeks. */
function bookScoring(league: any): { format: string; lower: (cat: string) => boolean; order: string[] } {
  const format = league.settings?.scoring?.format ?? "h2h_categories";
  const sctx = scoringContext(league.settings);
  const lower = (c: string) => isLowerBetter(sctx.custom.has(String(c)) ? String(c) : String(c).toUpperCase(), sctx);
  const order: string[] = Array.isArray(league.settings?.scoring?.categories) ? league.settings.scoring.categories.map(String) : [];
  return { format, lower, order };
}

/** Champions across the archived seasons and each team's titles, league-wide whatever season the book shows. `history`
 *  is seasonHistory's list; `names` names a current franchise (and, All Time, an imported team); `current` is the
 *  league's own teams. */
function bookTitles(league: any, history: readonly any[], current: { id: string; name: string }[], names: Map<string, string>, nm: (id: string | null) => string): Pick<RecordBookResponse, "champions" | "dynasty"> {
  // Seasons the Yahoo import is still reading (no archive row yet) have no champion to count.
  const seasons = history.filter((s: any) => !s.inProgress);
  const dynasty = titleCounts(seasons, current, (id) => names.get(id), cleanAliases(league.settings?.historyAliases));
  return { champions: seasons.map((s: any) => ({ season: s.season, franchiseId: s.awards?.champion ?? null, name: s.awards?.championName ?? nm(s.awards?.champion ?? null), toiletBowlLoser: s.awards?.toiletBowlLoserName ?? null, places: Array.isArray(s.awards?.places) ? s.awards.places : [] })), dynasty };
}

/** The record book's fields only All Time carries, empty in a season's book. */
const SEASON_BOOK_EXTRAS = { bestSeason: [], seasonLines: [], cover: null } satisfies Pick<RecordBookResponse, "bestSeason" | "seasonLines" | "cover">;

/** Season records from the final matchups, plus champions across seasons. `allTime` widens the matchups to every
 *  season this league has played, adds
 *  Season Records (the best full-season totals of the imported roto and points seasons, League History PR 8b) and the
 *  range it covers, and has no season-total line (it names this season's leader, not an all-time mark).
 *  `season` names a past season (League History PR 7c): its own stored matchups, the names its teams played under, its
 *  format's labels, and no season-total line; the league's own season, or none, reads this season; one not played yet
 *  throws not_found. `allTime` wins over `season`. Every answer says which book it is (`scope`, `season`).
 */
export async function recordBook(db: HostedDb, league: any, opts: { allTime?: boolean; season?: number | null } = {}): Promise<RecordBookResponse> {
  const past = opts.allTime ? null : pastSeasonOf(league, opts.season);
  if (past != null) return pastRecordBook(db, league, past);
  const names = await teamNameMap(db, league.id);
  const scope = opts.allTime ? eq(hostedMatchups.leagueId, league.id) : await matchupScope(db, league);
  const scored = await db.select(await matchupColumns(db)).from(hostedMatchups).where(and(scope, eq(hostedMatchups.status, "final"))).orderBy(asc(hostedMatchups.week));
  // All time reaches into the seasons the Yahoo import brought over: a past team that never became a
  // current franchise keeps its old name under a "yh:" id.
  const imported = opts.allTime ? await importedFinals(db, league, { keepStats: FULL_SAMPLE_STATS }) : { rows: [] as any[], names: new Map<string, string>() };
  // The league's own teams, before imported names join: a title archived by name only goes to one of these (titleCounts).
  const current = Array.from(names, ([id, name]) => ({ id, name }));
  for (const [id, name] of imported.names) names.set(id, name);
  const nm = (id: string | null) => (id ? names.get(id) ?? "Team" : "");
  // Every final carries its season; the league's own unstamped rows are this season's (matchupScope).
  const seasonOf = (m: { seasonYear?: number | null }): number | null => finalSeason(m, league.seasonYear);
  const finals: any[] = [...scored, ...imported.rows].map((m) => ({ ...m, season: seasonOf(m) })).sort(finalOrder);
  const { format, lower, order } = bookScoring(league);
  const points = format === "h2h_points";
  const { weeks, lines, bestWeek } = bookFrom(finals, nm, { format, categoryOrder: order, lower });
  const history = (await seasonHistory(db, league)).seasons;
  const { champions, dynasty } = bookTitles(league, history, current, names, nm);
  if (!opts.allTime) {
    const standings = await h2hStandings(db, league.id).catch(() => []);
    const most = [...standings].sort((x, y) => y.pointsFor - x.pointsFor)[0];
    if (most && most.pointsFor > 0) lines.push({ key: "seasonTotal", label: points ? "Most Points This Season" : "Most Category Wins This Season", franchiseId: most.franchiseId, name: nm(most.franchiseId), value: `${r1(most.pointsFor)}`, season: Number(league.seasonYear) || null });
    return { scope: "current", season: Number(league.seasonYear) || null, weeks, lines, bestWeek, ...SEASON_BOOK_EXTRAS, champions, dynasty };
  }
  // Season Records (League History PR 8b): the finished seasons' imported standings, each season by its own format and
  // categories. A linked team reads under its current name, an unlinked one under the name it had that season.
  const { finished, inProgress } = bookSeasons(history, Number(league.seasonYear));
  const stored = await importedStandings(db, league.id, finished);
  const totals: SeasonTotals[] = Array.from(stored, ([season, s]) => ({
    season, format: String(s?.format ?? ""), categories: Array.isArray(s?.categories) ? s.categories.map(String) : [],
    rows: (Array.isArray(s?.rows) ? s.rows : []).map((r) => ({ franchiseId: r.franchiseId ?? null, name: (r.franchiseId && names.get(r.franchiseId)) || r.name, pointsFor: r.pointsFor ?? null, stats: r.stats ?? {} })),
  }));
  const rec = seasonRecords(totals, lower);
  const bestSeason = rec.best.sort(byCategoryOrder(order));
  const mp = rec.mostPoints;
  const seasonLines: RecordLine[] = mp
    ? [{ key: "seasonBest", label: "Most Points in a Season", franchiseId: mp.franchiseId, name: mp.name, value: markUnits("h2h_points", mp.points), season: mp.season,
      ...lineSpread("h2h_points", mp.spread, mp.points) }]
    : [];
  // Titles come from titleCounts' answer, so the footnote and the Titles table count by one rule.
  const cover = recordCover({ marks: finals.map((m) => m.season), titles: dynasty.flatMap((t) => t.seasons), totals: rec.seasons, inProgress });
  return { scope: "all", season: null, weeks, lines, bestWeek, bestSeason, seasonLines, cover, champions, dynasty };
}

/** One past season's record book: its stored matchups' marks under the season's own format, and the league-wide
 *  champions and titles. No season-total line: "Most Points This Season" reads the league's current standings. */
async function pastRecordBook(db: HostedDb, league: any, season: number): Promise<RecordBookResponse> {
  const { d, finals, nm, names } = await pastSeasonRead(db, league, season, ["matchups"], FULL_SAMPLE_STATS);
  const { format, lower, order } = bookScoring(league);
  const stored: string[] = Array.isArray(d.matchups?.categories) ? d.matchups.categories.map(String) : [];
  const { weeks, lines, bestWeek } = bookFrom(finals, nm, { format: d.matchups?.format ?? format, categoryOrder: stored.length ? stored : order, lower });
  const current = Array.from(names, ([id, name]) => ({ id, name }));
  const history = (await seasonHistory(db, league)).seasons;
  const { champions, dynasty } = bookTitles(league, history, current, names, (id) => (id ? names.get(id) ?? "Team" : ""));
  return { scope: "past", season, weeks, lines, bestWeek, ...SEASON_BOOK_EXTRAS, champions, dynasty };
}

/** This season's awards plus a team of the week for every scored week. `state` says whether the awards stand yet
 *  (standingsSnapshot): every award is null until a game is final. `season` names a past season (League History PR 7c):
 *  its archived awards (archivedSeasonAwards), its archived standings and its stored weeks' tops, under the names its
 *  teams played under; the league's own season, or none, reads this season; one not played yet throws not_found. */
export async function seasonAwards(db: HostedDb, league: any, opts: { season?: number | null; /** The season as played, with no commissioner's decision on it: the Grand Prize League Prize. */ asPlayed?: boolean; /** A screen's read of this season's standings (standingsBasis). */ shared?: boolean } = {}): Promise<SeasonAwardsResponse> {
  const past = pastSeasonOf(league, opts.season);
  if (past != null) return pastSeasonAwards(db, league, past, !!opts.asPlayed);
  const snap = await standingsSnapshot(db, league, { shared: opts.shared });
  const names = snap.name;
  const finals = await db.select(await matchupColumns(db)).from(hostedMatchups).where(and(await matchupScope(db, league), eq(hostedMatchups.status, "final"))).orderBy(asc(hostedMatchups.week));
  const weekly = weeklyTops(finals, (id) => names.get(id) ?? "Team", bookScoring(league).lower);
  const mostPointsText = snap.awards.mostPoints ? mostPointsWords(bookScoring(league).format, snap.points.get(snap.awards.mostPoints)) : undefined;
  return { season: league.seasonYear, state: snap.state, awards: opts.asPlayed ? snap.awards : seasonAwardsAsDecided(snap.awards, league, Number(league.seasonYear)), standings: snap.standings, weekly, ...(mostPointsText ? { mostPointsText } : {}) };
}

/** One past season's awards, standings and team of the week, read through pastSeasonRead. */
async function pastSeasonAwards(db: HostedDb, league: any, season: number, asPlayed: boolean): Promise<SeasonAwardsResponse> {
  const { d, finals, nm } = await pastSeasonRead(db, league, season, ["standings", "matchups"], FULL_SAMPLE_STATS, { asPlayed });
  const { state, awards } = archivedSeasonAwards(d.archive, d.fromArchive.includes("standings") ? null : d.standings);
  const weekly = weeklyTops(finals, nm, bookScoring(league).lower);
  const rows: any[] = Array.isArray(d.archive?.standings) ? d.archive.standings : [];
  const standings = rows.map(({ rank, franchiseId, name, line }) => ({ rank, franchiseId, name, line }));
  const most = awards.mostPoints ? d.standings?.rows?.find((r: { franchiseId?: string | null }) => r.franchiseId === awards.mostPoints) : null;
  const mostPointsText = mostPointsWords(d.standings?.format, most?.pointsFor);
  return { season, state, awards, standings, weekly, ...(mostPointsText ? { mostPointsText } : {}) };
}

/** Each scored week's Team of the Week (weekLeader), in week order: the top score, or in a categories league the team
 *  that led the league in the most categories (`of` the categories scored). Pure; seasonAwards loads the finals. */
function weeklyTops(finals: readonly (LeaderGame & { week: number })[], nameOf: (fid: string) => string, lower: (cat: string) => boolean): TeamOfTheWeek[] {
  const byWeek = new Map<number, LeaderGame[]>();
  for (const m of finals) { const list = byWeek.get(m.week) ?? []; list.push(m); byWeek.set(m.week, list); }
  return Array.from(byWeek.entries()).sort((a, b) => a[0] - b[0]).flatMap(([week, games]) => {
    const top = weekLeader(games, lower);
    return top ? [{ week, franchiseId: top.fid, name: nameOf(top.fid), score: r1(top.n), of: top.of }] : [];
  });
}

/**
 * GET /awards as every reader shares it (History speed pass, Oct 13 2026): computed once per league until a week is
 * scored, an import lands or a league write bumps it. This season follows the stat ledger and the Eastern day; `season`
 * names another season (League History PR 7c), whose book holds for an hour. The website's route and the app's both read
 * this.
 */
export function cachedSeasonAwards(db: HostedDb, league: any, season: number | null = null): Promise<SeasonAwardsResponse> {
  if (season != null && seasonScope(season, league.seasonYear) !== "current")
    return cachedLeagueRead("awards", league.id, [`season:${season}`], { ttlMs: 60 * 60_000, sample: isSample(league) }, () => seasonAwards(db, league, { season }));
  return cachedLeagueRead("awards", league.id, [league.seasonYear, etDate(clockNow())], { ttlMs: 10 * 60_000, ledger: true, sample: isSample(league) }, () => seasonAwards(db, league, { shared: true }));
}

/** The dues pot split by the final order. Places pay the final finish in a league made from Oct 2026 on, else the
 *  standings; a Regular Season row pays the standings, the league's own order and tie-breakers.
 */
export async function duesPayouts(db: HostedDb, league: any, season?: number) {
  const s = season ?? Number(league.seasonYear);
  const summary = await duesSummary(db, league.id, s);
  const { ranked, source } = await rankedFranchiseIds(db, league.id, { league, shared: true });
  const names = await teamNameMap(db, league.id);
  const rules = resolvePayouts(league.settings);
  const pot = Math.round(summary.collected * 100) / 100;
  // Waived and refunded rows owe nothing, so they leave the expected pot (per-team dues, Sep 26 2026).
  const expected = summary.expected;
  return { season: s, pot, expected, paid: summary.paid, total: summary.total, source, rules, placesPay: placesPay(league.settings), lines: payoutLines(pot, rules, placeOrder(playoffsWithPodium(league.settings, s), ranked), ranked).map((l) => ({ ...l, label: payoutLabel(l), name: l.franchiseId ? names.get(l.franchiseId) ?? "Team" : null })) };
}

export { derivedStat };

/** Win chance from the lead and the share of the week still to play (hardening plan 5.2). A lead means
 *  less while days remain; once the week is over it is the result. */
export function winChance(lead: number, daysLeft: number, daysTotal: number): number {
  if (daysLeft <= 0) return lead > 0 ? 100 : lead < 0 ? 0 : 50;
  const r = Math.min(1, Math.max(0, daysLeft / Math.max(1, daysTotal)));
  return Math.round((0.5 + 0.5 * Math.tanh(lead / (1 + 6 * r))) * 100);
}

/** The categories still in reach: tied, or within 15 percent of each other. */
export function swingCategories(perCategory: any[]): { cat: string; a: number; b: number; winner: string }[] {
  return (perCategory ?? []).filter((c: any) => {
    const a = Number(c.a), b = Number(c.b);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    if (c.winner === "tie") return true;
    const hi = Math.max(Math.abs(a), Math.abs(b));
    return hi > 0 && Math.abs(a - b) / hi <= 0.15;
  }).map((c: any) => ({ cat: c.cat, a: Number(c.a), b: Number(c.b), winner: c.winner }));
}

const dayNum = (iso: string) => Math.floor(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86400000);

/** Live-week intelligence: win chance, days left, swing categories and the probable starts each side has left. */
async function matchupIntel(db: HostedDb, m: any, result: any, rosters: any[], nowMs: number) {
  const today = etDate(nowMs);
  const daysTotal = Math.max(1, dayNum(m.endsOn) - dayNum(m.startsOn) + 1);
  const daysLeft = Math.min(daysTotal, Math.max(0, dayNum(m.endsOn) - dayNum(today) + 1));
  let lead = 0;
  let swing: ReturnType<typeof swingCategories> = [];
  if (result.kind === "h2h_categories") {
    const pc: any[] = result.perCategory ?? [];
    lead = pc.filter((c) => c.winner === "a").length - pc.filter((c) => c.winner === "b").length;
    swing = swingCategories(pc);
  } else if (result.kind === "h2h_points") {
    const a = Number(result.a ?? 0), b = Number(result.b ?? 0);
    const played = Math.max(1, daysTotal - daysLeft);
    const perDay = Math.max(1, (Math.abs(a) + Math.abs(b)) / (2 * played));
    lead = (a - b) / perDay;
  }
  const winA = winChance(lead, daysLeft, daysTotal);
  let startsLeft: { a: number; b: number } | null = null;
  let gamesLeft: { a: number; b: number } | null = null;
  if (daysLeft > 0) {
    const active = rosters.filter((r: any) => !isReserveSlot(r.slot));
    const ids = Array.from(new Set<string>(active.map((r: any) => String(r.playerId))));
    const rows: { id: string; mlbamId: string | null; positions: any; team?: string | null }[] = ids.length ? await db.select({ id: players.id, mlbamId: players.mlbamId, positions: players.positions, team: players.team }).from(players).where(inArray(players.id, ids)) : [];
    const posList = (p: any): string[] => (Array.isArray(p) ? p : String(p ?? "").split(/[,/]/)).map((x: any) => String(x).trim());
    const isPitcher = (p: any) => posList(p).some((x) => /^(SP|RP|P)$/i.test(x));
    // Games left (the rail's My Matchup, Oct 14 2026): each active hitter's club games still to play this week.
    const games: ScheduleGame[] = await gamesBetween(db, today, m.endsOn).catch(() => []);
    const left = games.filter((g) => !isFinalStatus(g.status) && !isVoidStatus(g.status));
    const clubGames = (team: string | null | undefined) => { const tid = team ? teamIdFor(team) : null; return tid == null ? 0 : left.filter((g) => g.homeTeamId === tid || g.awayTeamId === tid).length; };
    const hitterGames = (fid: string) => active.filter((r: any) => r.franchiseId === fid).reduce((n: number, r: any) => {
      const p = rows.find((x) => x.id === r.playerId);
      return p && posList(p.positions).some((x) => x && !/^(SP|RP|P)$/i.test(x)) ? n + clubGames(p.team) : n;
    }, 0);
    gamesLeft = { a: hitterGames(m.franchiseA), b: hitterGames(m.franchiseB) };
    const avail = await getRawAvailability(today, m.endsOn).catch(() => null);
    if (avail) {
      const count = (fid: string) => {
        let n = 0;
        for (const r of active) {
          if (r.franchiseId !== fid) continue;
          const p = rows.find((x) => x.id === r.playerId);
          if (!p || !p.mlbamId || !isPitcher(p.positions)) continue;
          n += (avail.probablesByMlbam.get(Number(p.mlbamId)) ?? []).filter((d: string) => d >= today && d <= m.endsOn).length;
        }
        return n;
      };
      startsLeft = { a: count(m.franchiseA), b: count(m.franchiseB) };
    }
  }
  return { winA, winB: 100 - winA, daysLeft, daysTotal, swing, startsLeft, gamesLeft };
}

