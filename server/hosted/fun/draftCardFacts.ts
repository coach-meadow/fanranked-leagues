/**
 * The player profile inside a draft.
 * Before a draft's rosters exist, "who owns him" lives in hosted_draft_selections, so the card reads
 * the league's latest draft: whether it is still running, which team drafted him and at which pick,
 * his IL and Prospect tags (the same ones the room's pool rows carry), and his next postseason game
 * with the round, the opponent and the opposing probable.
 */
import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import { notSeededDraft } from "../leagueScope";
import { hostedDrafts, hostedDraftSelections, hostedFranchises } from "../../../shared/models/hostedLeagues";
import { players } from "../../../shared/models/players";
import { draftPoolTags, poolRowTags, type DraftPoolTag } from "../draftPoolTags";
import type { PlayerStatus } from "../availability";
import type { HostedDb } from "../core/db";
import { tableExists } from "../schemaProbe";
import { teamIdFor, abbrevFor } from "./mlbTeams";
import type { ScheduleGame } from "./daySchedule";
import { hostedDaySchedule } from "../../../shared/models/hostedFun";

export interface DraftPick { franchiseId: string; franchiseName: string; round: number; slotInRound: number; pickNo: number; madeBy: string }
export interface DraftSeriesGame { round: string | null; date: string; home: boolean; opp: string; start: string | null; probable: string | null }
export interface DraftCardFacts {
  draftId: string;
  status: string;
  /**
   * True while the draft holds roster moves: a Playoff Draft or Long Ball draft until it completes (their rosters
   * fill from the picks), any other league's draft only while it is active or paused (a dynasty league with a
   * rookie draft on the calendar still adds free agents). The card then shows Queue and Draft, never Add, Drop or Trade.
   */
  inProgress: boolean;
  /** Every team that drafted him here (one unless the league allows copies), in pick order. */
  picks: DraftPick[];
  tags: DraftPoolTag;
  /** His club's next postseason game (or next game of any kind when no postseason game is on the books). */
  nextGame: DraftSeriesGame | null;
}

const ROUND_WORDS: Record<string, string> = { WC: "Wild Card", DS: "Division Series", LCS: "League Championship Series", WS: "World Series" };
/** "Wild Card", "Division Series"; null for a regular-season game. Pure. */
export const roundWords = (round: string | null | undefined): string | null => (round ? ROUND_WORDS[round] ?? null : null);

/** Whether a draft in this status holds the league's roster moves. Pure. */
export function holdsMoves(kind: string | null | undefined, status: string): boolean {
  if (status === "complete") return false;
  if (kind === "playoff_draft" || kind === "long_ball") return true;
  return status === "active" || status === "paused";
}

/** The pick in draft notation, 2.03 for round 2 slot 3 (shared/hosted/pickLabel.ts). */
export { pickLabel } from "../../../shared/hosted/pickLabel";

/** The next game for his club from the schedule rows, postseason first. Pure; `rows` need not be sorted. */
export function nextGameFor(rows: ScheduleGame[], teamId: number | null, probNames: Map<string, string>): DraftSeriesGame | null {
  if (teamId == null) return null;
  const mine = rows.filter((g) => (g.homeTeamId === teamId || g.awayTeamId === teamId) && !/final|cancel|postpon/i.test(String(g.status ?? "")));
  const t = (g: ScheduleGame) => (g.startUtc ? new Date(g.startUtc).getTime() : Date.parse(`${g.gameDate}T23:59:00Z`));
  mine.sort((a, b) => t(a) - t(b));
  const g = mine.find((x) => x.seriesRound) ?? mine[0];
  if (!g) return null;
  const home = g.homeTeamId === teamId;
  const oppProb = home ? g.awayProbableMlbam : g.homeProbableMlbam;
  return {
    round: g.seriesRound ?? null, date: g.gameDate, home,
    opp: (home ? g.awayAbbrev ?? abbrevFor(g.awayTeamId) : g.homeAbbrev ?? abbrevFor(g.homeTeamId)) ?? "",
    start: g.startUtc ? new Date(g.startUtc).toISOString() : null,
    probable: oppProb != null ? probNames.get(String(oppProb)) ?? null : null,
  };
}

/**
 * The draft facts for one player in one league, or null when the league has no draft. `today` is the ET date
 * the schedule scan starts from; `live` passes the 40-man feed through (null skips it, as in tests).
 */
export async function draftCardFacts(db: HostedDb, league: { id: string; kind?: string | null }, playerId: string, today: string, opts: { live?: Map<number, PlayerStatus> | null } = {}): Promise<DraftCardFacts | null> {
  const [draft] = await (db as any).select({ id: hostedDrafts.id, status: hostedDrafts.status }).from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, league.id), notSeededDraft(hostedDrafts.poolFilter))).orderBy(desc(hostedDrafts.createdAt)).limit(1);
  if (!draft) return null;
  const [sel, tags, pRow] = await Promise.all([
    (db as any).select({ franchiseId: hostedDraftSelections.franchiseId, round: hostedDraftSelections.round, slotInRound: hostedDraftSelections.slotInRound, pickNo: hostedDraftSelections.pickNo, madeBy: hostedDraftSelections.madeBy, name: hostedFranchises.name })
      .from(hostedDraftSelections).leftJoin(hostedFranchises, eq(hostedFranchises.id, hostedDraftSelections.franchiseId))
      .where(and(eq(hostedDraftSelections.draftId, draft.id), eq(hostedDraftSelections.playerId, playerId))).orderBy(asc(hostedDraftSelections.pickNo)),
    draftPoolTags(db, [playerId], opts.live !== undefined ? { live: opts.live } : {}).catch(() => new Map<string, DraftPoolTag>()),
    (db as any).select({ team: players.team }).from(players).where(eq(players.id, playerId)).then((r: any[]) => r[0] ?? null),
  ]);
  let nextGame: DraftSeriesGame | null = null;
  const teamId = pRow?.team ? teamIdFor(String(pRow.team)) : null;
  if (teamId != null && await tableExists(db, "hosted_day_schedule")) {
    const rows: ScheduleGame[] = await (db as any).select().from(hostedDaySchedule).where(gte(hostedDaySchedule.gameDate, today)).catch(() => []);
    const mine = rows.filter((g) => g.homeTeamId === teamId || g.awayTeamId === teamId);
    const probIds = Array.from(new Set(mine.flatMap((g) => [g.homeProbableMlbam, g.awayProbableMlbam]).filter((v) => v != null).map(String)));
    const probNames = new Map<string, string>();
    if (probIds.length) for (const r of await (db as any).select({ mlbamId: players.mlbamId, name: players.name }).from(players).where(inArray(players.mlbamId, probIds)).catch(() => [])) if (r.mlbamId) probNames.set(String(r.mlbamId), r.name);
    nextGame = nextGameFor(mine, teamId, probNames);
  }
  return {
    draftId: String(draft.id),
    status: String(draft.status),
    inProgress: holdsMoves(league.kind, String(draft.status)),
    picks: (sel as any[]).map((s) => ({ franchiseId: String(s.franchiseId), franchiseName: s.name ?? "A team", round: Number(s.round), slotInRound: Number(s.slotInRound), pickNo: Number(s.pickNo), madeBy: String(s.madeBy ?? "user") })),
    tags: poolRowTags(tags, playerId),
    nextGame,
  };
}
