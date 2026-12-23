/**
 * Rivalry: on a rival's team, the signed-in manager's all-time
 * record against that team, their playoff record, the last meeting, and how many trades the two have made together.
 * Every season the league has, imported ones included, the same finals the all-time record book reads. Trades are a
 * count and a date only, never won or lost.
 */
import { and, eq } from "drizzle-orm";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import type { HostedDb } from "./core/db";
import { matchupColumns } from "./seasonEngine";
import { importedFinals } from "./seasonHistoryRead";
import { readTradeSummary } from "./tradeHistory";
import { pairRecords, finalSeason, finalOrder, winnerOf, type PairFinal, type PairMeeting } from "@shared/hosted/recordBook";
import type { WLT } from "@shared/hosted/scheduleCompare";

export interface TradesTogether { count: number; lastAt: string | null }

/** Trades both teams were part of, from the League History trade summary's sides (owners mapped to franchises). */
export function tradesTogether(summary: { owners: Record<string, { franchiseId: string | null }>; trades: { at: string; sides: { owner: string }[] }[] }, me: string, them: string): TradesTogether {
  const fid = (owner: string) => summary.owners[owner]?.franchiseId ?? null;
  const shared = summary.trades.filter((t) => { const teams = new Set(t.sides.map((s) => fid(s.owner))); return teams.has(me) && teams.has(them); });
  const lastAt = shared.map((t) => t.at).sort().pop() ?? null;
  return { count: shared.length, lastAt };
}

/** `me`'s record against `them` (recordBook pairRecords): every meeting, playoff meetings again, the first season they met and the last meeting. */
export interface RivalryRecord { all: WLT; playoff: WLT; meetings: number; firstSeason: number | null; last: (PairMeeting & { kind: "h2h_points" | "h2h_categories" }) | null }
export interface Rivalry { record: RivalryRecord | null; trades: TradesTogether | null }

/** The pair's record from finals in either direction. A consolation bracket game counts for neither side. */
export function rivalryRecord(finals: (PairFinal & { playoffRound?: number | null; bracket?: string | null })[], me: string, them: string): RivalryRecord | null {
  const pair = finals
    .filter((m) => m.bracket !== "consolation" && ((m.franchiseA === me && m.franchiseB === them) || (m.franchiseA === them && m.franchiseB === me)))
    .map((m) => ({ ...m, playoff: m.playoffRound != null }));
  const r = pairRecords(pair, me, null, () => "").find((x) => x.opp === them);
  if (!r) return null;
  // The last counted final, for whether its scores are points or categories won.
  const lastFinal = [...pair].sort(finalOrder).filter((m) => m.result && m.result.kind !== "bye" && winnerOf(m.result)).pop();
  return {
    all: r.all, playoff: r.playoff, meetings: r.meetings.length, firstSeason: r.meetings[0]?.season ?? null,
    last: r.last ? { ...r.last, kind: lastFinal?.result?.kind === "h2h_points" ? "h2h_points" : "h2h_categories" } : null,
  };
}

export async function rivalry(db: HostedDb, league: any, me: string, them: string): Promise<Rivalry> {
  const own: any[] = await (db as any).select(await matchupColumns(db)).from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.status, "final")));
  const imported = await importedFinals(db, league, { keepStats: [] }).catch(() => ({ rows: [] as any[], names: new Map<string, string>() }));
  // The league's own unstamped rows are this season's (matchupScope).
  const finals = [...own, ...imported.rows].map((m: any) => ({ ...m, season: finalSeason(m, league.seasonYear) }));
  // The trade summary the League History page keeps warm; a cold league answers without trades rather than waiting on a build.
  const read = await readTradeSummary(db, league, { waitMs: 0 }).catch(() => null);
  return { record: rivalryRecord(finals, me, them), trades: read?.kind === "ready" ? tradesTogether(read.summary as any, me, them) : null };
}
