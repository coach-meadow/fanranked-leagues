/**
 * Commissioner overrides, the I/O side (shared/hosted/commishOverrides.ts holds the rules). Routes check the commissioner; nothing here
 * trusts a team, a matchup or a season it has not read back from this league.
 */
import { randomUUID } from "crypto";
import { and, asc, desc, eq, isNotNull } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedFranchises, hostedLeagueAudit, hostedLeagues } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { players } from "../../shared/models/players";
import { hostedSeasonArchive, SEASON_ARCHIVE_TABLE } from "../../shared/models/hostedSeasonArchive";
import {
  adjustedResult, adjustmentChange, adjustmentFields, adjustmentNote, adjustmentsRefused, adjustsCategories, archiveLinesAfter, baseResult, commishOverrides,
  matchupAdjustmentFor, matchupAdjustmentProblem, matchupRecordDelta, OVERRIDE_POSITIONS, overridesRefused, playerOverrideChange, playerOverrideNote, playerOverrideProblem, podiumChange, podiumNote, podiumOverrideFor, podiumPlaces, podiumProblem, teamAdjustmentDelta, teamAdjustmentProblem, withCommishOverrides,
  type CommishOverrides, type MatchupAdjustment, type PlayerOverride, type PodiumOverride, type PodiumTeam, type RecordDelta, type StandingsAdjustment, type TeamAdjustment,
  liveWaiverOverrides, moveCountChange, moveCountNote, moveCountProblem, moveCounterOptions, moveCountsRefused, WAIVER_DATE_MAX_DAYS, waiverOverrideChange, waiverOverrideNote, waiverOverrideProblem, waiverWasWords,
  type MoveCountAdjustment, type MoveCounter, type MoveWindow, type WaiverDateOverride,
} from "@shared/hosted/commishOverrides";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { isQueuedNote } from "@shared/hosted/waivers";
import { periodOf, thisPeriodPhrase } from "@shared/hosted/scoringPeriods";
import { playersOnWaivers, redateClaimsOn } from "./waiverEngine";
import { limitWindows, moveCountsFor } from "./legality";
import { h2hModeOf } from "@shared/hosted/standings";
import { settingsForWeek } from "@shared/hosted/weekRules";
import { buildSeasonSummary } from "@shared/hosted/historyParts";
import { playoffTeamsOf } from "@shared/hosted/playoffBracket";
import { isH2HLeague } from "@shared/hosted/scoringFormats";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { earnedPositionsFor } from "./eligibility";
import { archivedSeasonDetail, skippedSeasons } from "./rollover";
import { canonicalPlayerId, twoWayRule } from "./twoWay";
import { matchupColumns, matchupScope } from "./seasonEngine";
import { bumpLeague } from "./leagueReadCache";
import { tableExists } from "./schemaProbe";
import { postSystemMessage } from "./fun/onboarding";
import { leagueById, requireLeague, requireLockedLeague, teamNamesOf } from "./rows";

/** hosted_matchups.result, jsonb with no schema: an object once the matchup is final. */
type MatchupResult = Record<string, unknown>;
type League = { id: string; kind?: string | null; state?: string | null; seasonYear: number; settings: any };

const formatOf = (settings: any): string => settings?.scoring?.format ?? "h2h_categories";

/** Run `fn` over the league's overrides with its row locked; what `fn` returns as `next` is saved. */
async function updateOverrides<T>(db: HostedDb, leagueId: string, fn: (tx: HostedDb, league: any, cur: CommishOverrides) => Promise<{ next: CommishOverrides; out: T }>): Promise<T> {
  const out = await db.transaction(async (tx) => {
    const league = await requireLockedLeague(tx, leagueId);
    const r = await fn(tx, league, commishOverrides(league.settings));
    await tx.update(hostedLeagues).set({ settings: withCommishOverrides(league.settings, r.next), updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
    return r.out;
  });
  bumpLeague(leagueId);
  return out;
}

const audit = (tx: HostedDb, leagueId: string, actorUserId: string, action: string, payload: Record<string, unknown>) =>
  tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action, payload });

/** The league's chat line. The change is saved and audited by now, so a failed post must not read as a failed change: a retry would make it twice. */
const announce = (db: HostedDb, leagueId: string, line: string) =>
  postSystemMessage(db, leagueId, line).catch((e) => console.warn("[commish-overrides] chat line:", e?.message ?? e));

/** Move a team's numbers on the season's archive row, when the season has one. */
async function moveArchiveLines(tx: HostedDb, leagueId: string, season: number, moves: readonly { franchiseId: string; delta: RecordDelta }[]): Promise<void> {
  if (!(await tableExists(tx, SEASON_ARCHIVE_TABLE))) return;
  const [row] = await tx.select({ standings: hostedSeasonArchive.standings }).from(hostedSeasonArchive).where(and(eq(hostedSeasonArchive.leagueId, leagueId), eq(hostedSeasonArchive.season, season)));
  if (!row) return;
  const standings = moves.reduce<unknown>((lines, m) => archiveLinesAfter(lines, m.franchiseId, m.delta), row.standings);
  await tx.update(hostedSeasonArchive).set({ standings }).where(and(eq(hostedSeasonArchive.leagueId, leagueId), eq(hostedSeasonArchive.season, season)));
}

/** The matchup an adjustment names, in its own season. */
async function matchupOf(tx: HostedDb, league: League, a: MatchupAdjustment): Promise<any | null> {
  const cols = await matchupColumns(tx);
  const scope = cols.seasonYear ? and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.seasonYear, a.season)) : await matchupScope(tx, league);
  const [row] = await tx.select(cols).from(hostedMatchups).where(and(scope, eq(hostedMatchups.week, a.week), eq(hostedMatchups.franchiseA, a.franchiseA), eq(hostedMatchups.franchiseB, a.franchiseB)));
  return row ?? null;
}

export interface TeamAdjustmentInput { franchiseId: string; field: string; amount: number; reason: string; category?: string | null }

export async function addTeamAdjustment(db: HostedDb, leagueId: string, actorUserId: string, input: TeamAdjustmentInput): Promise<StandingsAdjustment> {
  const { entry, note } = await updateOverrides(db, leagueId, async (tx, league, cur) => {
    const no = adjustmentsRefused(league);
    if (no) throw err("invalid", no);
    const format = formatOf(league.settings);
    const cats: string[] = Array.isArray(league.settings?.scoring?.categories) ? league.settings.scoring.categories.map(String) : [];
    const bad = teamAdjustmentProblem(input, format, cats);
    if (bad) throw err("bad_request", bad);
    const [team] = await tx.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(and(eq(hostedFranchises.id, input.franchiseId), eq(hostedFranchises.leagueId, leagueId)));
    if (!team) throw err("not_found", "That team is not in this league");
    const field = adjustmentFields(format).find((f) => f.key === input.field)!;
    const entry: TeamAdjustment = {
      id: randomUUID(), kind: "team", season: Number(league.seasonYear), franchiseId: team.id, teamName: team.name, field: field.key, amount: Number(input.amount), unit: field.unit,
      ...(input.category && adjustsCategories(format) ? { category: String(input.category) } : {}), reason: String(input.reason).trim(), by: actorUserId, at: new Date(clockNow()).toISOString(),
    };
    await moveArchiveLines(tx, leagueId, entry.season, [{ franchiseId: team.id, delta: teamAdjustmentDelta(entry, format) }]);
    await audit(tx, leagueId, actorUserId, "standings_adjusted", { id: entry.id, franchiseId: team.id, franchiseName: team.name, change: adjustmentChange(entry), season: entry.season, reason: entry.reason });
    return { next: { ...cur, adjustments: [...cur.adjustments, entry] }, out: { entry, note: adjustmentNote(entry) } };
  });
  await announce(db, leagueId, `${note}.`);
  return entry;
}

export interface MatchupAdjustmentInput { matchupId: string; a: number; b: number; reason: string }

export async function addMatchupAdjustment(db: HostedDb, leagueId: string, actorUserId: string, input: MatchupAdjustmentInput): Promise<StandingsAdjustment> {
  const { entry, note } = await updateOverrides(db, leagueId, async (tx, league, cur) => {
    const no = adjustmentsRefused(league);
    if (no) throw err("invalid", no);
    const cols = await matchupColumns(tx);
    const [m] = await tx.select(cols).from(hostedMatchups).where(and(await matchupScope(tx, league), eq(hostedMatchups.id, input.matchupId)));
    if (!m) throw err("not_found", "That matchup is not in this league's season");
    if (m.status !== "final") throw err("invalid", "A matchup can be adjusted once it is final.");
    // A playoff result set the next round and the champion: Override the League Champion is the tool for that decision.
    if (m.playoffRound != null) throw err("invalid", "A playoff score cannot be adjusted here. Use Override the League Champion to change how the season ended.");
    if (!m.franchiseB) throw err("invalid", "A bye has no score to adjust.");
    if (matchupAdjustmentFor(league.settings, league.seasonYear, m)) throw err("conflict", "This matchup already has an adjustment. Undo it first.");
    const bad = matchupAdjustmentProblem(input, m.result as MatchupResult);
    if (bad) throw err("bad_request", bad);
    const teams = await teamNamesOf(tx, leagueId);
    const nameOf = (id: string) => String(teams.find((t) => t.id === id)?.name ?? "Team");
    const entry: MatchupAdjustment = {
      id: randomUUID(), kind: "matchup", season: Number(league.seasonYear), week: Number(m.week), franchiseA: m.franchiseA, franchiseB: m.franchiseB, aName: nameOf(m.franchiseA), bName: nameOf(m.franchiseB),
      a: Number(input.a ?? 0), b: Number(input.b ?? 0), reason: String(input.reason).trim(), by: actorUserId, at: new Date(clockNow()).toISOString(),
    };
    const result = adjustedResult(m.result as MatchupResult, entry);
    await tx.update(hostedMatchups).set({ result }).where(eq(hostedMatchups.id, m.id));
    const delta = matchupRecordDelta(m.result as MatchupResult, result, h2hModeOf(settingsForWeek(league.settings, Number(entry.season), Number(m.week))));
    await moveArchiveLines(tx, leagueId, entry.season, [{ franchiseId: entry.franchiseA, delta: delta.a }, { franchiseId: entry.franchiseB, delta: delta.b }]);
    await audit(tx, leagueId, actorUserId, "matchup_adjusted", { id: entry.id, matchupId: m.id, week: entry.week, change: adjustmentChange(entry), season: entry.season, reason: entry.reason, from: baseResult(m.result as MatchupResult), to: result });
    return { next: { ...cur, adjustments: [...cur.adjustments, entry] }, out: { entry, note: adjustmentNote(entry) } };
  });
  await announce(db, leagueId, `${note}.`);
  return entry;
}

/** Take an adjustment back: a score returns to what was played, and an archived season's line moves back. Any adjustment can be undone, in any later season. */
export async function undoAdjustment(db: HostedDb, leagueId: string, actorUserId: string, id: string): Promise<{ undone: string }> {
  const line = await updateOverrides(db, leagueId, async (tx, league, cur) => {
    const entry = cur.adjustments.find((a) => a.id === id);
    if (!entry) throw err("not_found", "That adjustment is gone. A restored backup can take one with it.");
    const format = formatOf(league.settings);
    if (entry.kind === "team") {
      const delta = teamAdjustmentDelta(entry, format);
      await moveArchiveLines(tx, leagueId, entry.season, [{ franchiseId: entry.franchiseId, delta: { w: -(delta.w ?? 0), points: -(delta.points ?? 0) } }]);
    } else {
      const m = await matchupOf(tx, league, entry);
      if (m?.result?.adjusted?.id === entry.id) {
        const result = baseResult(m.result);
        await tx.update(hostedMatchups).set({ result }).where(eq(hostedMatchups.id, m.id));
        const delta = matchupRecordDelta(m.result, result, h2hModeOf(settingsForWeek(league.settings, Number(entry.season), Number(m.week))));
        await moveArchiveLines(tx, leagueId, entry.season, [{ franchiseId: entry.franchiseA, delta: delta.a }, { franchiseId: entry.franchiseB, delta: delta.b }]);
      }
    }
    const change = adjustmentChange(entry);
    await audit(tx, leagueId, actorUserId, entry.kind === "team" ? "standings_adjust_undone" : "matchup_adjust_undone", { id: entry.id, change, season: entry.season, reason: entry.reason });
    return { next: { ...cur, adjustments: cur.adjustments.filter((a) => a.id !== id) }, out: `The commissioner undid an adjustment: ${change}.` };
  });
  await announce(db, leagueId, line);
  return { undone: id };
}

/** The teams of a finished season, or a refusal: a season without an archive row has not finished. */
async function finishedSeasonTeams(db: HostedDb, league: League, season: number): Promise<{ teams: PodiumTeam[]; detail: any }> {
  if (!Number.isInteger(season)) throw err("bad_request", "Season must be a year");
  const detail = await archivedSeasonDetail(db, league.id, season, { kinds: ["standings", "matchups"], settings: league.settings });
  if (!detail.archive) throw err("invalid", "That season is not finished, so it has no champion to change.");
  const teams: PodiumTeam[] = (detail.standings?.rows ?? []).map((r) => ({ teamKey: String(r.teamKey), franchiseId: r.franchiseId ?? null, name: String(r.name) }));
  if (!teams.length) throw err("invalid", "That season kept no standings to place teams from.");
  return { teams, detail };
}

export interface PodiumInput { season: number; first: string; second?: string | null; third?: string | null; reason: string }

/** Name the top three of a finished season. A second decision on the same season replaces the first. */
export async function setPodiumOverride(db: HostedDb, leagueId: string, actorUserId: string, input: PodiumInput): Promise<PodiumOverride> {
  const season = Number(input.season);
  const row = await requireLeague(db, leagueId);
  const no = overridesRefused(row);
  if (no) throw err("invalid", no);
  const { teams, detail } = await finishedSeasonTeams(db, { ...row, settings: withCommishOverrides(row.settings, { ...commishOverrides(row.settings), podiums: {} }) }, season);
  const bad = podiumProblem(input, teams);
  if (bad) throw err("bad_request", bad);
  const team = (key: string | null | undefined) => teams.find((t) => t.teamKey === key) ?? null;
  const entry = await updateOverrides(db, leagueId, async (tx, _league, cur) => {
    const entry: PodiumOverride = { season, first: team(input.first)!, second: team(input.second), third: team(input.third), reason: String(input.reason).trim(), by: actorUserId, at: new Date(clockNow()).toISOString() };
    await audit(tx, leagueId, actorUserId, "podium_override", { season, change: podiumChange(entry), reason: entry.reason, was: { champion: detail.archive?.awards?.championName ?? null, runnerUp: detail.archive?.awards?.runnerUpName ?? null } });
    return { next: { ...cur, podiums: { ...cur.podiums, [String(season)]: entry } }, out: entry };
  });
  await announce(db, leagueId, `${podiumNote(entry)}. This is the ${season} finish from now on; the games stay as played.`);
  return entry;
}

/** Take a podium decision back: the season reads as it was played or imported again. */
export async function undoPodiumOverride(db: HostedDb, leagueId: string, actorUserId: string, seasonIn: number): Promise<{ undone: number }> {
  const season = Number(seasonIn);
  const line = await updateOverrides(db, leagueId, async (tx, _league, cur) => {
    const entry = cur.podiums[String(season)];
    if (!entry) throw err("not_found", "That season has no commissioner decision. A restored backup can take one with it.");
    const { [String(season)]: _gone, ...podiums } = cur.podiums;
    await audit(tx, leagueId, actorUserId, "podium_override_undone", { season, change: podiumChange(entry), reason: entry.reason });
    return { next: { ...cur, podiums }, out: `The commissioner undid the ${season} decision (${podiumChange(entry)}). The season reads as it was played.` };
  });
  await announce(db, leagueId, line);
  return { undone: season };
}

/** One finished season for the tool: its teams, its top three as the league reads them, and any decision on it. */
export async function podiumChoices(db: HostedDb, league: League, season: number) {
  const { teams, detail } = await finishedSeasonTeams(db, league, season);
  const s = buildSeasonSummary(
    { season, archive: detail.archive ?? null, standings: detail.standings, matchups: detail.matchups, transactions: null, fromArchive: detail.fromArchive, podiumDecision: detail.podiumDecision },
    { playoffTeams: playoffTeamsOf(league.settings), leagueH2H: isH2HLeague(league.settings), kinds: [], source: null },
  );
  return { season, teams, places: podiumPlaces(teams.length), podium: s.podium, decision: podiumOverrideFor(league.settings, season) };
}

export interface PlayerOverrideInput { playerId: string; positions?: string[] | null; pool?: string | null; reason: string }

/** Change a player's positions, his pool status or both, for this league. A second save replaces the first. */
export async function setPlayerOverride(db: HostedDb, leagueId: string, actorUserId: string, input: PlayerOverrideInput): Promise<PlayerOverride> {
  const entry = await updateOverrides(db, leagueId, async (tx, league, cur) => {
    const no = overridesRefused(league);
    if (no) throw err("invalid", no);
    const bad = playerOverrideProblem(input);
    if (bad) throw err("bad_request", bad);
    // The two-way rule folds a pitcher record into the hitter record: the override follows the record the league plays.
    const playerId = canonicalPlayerId(input.playerId, twoWayRule(league.settings));
    const [p] = await tx.select({ id: players.id, name: players.name, positions: players.positions }).from(players).where(eq(players.id, playerId));
    if (!p) throw err("not_found", "That player was not found");
    const entry: PlayerOverride = { playerId, name: p.name ?? playerId, positions: input.positions ? input.positions.map(String) : null, pool: input.pool === "in" || input.pool === "out" ? input.pool : null, reason: String(input.reason).trim(), by: actorUserId, at: new Date(clockNow()).toISOString() };
    await audit(tx, leagueId, actorUserId, "player_override", { playerId, name: entry.name, change: playerOverrideChange(entry), positions: entry.positions, pool: entry.pool, reason: entry.reason, was: p.positions ?? [] });
    return { next: { ...cur, players: { ...cur.players, [playerId]: entry } }, out: entry };
  });
  await announce(db, leagueId, `${entry.name}: ${playerOverrideNote(entry)}.`);
  return entry;
}

/** Clear a player's override: he goes back to the positions he earned and his club's place in the pool. */
export async function clearPlayerOverride(db: HostedDb, leagueId: string, actorUserId: string, playerId: string): Promise<{ cleared: string }> {
  const line = await updateOverrides(db, leagueId, async (tx, _league, cur) => {
    const entry = cur.players[playerId];
    if (!entry) throw err("not_found", "That player has no override. A restored backup can take one with it.");
    const { [playerId]: _gone, ...rest } = cur.players;
    await audit(tx, leagueId, actorUserId, "player_override_cleared", { playerId, name: entry.name, change: playerOverrideChange(entry), reason: entry.reason });
    return { next: { ...cur, players: rest }, out: `The commissioner cleared the override on ${entry.name}. He goes back to what he earned.` };
  });
  await announce(db, leagueId, line);
  return { cleared: playerId };
}

// ── Waiver Dates ──────────────────────────────────────────

/** A league row with one player's override taken off: what the league's own rules say about him. */
const withoutWaiverOverride = (league: any, cur: CommishOverrides, playerId: string) => {
  const { [playerId]: _gone, ...rest } = cur.waivers ?? {};
  return { ...league, settings: withCommishOverrides(league.settings, { ...cur, waivers: rest }) };
};

/** The pending claims on him, for the chat line: they move with his new status (redateClaimsOn). */
async function pendingClaimCount(db: HostedDb, leagueId: string, playerId: string): Promise<number> {
  const rows = await db.select({ id: hostedWaiverClaims.id, note: hostedWaiverClaims.note }).from(hostedWaiverClaims)
    .where(and(eq(hostedWaiverClaims.leagueId, leagueId), eq(hostedWaiverClaims.playerId, playerId), eq(hostedWaiverClaims.status, "pending")));
  return rows.filter((r) => !isQueuedNote(r.note)).length;
}

const claimsLine = (n: number, until: string | null) =>
  !n ? "" : ` The ${n === 1 ? "claim" : `${n} claims`} already in on him ${until ? `${n === 1 ? "waits" : "wait"} for that time` : `${n === 1 ? "is" : "are"} decided at the next waiver run`}.`;

export interface WaiverDateInput { playerId: string; clear?: boolean; until?: string | null; reason: string }

/**
 * Waiver Dates: set when one player clears waivers, clear him to a free agent now, or put a free agent on waivers until
 * a time. A second save on the same player replaces the first and keeps what his own status was.
 */
export async function setWaiverOverride(db: HostedDb, leagueId: string, actorUserId: string, input: WaiverDateInput, nowMs = clockNow()): Promise<WaiverDateOverride> {
  const entry = await updateOverrides(db, leagueId, async (tx, league, cur) => {
    const no = overridesRefused(league);
    if (no) throw err("invalid", no);
    const playerId = canonicalPlayerId(String(input.playerId ?? ""), twoWayRule(league.settings));
    const [p] = await tx.select({ id: players.id, name: players.name }).from(players).where(eq(players.id, playerId));
    if (!p) throw err("not_found", "That player was not found");
    const [onTeam] = await tx.select({ id: hostedRosters.id }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.playerId, playerId))).limit(1);
    if (onTeam) throw err("invalid", `${p.name ?? "He"} is on a team. Waiver dates are for players no team holds.`);
    const own = (await playersOnWaivers(tx, withoutWaiverOverride(league, cur, playerId), nowMs)).get(playerId) ?? null;
    const bad = waiverOverrideProblem(input, nowMs, own);
    if (bad) throw err("bad_request", bad);
    const until = input.clear === true ? null : new Date(Date.parse(String(input.until))).toISOString();
    const entry: WaiverDateOverride = { playerId, name: p.name ?? playerId, until, was: own != null ? new Date(own).toISOString() : null, reason: String(input.reason).trim(), by: actorUserId, at: new Date(nowMs).toISOString() };
    await audit(tx, leagueId, actorUserId, "waiver_date_set", { playerId, name: entry.name, change: waiverOverrideChange(entry), until, was: entry.was, reason: entry.reason });
    return { next: { ...cur, waivers: { ...(cur.waivers ?? {}), [playerId]: entry } }, out: entry };
  });
  const league = (await leagueById(db, leagueId))!;
  await redateClaimsOn(db, league, entry.playerId, nowMs);
  await announce(db, leagueId, `${waiverOverrideNote(entry)}.${claimsLine(await pendingClaimCount(db, leagueId, entry.playerId), entry.until)}`);
  return entry;
}

/** Undo a waiver date: the player goes back to what the league's own rules say, and the claims on him move with him. */
export async function clearWaiverOverride(db: HostedDb, leagueId: string, actorUserId: string, playerId: string, nowMs = clockNow()): Promise<{ cleared: string }> {
  const entry = await updateOverrides(db, leagueId, async (tx, _league, cur) => {
    const entry = cur.waivers?.[playerId];
    if (!entry) throw err("not_found", "That player has no waiver date. A restored backup can take one with it.");
    const { [playerId]: _gone, ...rest } = cur.waivers ?? {};
    await audit(tx, leagueId, actorUserId, "waiver_date_undone", { playerId, name: entry.name, change: waiverOverrideChange(entry), reason: entry.reason });
    return { next: { ...cur, waivers: rest }, out: entry };
  });
  const league = (await leagueById(db, leagueId))!;
  const own = (await playersOnWaivers(db, league, nowMs)).get(playerId) ?? null;
  await redateClaimsOn(db, league, playerId, nowMs);
  await announce(db, leagueId, `The commissioner undid the waiver date on ${entry.name}. He is ${waiverWasWords(own != null ? new Date(own).toISOString() : null)}, by the league's own rules.`);
  return { cleared: playerId };
}

/** One player's waiver status for the tool once it is picked: as it reads now, and whether a team holds him. */
export async function waiverDateStatus(db: HostedDb, league: League, playerIdIn: string, nowMs = clockNow()) {
  const playerId = canonicalPlayerId(String(playerIdIn ?? ""), twoWayRule(league.settings));
  const [onTeam] = await db.select({ id: hostedRosters.id }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, playerId))).limit(1);
  const until = (await playersOnWaivers(db, league, nowMs)).get(playerId) ?? null;
  const now = until != null ? new Date(until).toISOString() : null;
  return { playerId, onTeam: !!onTeam, until: now, status: onTeam ? "On a team" : waiverWasWords(now).replace(/^./, (c) => c.toUpperCase()), set: commishOverrides(league.settings).waivers?.[playerId] != null, claims: await pendingClaimCount(db, league.id, playerId) };
}

/** The tool's list: every waiver date that can still change a player's status. */
function waiverDateRows(league: League, nowMs: number) {
  return liveWaiverOverrides(league.settings, nowMs).sort((a, b) => a.name.localeCompare(b.name))
    .map((o) => ({ playerId: o.playerId, name: o.name, until: o.until, reason: o.reason, at: o.at, change: waiverOverrideChange(o), was: waiverWasWords(o.was) }));
}

// ── Move Counts ───────────────────────────────────────────

export interface MoveCountInput { franchiseId: string; counter: MoveCounter; window: MoveWindow; amount: number; reason: string }

/** Move Counts: a plus or minus on what one team has used of one limited count, this scoring period or this season. */
export async function addMoveCountAdjustment(db: HostedDb, leagueId: string, actorUserId: string, input: MoveCountInput, nowMs = clockNow()): Promise<MoveCountAdjustment> {
  const { entry, note } = await updateOverrides(db, leagueId, async (tx, league, cur) => {
    const no = moveCountsRefused(league);
    if (no) throw err("invalid", no);
    const [team] = await tx.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(and(eq(hostedFranchises.id, String(input.franchiseId ?? "")), eq(hostedFranchises.leagueId, leagueId)));
    if (!team) throw err("not_found", "That team is not in this league");
    const counts = await moveCountsFor(tx, league, team.id, nowMs);
    const row = counts.find((c) => c.counter === input.counter && c.window === input.window) ?? null;
    const bad = moveCountProblem(input, moveCounterOptions(league.settings), row?.used ?? null);
    if (bad) throw err("bad_request", bad);
    const entry: MoveCountAdjustment = { id: randomUUID(), franchiseId: team.id, teamName: team.name, counter: row!.counter, window: row!.window, period: row!.period, amount: Number(input.amount), reason: String(input.reason).trim(), by: actorUserId, at: new Date(nowMs).toISOString() };
    const thisPeriod = thisPeriodPhrase(periodOf(league.settings));
    await audit(tx, leagueId, actorUserId, "move_count_adjusted", { id: entry.id, franchiseId: team.id, franchiseName: team.name, counter: entry.counter, window: entry.window, period: entry.period, amount: entry.amount, change: moveCountChange(entry, thisPeriod), was: row!.used, reason: entry.reason });
    return { next: { ...cur, moveCounts: [...(cur.moveCounts ?? []), entry] }, out: { entry, note: moveCountNote(entry, thisPeriod) } };
  });
  await announce(db, leagueId, `${note}.`);
  return entry;
}

/** Undo a Move Counts change: the count reads what the moves made again. */
export async function undoMoveCountAdjustment(db: HostedDb, leagueId: string, actorUserId: string, id: string): Promise<{ undone: string }> {
  const line = await updateOverrides(db, leagueId, async (tx, league, cur) => {
    const entry = (cur.moveCounts ?? []).find((m) => m.id === id);
    if (!entry) throw err("not_found", "That change is gone. A restored backup can take one with it.");
    const change = moveCountChange(entry, thisPeriodPhrase(periodOf(league.settings)));
    await audit(tx, leagueId, actorUserId, "move_count_undone", { id, franchiseId: entry.franchiseId, change, reason: entry.reason });
    return { next: { ...cur, moveCounts: (cur.moveCounts ?? []).filter((m) => m.id !== id) }, out: `The commissioner undid a change to move counts: ${change}.` };
  });
  await announce(db, leagueId, line);
  return { undone: id };
}

/** One team's limited counts for the tool, as the limits read them now. */
export async function teamMoveCounts(db: HostedDb, league: League & { mode?: string | null }, franchiseId: string, nowMs = clockNow()) {
  const no = moveCountsRefused(league);
  if (no) return { refused: no, counts: [] };
  const [team] = await db.select({ id: hostedFranchises.id }).from(hostedFranchises).where(and(eq(hostedFranchises.id, franchiseId), eq(hostedFranchises.leagueId, league.id)));
  if (!team) throw err("not_found", "That team is not in this league");
  return { refused: null, counts: await moveCountsFor(db, league, franchiseId, nowMs) };
}

/** The tool's list: the changes still counting, this scoring period's and this season's, newest first. */
async function moveCountRows(db: HostedDb, league: League & { mode?: string | null }, nowMs: number) {
  const list = commishOverrides(league.settings).moveCounts ?? [];
  if (!list.length) return [];
  const { week } = limitWindows(league, nowMs);
  const thisPeriod = thisPeriodPhrase(periodOf(league.settings));
  return list.filter((m) => (m.window === "week" ? m.period === week.from : m.period === String(league.seasonYear))).reverse()
    .map((m) => ({ id: m.id, franchiseId: m.franchiseId, at: m.at, reason: m.reason, change: moveCountChange(m, thisPeriod) }));
}

/** Everything the league's overrides read: the tool's choices, and the decisions every member may see. */
export async function overridesView(db: HostedDb, league: League) {
  const format = formatOf(league.settings);
  const teams: { id: string; name: string }[] = await teamNamesOf(db, league.id);
  const nameOf = (id: string) => teams.find((t) => t.id === id)?.name;
  const o = commishOverrides(league.settings);
  const cols = await matchupColumns(db);
  const refused = adjustmentsRefused(league);
  const finals: any[] = refused || !isH2H(format) ? [] : await db.select(cols).from(hostedMatchups).where(and(await matchupScope(db, league), eq(hostedMatchups.status, "final"), isNotNull(hostedMatchups.franchiseB))).orderBy(asc(hostedMatchups.week));
  return {
    adjust: {
      refused,
      fields: adjustmentFields(format),
      categories: adjustsCategories(format) && Array.isArray(league.settings?.scoring?.categories) ? league.settings.scoring.categories.map(String) : [],
      season: Number(league.seasonYear),
      whole: format === "h2h_categories",
      // A final regular-season game without an adjustment can take one (addMatchupAdjustment makes the same checks).
      matchups: finals.filter((m) => m.playoffRound == null && !matchupAdjustmentFor(league.settings, league.seasonYear, m)).map((m) => ({
        id: m.id, week: Number(m.week), a: nameOf(m.franchiseA) ?? "Team", b: nameOf(m.franchiseB) ?? "Team",
        scoreA: m.result?.kind === "h2h_points" ? m.result.a : m.result?.wins ?? null, scoreB: m.result?.kind === "h2h_points" ? m.result.b : m.result?.losses ?? null,
      })),
    },
    adjustments: [...o.adjustments].reverse().map((a) => ({ id: a.id, kind: a.kind, season: a.season, at: a.at, reason: a.reason, change: adjustmentChange(a, nameOf) })),
    // The finished seasons a champion can be set for, newest first; the tool reads one at a time (podiumChoices).
    podium: { refused: overridesRefused(league), seasons: await archivedSeasons(db, league) },
    podiums: Object.values(o.podiums).sort((a, b) => b.season - a.season).map((p) => ({ season: p.season, at: p.at, reason: p.reason, change: podiumChange(p) })),
    players: await playerOverrideRows(db, league, Object.values(o.players)),
    positions: OVERRIDE_POSITIONS,
    waiverDates: { refused: overridesRefused(league), list: waiverDateRows(league, clockNow()), maxDays: WAIVER_DATE_MAX_DAYS },
    moveCounts: { refused: moveCountsRefused(league), options: moveCounterOptions(league.settings), list: await moveCountRows(db, league, clockNow()) },
  };
}

/** Each override beside what the player earned, so a real position and an override never read alike. */
async function playerOverrideRows(db: HostedDb, league: League, list: readonly PlayerOverride[]) {
  if (!list.length) return [];
  const earned = await earnedPositionsFor(db, league, list.map((p) => p.playerId));
  return [...list].sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ playerId: p.playerId, name: p.name, positions: p.positions, pool: p.pool, reason: p.reason, at: p.at, change: playerOverrideChange(p), earned: earned.get(p.playerId) ?? [] }));
}

async function archivedSeasons(db: HostedDb, league: League): Promise<number[]> {
  if (!(await tableExists(db, SEASON_ARCHIVE_TABLE))) return [];
  const skip = skippedSeasons(league);
  const rows = await db.select({ season: hostedSeasonArchive.season }).from(hostedSeasonArchive).where(eq(hostedSeasonArchive.leagueId, league.id)).orderBy(desc(hostedSeasonArchive.season));
  return rows.map((r) => Number(r.season)).filter((s: number) => !skip.includes(s));
}

const isH2H = (format: string) => format === "h2h_points" || format === "h2h_categories";
