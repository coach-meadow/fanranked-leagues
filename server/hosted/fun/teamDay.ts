/**
 * My Team by day: which of a team's players play on a date, the league's category line for each from that
 * day's box scores, and hitter and pitcher totals. Works on any date the ledger holds (regular season now, the
 * postseason once the schedule lands); `counted` says whether the day scores for the league.
 *
 * The one read behind GET /api/hosted/leagues/:id/fun/team-day and the app's team view (moved out of the route with
 * no change, Nov 6 2026, so the app reads the same numbers). It takes the query as sent.
 */
import { assignSlots, hasSlots, inSeatOrder, slotRank, isPitcherOnlyPos, rowIsPitcher, isSeatKey, isReserveSlot, isNonScoringSlot, reserveRosterOf, reserveSpotsLeftActive, rowsHeldAgainstLimit, slotCount, isDefaultReserveRoster } from "@shared/hosted/rosterSlots";
import { rosterGroupsOf } from "@shared/hosted/rosterGroups";
import { normalizeRosterColumns, visibleColumns, columnValuesOf, valuesForPlayer, canEditColumn } from "@shared/hosted/rosterColumns";
import { clockNow } from "../../lib/clock";
import { weekLock, weekLockView, lineupLockRead, lockLines, playerUpcomingLockAt, dayWriteNote } from "../weeklyRoster";
import { nextLockAt } from "../../../shared/hosted/lineupLock";
import { teamRangeOf, teamRangeLines, cellsAnswer, cellWindowOf } from "./teamRange";
import { catStats } from "@shared/hosted/ledgerLines";
import { teamCellView } from "./teamViewCells";
import { parseTeamCellView, parseTeamCellOpt } from "@shared/hosted/teamViewCells";
import { TEAM_LOG_VIEW } from "@shared/hosted/lineupLog";
import { teamLineupLog, importedLineupLog, type LineupLog } from "./lineupLog";
import { importedTeamSeason, importedLogSeasons } from "./importedLog";
import { mlbLineups } from "../../../shared/models/projectionsV3";
import { withSingles } from "./roundTotals";
import { rosterLimit, movesOpen, leaguePhase } from "./freeAgency";
import { landingsAhead } from "./dynastyMoves";
import { protectedPlayerIds, teamLockOf, teamLockBanner } from "@shared/hosted/leagueGuards";
import { rosterStatusFor } from "../rosterStatus";
import { mustCut, autoStartRuns } from "@shared/hosted/rules";
import { resolveWaiverSettings, DROP_NOTE, dropNoteDays, isQueuedNote } from "@shared/hosted/waivers";
import { isDynasty, gameFor, toFunSlot, customSlotsFor, dynastyMovesOpen } from "./dynastyShell";
import { projectedLeadStats, PROJECTED_LEAD } from "./playersProjected";
import { hostedWaiverClaims } from "../../../shared/models/hostedTransactions";
import { hostedCapConfig as dynastyCapConfig, capRoomLine, capTotalsOf } from "@shared/hosted/contracts";
import { playerCostsFor } from "../keeperLedger";
import { rosteredOn } from "../rosterHistory";
import { and, asc, eq, inArray } from "drizzle-orm";
import { bestBallLeagueOn, bestBallLineupLine } from "@shared/hosted/bestBallLeague";
import { hostedRosters, players } from "@shared/schema";
import { etDate } from "../scoring/statSync";
import { dayRowMultiplier } from "./kinds";
import { derivedStat, isPitcherStat, scoringContext } from "@shared/hosted/scoringFormats";
import { gamesOn, gamesBetween, aliveTeams, isLiveStatus, isFinalStatus, refreshScores, scoreFor } from "./daySchedule";
import { teamIdFor, abbrevFor } from "./mlbTeams";
import { teamCountedLines } from "../seasonEngine";
import { startersOnly as tierStartersOnly } from "@shared/hosted/playoffDraftTiers";
import { resolveCalendar, inWindows, lastScoredOn } from "@shared/hosted/calendar";
import { eligiblePositionsFor, leagueRules } from "../eligibility";
import { claimsViewFor, pendingMovesVisible } from "../transactions";
import { settingsViewerOf } from "../leagueApi";
import { hidesTeamLineup } from "../lineupVisibility";
import { columnExists } from "../schemaProbe";
import { autoStartOn } from "./startActive";
import { capSheets } from "../contracts";
import { seatBudgetsFor } from "../capMoves";
import { milbSummaries } from "./milbLines";
import { overrideEndOptions, overrideLine, overrideOffers } from "@shared/hosted/slotOverrides";
import { overrideOpeningDay } from "../slotOverrides";
import { type ActiveInjuryTag } from "@shared/hosted/injuryTags";
import { valuesSinceAcquisition } from "./valueSnapshots";
import { valuesFor, seasonValuesFor, type SeasonValueWhich } from "../playerValues";
import { bestBallOn, daysBetween, plannedSeat, scoresByDay, seatsOn } from "../dayLineups";
import { floorRead } from "@shared/hosted/scoringExtras";
import { splitCounted, dayGameCounts, dayRowScore, countingRows, playingCount, countedSideTotals, rowSideTotals, rowsLine, teamTotals, bestRatioCats, scoresPoints, type DayGameCounts } from "@shared/hosted/teamDayTotals";
import { readsProjectedValues, seasonValuesChoice } from "@shared/hosted/teamDayRange";
import { windowFor } from "./standingsRows";
import type { Membership } from "../membership";

type Db = typeof import("../../db").db;

/** The badge a row carries for a custom injury tag. */
export const tagBadge = (t: ActiveInjuryTag | null | undefined) => (t ? { key: t.key, label: t.label, abbr: t.abbr, until: t.until, note: t.note } : null);

export interface TeamDayQuery { date?: unknown; franchiseId?: unknown; view?: unknown; span?: unknown; proj?: unknown; opt?: unknown; values?: unknown }

export const nameMap = async (db: Db, ids: string[]) => {
  if (ids.length === 0) return new Map<string, any>();
  // Hardening plan 4.6: age and the prospect ETA ride along where the database has the columns.
  const cols: Record<string, any> = { id: players.id, name: players.name, team: players.team, positions: players.positions, mlbamId: players.mlbamId };
  if (await columnExists(db as any, "players", "age")) cols.age = players.age;
  if (await columnExists(db as any, "players", "prospect_eta")) cols.prospectEta = players.prospectEta;
  const rows = await db.select(cols).from(players).where(inArray(players.id, ids));
  return new Map(rows.map((r: any) => [r.id, r]));
};

/** IL / prospect flags for IR and MiLB eligibility. */
/**
 * IR / MiLB eligibility flags for the slot engine. With a league and its
 * roster rows the league's IL and minors rules decide (plan 2.1); the bare
 * form falls back to the feed's injury text and prospect flag.
 */
export type SlotFlags = { onIl: boolean; onIl60?: boolean; prospect: boolean; inMinors?: boolean; notActive?: boolean; taxiOk?: boolean; minorsOk?: boolean; status?: any };
export async function playerFlags(db: Db, ids: string[], ctx?: { league: any; rows: { playerId: string; slot: string | null }[]; write?: boolean }): Promise<Map<string, SlotFlags>> {
  const out = new Map<string, SlotFlags>();
  if (ids.length === 0) return out;
  if (ctx) {
    try {
      const st = await rosterStatusFor(db as any, ctx.league, ctx.rows.filter((r) => ids.includes(r.playerId)), { write: ctx.write });
      // The orange P is for prospects; a player in the minors without rookie status gets the purple M instead.
      // NA and TAXI: the league's NA and taxi rules (rosterStatus.ts).
      for (const [id, s] of st) out.set(id, { onIl: s.ilOk, onIl60: s.il60Ok, prospect: s.minorsOk && !(s.inMinors && !s.prospect), inMinors: !!s.inMinors && !s.prospect, notActive: s.notActive, taxiOk: s.taxiOk, minorsOk: !!s.minorsOk, status: s });
      for (const id of ids) if (!out.has(id)) out.set(id, { onIl: false, prospect: false });
      return out;
    } catch (err) { console.warn("[hosted-fun] roster status fell back to feed flags:", err); }
  }
  const rows = await db.select({ id: players.id, injuryStatus: players.injuryStatus, isProspect: players.isProspect }).from(players).where(inArray(players.id, ids));
  for (const r of rows) out.set(r.id, { onIl: !!r.injuryStatus && /IL|injur|out/i.test(String(r.injuryStatus)), prospect: !!r.isProspect });
  return out;
}

/** The day's answer, or `{ error }` for a range the query cannot ask for (the route answers 400). */
/** `readOnly` (the app): a retried read writes nothing, and another team's planned lineup for a day ahead stays its own;
 *  `commish`: the app's Commissioner Mode, which reads what a commissioner's own page does. */
export async function teamDayAnswer(db: Db, m: Membership, query: TeamDayQuery, opts: { readOnly?: boolean; commish?: boolean } = {}) {
  const league = m.league;
  const dyn = isDynasty(league);
  const game = gameFor(league);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(query.date ?? "")) ? String(query.date) : etDate(clockNow());
  const fid = query.franchiseId ? String(query.franchiseId) : m.mine?.id;
  const win = windowFor(league);
  // The range the query asks for and the days it covers (teamRange.ts, shared with the Players tab's views).
  const logOn = query.view === TEAM_LOG_VIEW;
  const tr = await teamRangeOf(db, league, query, date, { logOn });
  if ("error" in tr) return { error: tr.error };
  const { asked, seasonMode, sel, offSeasonRead, statsRange, span, windows, clamped, mlbOnly, from, lineTo } = tr;
  let range = tr.range;
  const scoring = windows ? { inWindow: inWindows(date, windows), hasStats: !!clamped, mlbOnly, startsOn: windows[windows.length - 1].from, endsOn: windows[windows.length - 1].to, lastScoredOn: lastScoredOn(date, windows) } : null;
  const games = await gamesOn(db as any, date);
  const gameRows = games.map((g: any) => ({ gamePk: g.gamePk, home: g.homeAbbrev ?? abbrevFor(g.homeTeamId), away: g.awayAbbrev ?? abbrevFor(g.awayTeamId), status: g.status, start: g.startUtc, round: g.seriesRound ?? null }));
  const counted = windows ? (games.length > 0 && inWindows(date, windows)) : games.some((g: any) => g.seriesRound) && date >= win.from && date <= win.to;
  const empty = { date, range, projected: sel.kind === "proj", counted, scoring, games: gameRows, hitCats: [], pitCats: [], hitters: [], pitchers: [], totals: { hitters: {}, pitchers: {} }, format: game.format ?? "points" };
  // A team of this league only: an id from another league reads nothing (its day seats, log and plans are that league's).
  if (!fid || !m.franchises.some((f) => f.id === fid)) return empty;
  // Hide Rosters Until the Deadline: the roster shows, but another team's plans stay out and each unlocked
  // seat reads as the bench below, so nothing built from the seats (order, totals, views, the log) can give it away.
  const hidesLineup = hidesTeamLineup(league, settingsViewerOf(m), fid);

  const held = await db.select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot, acquiredVia: hostedRosters.acquiredVia, acquiredAt: hostedRosters.acquiredAt }).from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, fid)));
  const current = held.map((r) => ({ playerId: r.playerId, slot: dyn ? toFunSlot(r.slot) : r.slot }));
  // Roster history (plan 1.1): a past date shows the roster the team held
  // THAT day, including players since dropped; today and later show the
  // current roster.
  const past = date < etDate(clockNow());
  const heldThen = past ? await rosteredOn(db as any, league.id, date, [fid]) : null;
  // A day before the team's roster history starts (an imported league like SCV, or before the draft) has no
  // held roster; the current roster stands in so the day's MLB lines still show.
  const asOf = heldThen && heldThen.size > 0 ? heldThen : null;
  // Hardening plan 4.3: a day ahead shows the seat planned for it, when one exists.
  const planned = !past && !hidesLineup && date > etDate(clockNow()) && (!opts.readOnly || opts.commish || pendingMovesVisible(fid, settingsViewerOf(m).franchiseIds)) ? await plannedSeat(db as any, fid, date) : null;
  // Team totals count what scoring counts: in a dynasty league that scores by day, the totals are each
  // day's starters from the league stat ledger (teamCountedLines below), never the bench, IL or minors.
  const ledgerLeague = dyn && scoresByDay(league as any);
  const ledgerTotals = ledgerLeague && !mlbOnly;
  // A closed day shows the seat scoring counted that day (its snapshot, else the roster held that day), so the
  // rows and the totals read one source: the day's seat lists every player the team had that
  // day, so its players are the rows, not the roster history, which can disagree with the snapshot.
  const daySeat = ledgerTotals && past && hasSlots(game.rosterSlots) && !bestBallOn(league) ? await seatsOn(db as any, league, fid, date).catch(() => null) : null;
  const seatIds = daySeat ? Array.from(new Set(Object.values(daySeat).flatMap((pids) => pids ?? []))) : [];
  const heldIds = seatIds.length > 0 ? seatIds : asOf ? Array.from(asOf.keys()) : null;
  let rows: { playerId: string; slot: string }[] = heldIds
    ? heldIds.map((pid) => current.find((r) => r.playerId === pid) ?? { playerId: pid, slot: "auto" })
    : planned ? current.map((r) => ({ playerId: r.playerId, slot: planned[r.playerId] ?? r.slot })) : current;
  // Moves that have not run yet: a queued next-day move shows on the roster as it will stand on
  // the day it runs, and today's view says who leaves. A claim waiting on the waiver run shows the same way,
  // marked as a claim, since the run decides it.
  const pendingTag = new Map<string, { kind: "queued" | "claim"; note: string }>();
  // Another team's claim targets and planned drops stay that team's own.
  if (!past && pendingMovesVisible(fid, settingsViewerOf(m).franchiseIds, claimsViewFor(league, settingsViewerOf(m)))) {
    const todayIso = etDate(clockNow());
    // Only the columns the tags read.
    const pendingMoves = await db.select({ note: hostedWaiverClaims.note, processAfter: hostedWaiverClaims.processAfter, playerId: hostedWaiverClaims.playerId, dropPlayerId: hostedWaiverClaims.dropPlayerId }).from(hostedWaiverClaims)
      .where(and(eq(hostedWaiverClaims.leagueId, league.id), eq(hostedWaiverClaims.franchiseId, fid), eq(hostedWaiverClaims.status, "pending")))
      .orderBy(asc(hostedWaiverClaims.processAfter), asc(hostedWaiverClaims.createdAt));
    // A dynasty pickup shows where it will land: the open Minors spot he fits, not always the bench.
    const ahead = dyn && date > todayIso ? pendingMoves.filter((c) => date >= etDate(new Date(c.processAfter).getTime())) : [];
    const landing = await landingsAhead(db as any, league, held, ahead.map((c) => ({ add: c.note === DROP_NOTE ? null : c.playerId, drop: c.note === DROP_NOTE ? c.playerId : c.dropPlayerId, atMs: new Date(c.processAfter).getTime() })));
    for (const c of pendingMoves) {
      const queued = isQueuedNote(c.note);
      const at = new Date(c.processAfter).getTime();
      const runsOn = etDate(at);
      const when = new Date(at).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" });
      const dropId = c.note === DROP_NOTE ? c.playerId : c.dropPlayerId;
      const addId = c.note === DROP_NOTE ? null : c.playerId;
      if (date > todayIso && date >= runsOn) {
        // A day ahead: the roster as it will stand once the move runs.
        if (dropId) { if (queued) rows = rows.filter((r) => r.playerId !== dropId); else pendingTag.set(dropId, { kind: "claim", note: `Leaves if the claim wins ${when}` }); }
        if (addId && !rows.some((r) => r.playerId === addId)) { const lands = landing.get(addId); rows.push({ playerId: addId, slot: lands ? toFunSlot(lands) : "auto" }); pendingTag.set(addId, queued ? { kind: "queued", note: `Arrives ${when}` } : { kind: "claim", note: `Claim runs ${when}` }); }
      } else if (dropId) {
        // Before it runs: the player still plays for the team, and the row says when he goes.
        pendingTag.set(dropId, queued ? { kind: "queued", note: `Drops ${when}` } : { kind: "claim", note: `Drops ${when} if the claim wins` });
      }
    }
  }
  const ids = rows.map((r) => r.playerId);
  if (ids.length === 0) return empty;
  // Speed pass: the per-player reads below share nothing, so they run together.
  // Hardening plan 5.3: minor-league lines for the players parked in the minors (and any prospect).
  // Rules engine (plan 1.3): positions a player may fill here come from the
  // league's eligibility thresholds, not only the feed.
  const [names, flags, milb, elig] = await Promise.all([
    nameMap(db, ids),
    playerFlags(db, ids, { league, rows, write: !past && !opts.readOnly }),
    milbSummaries(db as any, ids, Number(league.seasonYear)).catch(() => new Map()),
    eligiblePositionsFor(db as any, league, ids),
  ]);
  const rules = leagueRules(league);
  const slots = game.rosterSlots;
  const custom = customSlotsFor(league);
  // The Active Roster Cap the seating holds where the Bench counts as reserve, as the day's lineup seats it.
  const seatBudget = hasSlots(slots) && isDynasty(league) ? (await seatBudgetsFor(db as any, league).catch(() => null))?.(fid) ?? null : null;
  const seat: Record<string, string> = hasSlots(slots)
    ? assignSlots(inSeatOrder(rows).map((r) => ({ id: r.playerId, positions: elig.get(r.playerId) ?? names.get(r.playerId)?.positions ?? [], parked: r.slot, ...flags.get(r.playerId) })), slots, custom, seatBudget).slotOf
    : {};
  // The starters above the Total row are the players the total adds up. A row the day's seat does not list sat.
  if (daySeat) {
    const heldSeat = new Map<string, string>();
    for (const [slot, pids] of Object.entries(daySeat)) for (const pid of pids ?? []) heldSeat.set(pid, slot);
    for (const r of rows) {
      const s = heldSeat.get(r.playerId);
      if (s) seat[r.playerId] = s;
      else if (seat[r.playerId] && !isNonScoringSlot(seat[r.playerId])) seat[r.playerId] = "BN";
    }
  }
  // Hardening plan 0.9: a doubleheader keeps both games. The row shows the live one, else the
  // next one to start, else the last one; the other rides along as "also".
  const gamesByTeam = new Map<number, any[]>();
  for (const g of games as any[]) { for (const t of [g.homeTeamId, g.awayTeamId]) gamesByTeam.set(t, [...(gamesByTeam.get(t) ?? []), g]); }
  // Playoff readiness A3: once the postseason has started, a team outside the latest round is out.
  const fieldWin = windowFor(league as any);
  const fieldP = league.mode === "postseason" ? gamesBetween(db as any, fieldWin.from, fieldWin.to).then(aliveTeams) : Promise.resolve({ alive: new Set<number>(), latestRound: null, started: false, swapsOpen: false });
  for (const list of gamesByTeam.values()) list.sort((a: any, b: any) => (a.startUtc ? new Date(a.startUtc).getTime() : 0) - (b.startUtc ? new Date(b.startUtc).getTime() : 0));
  const pickTeamGame = (list: any[]) => list.find((g) => isLiveStatus(g.status)) ?? list.find((g) => !isFinalStatus(g.status)) ?? list[list.length - 1] ?? null;
  // A game in progress or over carries its score (refreshed at most once a minute while someone is looking).
  const refreshP = (games as any[]).some((g) => isLiveStatus(g.status) || isFinalStatus(g.status)) ? refreshScores(date) : Promise.resolve();
  const gameSummary = (g: any, tid: number, number: number | null) => ({ gamePk: g.gamePk, number, opp: g.homeTeamId === tid ? (g.awayAbbrev ?? abbrevFor(g.awayTeamId)) : (g.homeAbbrev ?? abbrevFor(g.homeTeamId)), home: g.homeTeamId === tid, status: g.status, start: g.startUtc, live: isLiveStatus(g.status), final: isFinalStatus(g.status), score: scoreFor(g.gamePk) });
  // Locks belong to the day on view. Tomorrow's games have not started, so nobody is locked there;
  // a past day is over, so every row is; today asks the schedule.
  const today = etDate(clockNow());
  // Weekly leagues: every day of a locked week is locked, the days ahead in it included.
  // Best ball: the engine seats the day's best lineup, so the seat never locks.
  const bestBall = bestBallOn(league);
  // L4: one lock rule for the page, the slot move and Start Active Players (weeklyRoster.lockedIdsFor).
  const nowMs = clockNow();
  const wlP = weekLock(db as any, league, nowMs);
  const lockedP = wlP.then((wl) => lineupLockRead(db as any, league, ids, { date, nowMs, wl }));
  // Lineup status: posted batting order for hitters, announced
  // probable for pitchers, from the same feeds One and Done uses.
  const gamePks = (games as any[]).map((g) => g.gamePk);
  const lineupP = gamePks.length
    ? db.select({ gamePk: mlbLineups.gamePk, teamId: mlbLineups.teamId, mlbamId: mlbLineups.mlbamId, slot: mlbLineups.slot }).from(mlbLineups).where(inArray(mlbLineups.gamePk, gamePks))
    : Promise.resolve([] as { gamePk: number; teamId: number; mlbamId: number; slot: number }[]);
  // Speed pass: the postseason field, the score refresh, the locks and the posted lineups load together.
  const [field, , wl, lockRead, lineupRows] = await Promise.all([fieldP, refreshP, wlP, lockedP, lineupP]);
  const lockedNow = lockRead.locked;
  // A locked row's words: why it is locked and when it opens, from the lock's owner. A finished day has none.
  const lockWords = (name: string | null | undefined) => (date < today || !lockRead.kind ? null : lockLines(lockRead, name));
  const seatHidden = new Set<string>();
  if (hidesLineup && hasSlots(slots)) for (const r of rows) if (!lockedNow.has(r.playerId) && !isReserveSlot(seat[r.playerId])) { seatHidden.add(r.playerId); seat[r.playerId] = "BN"; }
  const postedTeams = new Set<string>();
  const battingSlot = new Map<string, number>();
  for (const l of lineupRows) { postedTeams.add(`${l.gamePk}:${l.teamId}`); battingSlot.set(`${l.gamePk}:${Number(l.mlbamId)}`, Number(l.slot)); }
  // Each player's line over the range (teamRange.ts, shared with the Players tab's views).
  const rl = await teamRangeLines(db, league, ids, tr, { date, today, ledgerTotals, playerOf: (id) => ({ team: names.get(id)?.team ?? null, mlbamId: names.get(id)?.mlbamId ?? null }) });
  const { lines, gpOf, statedRates, unknownOf, projAvailable } = rl;
  if (rl.projRange) range = { ...range, from: rl.projRange.from, to: rl.projRange.to };

  const categories: string[] = game.categories ?? [];
  // Custom categories: the catalog and the league's own formulas say which side a key belongs to.
  const sctx = scoringContext(league.settings);
  const hitCats = categories.filter((c) => !isPitcherStat(c, sctx));
  const pitCats = categories.filter((c) => isPitcherStat(c, sctx));
  const weights = game.weights ?? {};
  // mlbOnly (no fantasy points) is about the date's own stats; a past season or a projected period scores in a points league whatever the date.
  const rowsMlbOnly = statsRange ? mlbOnly : false;
  const players = rows.map((r) => {
    const n = names.get(r.playerId);
    const positions: string[] = elig.get(r.playerId) ?? n?.positions ?? [];
    const slot = seat[r.playerId] ?? null;
    // The row's side: its seat, else its positions (rosterSlots.rowIsPitcher; custom pitching slots included).
    const pitcher = rowIsPitcher(slot, positions, custom);
    const tid = teamIdFor(n?.team ?? "");
    const teamGames = tid != null ? (gamesByTeam.get(tid) ?? []) : [];
    const g = pickTeamGame(teamGames);
    const alsoGame = teamGames.length > 1 ? teamGames.find((x: any) => x !== g) ?? null : null;
    const line = withSingles(lines.get(r.playerId) ?? {});
    // A projected row with no line in the period (no projection, or no game or start in it) reads blank, never zero.
    const blank = sel.kind === "proj" && !lines.has(r.playerId);
    const cats = pitcher ? pitCats : hitCats;
    const round = g?.seriesRound ?? null;
    const fl = flags.get(r.playerId);
    const mlbam = n?.mlbamId != null ? Number(n.mlbamId) : null;
    // Hitters: batting order once the lineup posts (null slot + posted = not
    // starting). Pitchers: the announced probable for that game.
    let lineup: { posted: boolean; batting: number | null; probable: boolean | null } | null = null;
    if (g && tid != null) {
      const posted = postedTeams.has(`${g.gamePk}:${tid}`);
      const batting = mlbam != null ? battingSlot.get(`${g.gamePk}:${mlbam}`) ?? null : null;
      const announced = g.homeTeamId === tid ? g.homeProbableMlbam : g.awayProbableMlbam;
      const probable = announced == null || mlbam == null ? null : Number(announced) === mlbam;
      lineup = { posted, batting, probable };
    }
    return {
      playerId: r.playerId, name: n?.name ?? r.playerId, team: n?.team ?? null, positions, slot, pitcher, lineup,
      // A commissioner override lets him sit there without the badge: he is not hurt, or not a prospect, for it.
      ...(() => { const o = fl?.status?.slotOverride; return { onIl: o?.slot === "il" ? !!fl?.status?.onIl : !!fl?.onIl, onIl60: !!fl?.onIl60, prospect: o?.slot === "minors" ? !!fl?.status?.prospect : !!fl?.prospect, override: o ? overrideLine(o) : null }; })(),
      inMinors: !!fl?.inMinors, minorsOk: !!fl?.minorsOk, notActive: !!fl?.notActive, taxiOk: !!fl?.taxiOk, parked: !seatHidden.has(r.playerId) && isSeatKey(r.slot, custom) ? r.slot : null, locked: lockedNow.has(r.playerId),
      ...(seatHidden.has(r.playerId) ? { seatHidden: true } : {}),
      // L10: when this row locks on the day in view (ISO), so an open page can refetch then; null when it is locked already or never locks that day.
      lockAt: (() => { if (lockedNow.has(r.playerId)) return null; const at = playerUpcomingLockAt(league, wl, date, nowMs, teamGames, { dayGames: games as any[], windowLockAt: tid != null ? lockRead.window?.get(Number(tid)) ?? null : null }); return at != null ? new Date(at).toISOString() : null; })(),
      // The lock glyph's line, the refusal for a move onto his spot and the refusal for his own move; null on an open row.
      ...(() => { const w = lockedNow.has(r.playerId) ? lockWords(n?.name) : null; return { lockNote: w?.row ?? null, lockSpotNote: w?.spot ?? null, lockMoveNote: w?.move ?? null }; })(),
      pending: pendingTag.get(r.playerId)?.kind ?? null, pendingNote: pendingTag.get(r.playerId)?.note ?? null,
      alive: field.started && tid != null ? field.alive.has(Number(tid)) : true,
      milb: milb.get(r.playerId) ?? null, on40: !!fl?.status?.on40, injuryTag: tagBadge(fl?.status?.injuryTag),
      status: fl?.status ? { il: fl.status.onIl, ilDesc: fl.status.ilDesc, graceLeft: fl.status.graceLeft, activationDue: fl.status.activationDue, careerAb: fl.status.careerAb, careerIp: fl.status.careerIp } : null,
      game: g ? { ...gameSummary(g, tid as number, teamGames.length > 1 ? teamGames.indexOf(g) + 1 : null), round, also: alsoGame ? gameSummary(alsoGame, tid as number, teamGames.indexOf(alsoGame) + 1) : null } : null,
      played: Object.keys(lines.get(r.playerId) ?? {}).length > 0,
      gp: statsRange && span === 1 ? (Object.keys(lines.get(r.playerId) ?? {}).length > 0 ? 1 : 0) : (gpOf.get(r.playerId) ?? 0),
      // A range row states the rates its source states (the season table has no sac flies for OBP).
      stats: catStats(cats, blank ? null : line, statedRates.get(r.playerId), sctx, unknownOf.get(r.playerId)),
      // Usability plan piece 3: the raw counting line the phone row reads ("1-3, HR", "6.0 IP, 2 ER").
      box: blank ? null : { AB: line.AB ?? 0, H: line.H ?? 0, HR: line.HR ?? 0, RBI: line.RBI ?? 0, R: line.R ?? 0, SB: line.SB ?? 0, BB: line.BB ?? 0, IP: derivedStat("IP", line), ER: line.ER ?? 0, K_P: line.K_P ?? 0, W: line.W ?? 0, L: line.L ?? 0, SV: line.SV ?? 0, HLD: line.HLD ?? 0, QS: line.QS ?? 0 },
      ...(blank ? { points: null, rawPoints: null } : dayRowScore(line, weights, sctx, { format: game.format, mlbOnly: rowsMlbOnly, multiplier: dayRowMultiplier(game, round, dyn) })),
      // A projected row's PA (hitters) or starts (pitchers), the desktop Projections view's lead columns.
      ...(sel.kind === "proj" ? { lead: blank ? null : projectedLeadStats(line, pitcher) } : {}),
      line,
    };
  });
  // Hardening plan 4.6: age beside the positions, the ETA on minors rows. The cost on the row: his
  // salary or keeper pick, as every team view prints it (keeperLedger.playerCostsFor); none where keeping is free.
  const costOf = await playerCostsFor(db as any, league, held).catch((err) => { console.warn("[hosted-fun] team-day costs unavailable:", err); return new Map(); });
  for (const p of players as any[]) {
    const n = names.get(p.playerId);
    p.age = n?.age ?? null;
    p.eta = n?.prospectEta ?? null;
    p.cost = costOf.get(p.playerId)?.view ?? null;
  }
  // The team's cap in one line, the cap sheet's numbers for the season, in a salary cap league.
  // With an Active Roster Cap both caps show, and the numbers ride along for the app (capTotals).
  const capSheet = dynastyCapConfig(league.settings) ? await capSheets(db as any, league.id, Number(league.seasonYear), fid).then((c) => c.sheets[0] ?? null).catch((err) => { console.warn("[hosted-fun] team-day cap line unavailable:", err); return null; }) : null;
  const capLine = capSheet ? capRoomLine(capSheet) : null;
  const capTotals = capSheet ? capTotalsOf(capSheet) : null;
  // Protected players carry the flag so every Drop control steps aside for them.
  const protectedIds = protectedPlayerIds(league.settings, etDate(clockNow()));
  for (const p of players as any[]) p.cantDrop = protectedIds.has(p.playerId);
  const lock = teamLockOf(league.settings, fid);
  // Commissioner Mode: the Minors and IL spots the rules refuse each player, for the commissioner's sheet.
  // Today only: the override lands now, never on a day ahead.
  const overriding = !!m.isCommissioner && dyn && hasSlots(slots) && (!opts.readOnly || !!opts.commish) && date === etDate(clockNow());
  if (overriding) for (const p of players as any[]) {
    const s = flags.get(p.playerId)?.status;
    if (s) p.overrides = overrideOffers({ playerId: p.playerId, pitcher: !!p.pitcher, facts: s }, held, league.settings, rules);
  }
  // Hardening plan 5.1: today's Player Values on every row, and the value when the player arrived once snapshots exist.
  // Offseason Mode: the Game column gives way to a Rank and a $ column that follow the period: a past
  // season reads what each player earned that season, Frank's projected views read his projection of the next one,
  // and the season just played's days and spans read it (playerValues.seasonValuesFor).
  // The phone's Values switch (values=earned|projected, Dec 3 2026) picks the season apart from the range.
  const valueWhich: SeasonValueWhich = readsProjectedValues(asked, seasonValuesChoice(query as Record<string, unknown>)) ? { kind: "projected" } : sel.kind === "past" && !offSeasonRead ? { kind: "earned", season: sel.season } : { kind: "earned" };
  const [vals, since, seasonValues] = await Promise.all([
    valuesFor(league, ids).catch(() => ({}) as Record<string, any>), valuesSinceAcquisition(db as any, league.id, fid, ids).catch(() => new Map()),
    seasonMode?.mode === "offseason" ? seasonValuesFor(league, ids, valueWhich).catch(() => null) : Promise.resolve(null),
  ]);
  for (const p of players as any[]) {
    const v = vals[p.playerId]; const sv = since.get(p.playerId);
    if (seasonValues) p.seasonValue = seasonValues.values[p.playerId] ?? null;
    p.value = v ? { dollars: Number(v.dollars), rank: Number(v.rank) } : null;
    p.since = sv && v ? { dollars: Number(sv.dollars), asOf: sv.asOf, delta: Math.round((Number(v.dollars) - Number(sv.dollars)) * 10) / 10 } : null;
  }
  // Custom roster columns: the columns this viewer may see, and each player's values, keyed by player so they follow him.
  const columns = visibleColumns(normalizeRosterColumns((league.settings as any)?.roster?.columns), !!m.isCommissioner);
  const colValues = columnValuesOf(league.settings);
  const ownsRoster = fid === m.mine?.id;
  for (const p of players as any[]) p.cols = valuesForPlayer(colValues, p.playerId, columns);
  const bySlotRank = (a: any, b: any) => slotRank((a.slot ?? "BN+") as any) - slotRank((b.slot ?? "BN+") as any) || String(a.name).localeCompare(String(b.name));
  const hitters = players.filter((p) => !p.pitcher).sort(bySlotRank);
  const pitchers = players.filter((p) => p.pitcher).sort(bySlotRank);
  // Team totals: starters only. A dynasty league that scores by day sums each day's starters from the
  // ledger, exactly as week scoring counts them (a range is the sum of its days). Other leagues total the rows that
  // count on the page: the starters when the league scores starters only, else every row. A past season or a
  // projected period is the page's own rows the same way: the day's starters, rates from the summed components.
  const startersOnly = scoresByDay(league as any);
  // The days the Total counts from the ledger: a stats range's scored days, or a past season the league scored (after
  // a rollover, Team Log, Oct 31 2026), so the Total and the Team Log count the same players then too. Null: the
  // Total adds the page's rows.
  const ledgerDays: string[] | null = !ledgerLeague ? null
    : statsRange ? (ledgerTotals ? daysBetween(from, lineTo).filter((d) => !windows || inWindows(d, windows)) : null)
    : sel.kind === "past" && windows ? (() => { const days = windows.flatMap((w) => daysBetween(w.from, w.to)).filter((d) => d.startsWith(`${sel.season}-`)); return days.length ? days : null; })()
    : null;
  // Offseason Mode's Season in a league whose ledger holds none of that season (a league imported from
  // Fantrax after it): the Total adds the page's rows (each player's own line, above), as a
  // league without a ledger does, not an empty ledger's zeros.
  const seasonLedger = offSeasonRead && ledgerDays && !logOn && fid ? await teamCountedLines(db as any, league, fid, ledgerDays, today) : null;
  const countedDays = seasonLedger && seasonLedger.lines.size === 0 ? null : ledgerDays;
  // A whole season the league played on Yahoo and not here (Team Log, Oct 31 2026): the Total and the Team Log count
  // the days each player was in the team's Yahoo lineup, from the Yahoo Team Log (History Tools).
  const importedYear = countedDays || !dyn || !projAvailable ? null : sel.kind === "past" ? sel.season : statsRange && span === "season" ? Number(date.slice(0, 4)) : null;
  const importedRead = importedYear != null && fid ? await importedTeamSeason(db as any, league, fid, importedYear).catch((err) => { console.warn("[hosted-fun] team-day imported season unavailable:", err); return null; }) : null;
  // The log keeps season sums, so a date inside the season (the Stats view stepped back to August) can't be cut from
  // it: the Total adds the page's rows then. The Team Log is a whole-season view and shows the whole season's dates.
  const imported = importedRead && importedRead.days.length && (logOn || sel.kind === "past" || date >= importedRead.days[importedRead.days.length - 1]) ? importedRead : null;
  let log: LineupLog | null = null;
  let totals: { hitters: any; pitchers: any; starterPoints: number | null; best?: string[]; games?: DayGameCounts };
  if (!projAvailable) {
    // No lines to add up, but the day's play counts still read on the table heads ("12 of 13 play today").
    totals = { hitters: { playing: playingCount(hitters) }, pitchers: { playing: playingCount(pitchers) }, starterPoints: null };
  } else if (countedDays) {
    // The Team Log lists every starter of each day, one with no line yet included, so another team's stops at yesterday.
    const team = seasonLedger ?? await teamCountedLines(db as any, league, fid, logOn && hidesLineup ? countedDays.filter((d) => d < today) : countedDays, today);
    // A player who started earlier in the range but is gone now (or a two-way partner record) takes his side from his positions.
    const sideOf = new Map(players.map((p) => [p.playerId, p.pitcher] as [string, boolean]));
    // The Team Log lists every player counted on some day, a starter with no line in the range included.
    const counted = logOn ? Array.from(new Set(Array.from(team.countedByDay.values()).flat())) : [];
    const others = Array.from(new Set([...Array.from(team.lines.keys()), ...counted])).filter((id) => !sideOf.has(id));
    const otherNames = others.length ? await nameMap(db, others) : new Map<string, any>();
    for (const id of others) sideOf.set(id, isPitcherOnlyPos(otherNames.get(id)?.positions ?? []));
    const split = splitCounted(team.lines, (id) => !!sideOf.get(id));
    totals = teamTotals(
      countedSideTotals(split.hitters, hitCats, sctx, { format: game.format, weights, playing: playingCount(hitters) }),
      countedSideTotals(split.pitchers, pitCats, sctx, { format: game.format, weights, playing: playingCount(pitchers) }),
      [...bestRatioCats(split.hitters.line, hitCats, sctx), ...bestRatioCats(split.pitchers.line, pitCats, sctx)],
    );
    // The Team Log: the same counted lines, player by player, on the sides the Total split them.
    if (logOn) {
      log = await teamLineupLog(db as any, league, fid, {
        days: countedDays, team, sideOf, nameOf: (id) => names.get(id) ?? otherNames.get(id), loadPlayers: (ids: string[]) => nameMap(db, ids),
        rosterIds: new Set(current.map((r) => r.playerId)),
        cats: { hitters: hitCats, pitchers: pitCats }, ctx: sctx, weights, format: game.format,
      });
    }
  } else if (imported) {
    const missing = Array.from(imported.linked).filter((id) => !names.has(id));
    const importedNames = missing.length ? await nameMap(db, missing) : new Map<string, any>();
    const split = splitCounted(imported.team.lines, (id) => !!imported.sideOf.get(id));
    totals = teamTotals(
      countedSideTotals(split.hitters, hitCats, sctx, { format: game.format, weights, playing: playingCount(hitters) }),
      countedSideTotals(split.pitchers, pitCats, sctx, { format: game.format, weights, playing: playingCount(pitchers) }),
      [...bestRatioCats(split.hitters.line, hitCats, sctx), ...bestRatioCats(split.pitchers.line, pitCats, sctx)],
    );
    if (logOn) {
      log = importedLineupLog(imported, {
        nameOf: (id) => names.get(id) ?? importedNames.get(id),
        cats: { hitters: hitCats, pitchers: pitCats }, ctx: sctx, weights, format: game.format,
      });
    }
  } else {
    // A projected period's totals carry the lead columns too (PA, starts), summed from the same starters' lines.
    const leadH = sel.kind === "proj" ? PROJECTED_LEAD.hitters : [], leadP = sel.kind === "proj" ? PROJECTED_LEAD.pitchers : [];
    totals = teamTotals(rowSideTotals(hitters, [...hitCats, ...leadH], sctx, { startersOnly, mlbOnly: rowsMlbOnly }), rowSideTotals(pitchers, [...pitCats, ...leadP], sctx, { startersOnly, mlbOnly: rowsMlbOnly }),
      [...bestRatioCats(rowsLine(hitters, startersOnly), hitCats, sctx), ...bestRatioCats(rowsLine(pitchers, startersOnly), pitCats, sctx)]);
  }
  // The categories matchup's Day view: the games the rows that count still have that day.
  totals.games = dayGameCounts(countingRows([...hitters, ...pitchers], startersOnly));
  // Team Page Views wave A: a cell view (Per Game, Z-Scores, Ranks) puts its cells on each row and its
  // Total rows beside the totals; teamViewCells owns the numbers. Per Game reads any range (a past season too); the
  // others score a window or the season against every MLB player over the same days.
  const cellView = parseTeamCellView(query.view);
  const cellsOn = !!cellView && cellsAnswer(cellView, tr);
  const cv = cellsOn ? await teamCellView({
    view: cellView!, opt: parseTeamCellOpt(query.opt), league, hitCats, pitCats, ctx: sctx, points: scoresPoints(game.format), startersOnly, stated: statedRates, unknown: unknownOf,
    rows: players.map((p) => ({
      playerId: p.playerId, pitcher: p.pitcher, slot: p.slot, line: p.line, gp: p.gp, points: p.points,
      mlbamId: names.get(p.playerId)?.mlbamId != null ? Number(names.get(p.playerId)!.mlbamId) : null, team: p.team, il: p.onIl,
    })),
    window: cellWindowOf(tr, league),
  }).catch((err) => { console.warn(`[hosted-fun] team-day ${cellView} cells unavailable:`, err); return null; }) : null;
  if (cv) for (const p of players as any[]) p.cells = cv.rows.get(p.playerId) ?? null;
  return {
    planned: !!planned,
    ...(seatHidden.size ? { lineupHidden: true } : {}),
    date, range, counted, scoring, regular: dyn, games: gameRows, capLine, capTotals,
    // Team Page Views: a projected period says so, and whether Frank has a fresh run to show.
    projected: sel.kind === "proj", ...(sel.kind === "proj" ? { projAvailable } : {}), hitCats, pitCats, format: game.format ?? "points", lineups: league.kind === "playoff_draft" ? (tierStartersOnly(game) ? "starters" : "all") : "starters",
    // Offseason Mode: which season the Rank and $ columns read (each row's seasonValue holds its rank and dollars).
    seasonValue: seasonValues ? { kind: seasonValues.kind, season: seasonValues.season } : null,
    // The Total counts each day's starters from the ledger (the info beside it says so), and whether this league keeps
    // a Team Log at all (a dynasty league that sets daily lineups). `log` answers view=log over the Total's days.
    countedTotals: (!!countedDays || !!imported) && projAvailable, teamLog: ledgerLeague,
    // The Team Log's periods add every season the league played on Yahoo (`logSeasons`, newest first).
    ...(logOn ? { log: log ?? { from: null, to: null, days: 0, hitters: [], pitchers: [] }, logSeasons: await importedLogSeasons(db as any, league).catch(() => []) } : {}),
    slots: hasSlots(slots) ? slots : null,
    customSlots: custom,
    columns: columns.map((c) => ({ ...c, editable: canEditColumn(c, { isCommissioner: !!m.isCommissioner, ownsPlayer: ownsRoster && !lock }) })),
    // A locked team is read-only for its manager; the commissioner can still set it.
    canEdit: !!m.isCommissioner || (fid === m.mine?.id && !lock),
    ...(overriding ? { overrideEnds: overrideEndOptions(overrideOpeningDay(league as any), date) } : {}),
    // WAIV-2: the banner names what locked the team (a guillotine cut, the legality sweep, the commissioner).
    lock: lock ? { ...lock, banner: teamLockBanner(lock, ownsRoster) } : null,
    // TEAM-11: a best ball league says, on the phone too, why there is no lineup to set.
    bestBallLine: bestBallLeagueOn(league.settings) ? bestBallLineupLine(league.settings) : null,
    roster: (() => { const ws = resolveWaiverSettings((league as any).settings, (league as any).kind); const phase = leaguePhase(league as any); const cal = resolveCalendar((league.settings as any)?.calendar, league.seasonYear, (league.mode as any) === "postseason" ? "postseason" : "season"); const pastCut = !!cal.cutDown && etDate(clockNow()) >= cal.cutDown && phase !== "offseason"; const reserve = reserveRosterOf(league.settings); const max = rosterLimit(game, rules, phase, pastCut) + reserveSpotsLeftActive(slots, reserve); const active = rowsHeldAgainstLimit(rows, reserve).length;
      // The Active Roster and the Reserve Roster: each group's count and salary, and the total, by the
      // league's Reserve Roster (shared/hosted/rosterGroups.ts). A dynasty league with roster spots only.
      // Shown where the league has a Reserve Roster to speak of: Reserve spots, an Active Roster Cap, or its own Counts As Reserve Roster.
      const groups = dyn && hasSlots(slots) && (slotCount(slots, "RES") > 0 || capSheet?.active != null || !isDefaultReserveRoster(reserve)) ? rosterGroupsOf({ seats: Object.fromEntries(rows.map((r: any) => [r.playerId, seat[r.playerId] ?? r.slot])), slots, custom, reserve, activeLimit: max, sheet: capSheet }) : undefined;
      return { count: active, max, phase, ...(groups ? { groups } : {}), movesOpen: movesOpen(game) && !seasonMode?.draftAndHold && (dynastyMovesOpen(league) ?? league.state === "in_season"), mustCut: mustCut(active, max, pastCut, rules, phase), addEffective: ws.addEffective, postDropDays: dropNoteDays(ws), effectiveOn: wl.locked ? wl.nextStartsOn : null }; })(),
    // Optimize Lineup: offered where a manager seats the lineup (a season league with slots, not best ball).
    optimize: dyn && hasSlots(slots) && !bestBall,
    // Auto-start: the team's morning fill, daily-lineup leagues only.
    autoStart: autoStartRuns(rules) && fid ? { on: autoStartOn(league.settings, fid), leagueDefault: (league.settings as any)?.autoStart?.default === true } : null,
    // L10: the earliest lock still ahead on this day across the roster (ISO), or null. Refetch the day at this time.
    nextLockAt: (() => { const at = nextLockAt([...hitters, ...pitchers].map((p: any) => (p.lockAt ? Date.parse(p.lockAt) : null))); return at != null ? new Date(at).toISOString() : null; })(),
    weekLock: wl.weekly && !bestBall ? weekLockView(league, wl) : null,
    // What a lock is on this lineup, the line under the tables; null where nothing locks (best ball) and on a finished day.
    lockHelp: lockWords(null)?.help ?? null,
    // A day ahead in a league that sets one lineup per week (weeklyRoster.lineupWriteFor): what a move here does, in
    // place of the day-plan hint. Null everywhere else.
    dayWriteNote: dayWriteNote(league, wl, date, nowMs),
    rules,
    hitters: hitters.map(({ line, ...p }) => p), pitchers: pitchers.map(({ line, ...p }) => p),
    // Starters only: `points` and `starterPoints` are the same number; the bench, IL and minors rows keep their own lines.
    totals,
    view: cv ? { key: cellView, totals: cv.totals, meta: cv.meta } : null,
  };
}
