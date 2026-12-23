/** Who hears about a claim or a trade: a team's managers, the commissioners, and the words that name the teams. */
import { and, eq, sql, inArray } from "drizzle-orm";
import type { TradeAsset } from "../../shared/models/hostedTransactions";
import { hostedFranchises, hostedNotifications } from "../../shared/models/hostedLeagues";
import { tradeUrl } from "@shared/hosted/transactions";
import { andList } from "@shared/words";
import { REVIEW_NOTICE_TYPES, type ReviewResolution, type TradeSideLabels } from "@shared/hosted/tradeNotices";
import { teamManagerIds } from "@shared/hosted/coManagers";
import type { HostedDb } from "./core/db";
import { playerNamesFor, assetLabeller } from "./transactions";
import { commissionerUserIds } from "./fun/gaps";
import { teamTag } from "./actingFranchise";
import { attachCoManagers } from "./teamManagers";
import { tradeNoticeFacts } from "./tradeNoticeFacts";
import { involvedFranchises } from "./tradeRows";

/** Enqueue an outbox notification for a franchise's manager (D3). An unclaimed
 *  team has no one to ping: the answer is false, and the caller decides who hears instead. */
export async function notifyFranchise(
  tx: HostedDb,
  leagueId: string,
  franchiseId: string,
  type: string,
  payload: Record<string, unknown>,
  nowMs: number,
) {
  const [franchise] = await tx.select().from(hostedFranchises).where(eq(hostedFranchises.id, franchiseId));
  if (!franchise?.userId) return false;
  // Trade engine plan 3.3: every trade notification links to the trade page.
  const url = payload.tradeId && !payload.url ? tradeUrl(leagueId, String(payload.tradeId)) : payload.url;
  // Multiple teams per manager: the payload names the team so a manager with two can tell them apart.
  const tag = await teamTag(tx, leagueId, franchise);
  // Claim notices name the players so the email, push and inbox copy can say who.
  const names = type.startsWith("waiver_") ? await playerNamesFor(tx, [payload.playerId as string, payload.dropPlayerId as string]).catch(() => ({} as Record<string, string>)) : {};
  const named = type.startsWith("waiver_") ? { playerName: names[payload.playerId as string] ?? null, dropPlayerName: payload.dropPlayerId ? names[payload.dropPlayerId as string] ?? null : null } : {};
  // Trade flow respec: a trade notice carries the deal, the reader's team and its times (tradeNoticeFacts).
  const facts = await tradeNoticeFacts(tx, leagueId, franchiseId, type, payload, nowMs);
  await tx.insert(hostedNotifications).values({
    userId: franchise.userId, leagueId, draftId: null, type, payload: { ...tag, ...named, ...facts, ...payload, ...(url ? { url } : {}) }, scheduledAt: new Date(nowMs),
  });
  return true;
}

/**
 * One outbox row per person who runs the league (WP6 6.1, 6.2): the commissioner and the co-commissioners hear
 * about a trade that needs a decision or cannot go through. `except` skips people already told as a team's manager.
 */
export async function notifyCommissioners(tx: HostedDb, league: { id: string; commissionerUserId: string | null; settings: unknown }, type: string, payload: Record<string, unknown>, nowMs: number, except: Set<string> = new Set()) {
  const url = payload.tradeId && !payload.url ? tradeUrl(league.id, String(payload.tradeId)) : payload.url;
  const facts = await tradeNoticeFacts(tx, league.id, null, type, payload, nowMs);
  for (const userId of commissionerUserIds(league)) {
    if (except.has(userId)) continue;
    await tx.insert(hostedNotifications).values({ userId, leagueId: league.id, draftId: null, type, payload: { ...facts, ...payload, forCommissioner: true, ...(url ? { url } : {}) }, scheduledAt: new Date(nowMs) });
  }
}

/** The managers of the teams in a deal, co-managers included, so a commissioner who also runs one of them hears once and does not decide it. */
export async function managerIdsOf(tx: HostedDb, franchiseIds: string[]): Promise<Set<string>> {
  if (!franchiseIds.length) return new Set();
  const rows = await attachCoManagers(tx, await tx.select({ id: hostedFranchises.id, leagueId: hostedFranchises.leagueId, userId: hostedFranchises.userId }).from(hostedFranchises).where(inArray(hostedFranchises.id, franchiseIds)));
  return new Set<string>(rows.flatMap((r) => teamManagerIds(r)));
}

/** "T1 and T2" for chat lines. */
export async function teamNames(tx: HostedDb, ids: string[]): Promise<string> {
  if (!ids.length) return "two teams";
  const rows = await tx.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(inArray(hostedFranchises.id, ids));
  const byId = new Map<string, string>(rows.map((r: { id: string; name: string }) => [r.id, r.name]));
  return andList(ids.map((id) => byId.get(id) ?? "A team"));
}

/** Each team in a deal and what it sends, with names (for chat lines, the Discord card and notice headlines). A drop is not sent anywhere. */
export async function tradeSides(tx: HostedDb, leagueId: string, assets: TradeAsset[]): Promise<TradeSideLabels[]> {
  const ids = involvedFranchises(assets);
  const rows = await tx.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(inArray(hostedFranchises.id, ids));
  const byId = new Map<string, string>(rows.map((r: { id: string; name: string }) => [r.id, r.name]));
  const label = await assetLabeller(tx, assets);
  return ids.map((id) => ({ id, team: byId.get(id) ?? "A team", sends: assets.filter((a) => a.from === id && a.kind !== "drop").map(label) }));
}

/**
 * T8: once a trade under review is decided, the notices that asked someone to vote, review or wait stand down.
 * One not sent yet never sends; one already in the inbox reads as closed (the renderers read payload.resolved).
 * One statement that merges `resolved` into each row's payload as it stands, so a key written beside it (the app
 * inbox's `readAt`, the sender's retry count) is never put back to an older copy.
 */
export async function resolveReviewNotices(tx: HostedDb, leagueId: string, tradeId: string, outcome: ReviewResolution) {
  await tx.update(hostedNotifications).set({
    payload: sql`coalesce(${hostedNotifications.payload}, '{}'::jsonb) || jsonb_build_object('resolved', ${outcome}::text)`,
    status: sql`case when ${hostedNotifications.status} = 'pending' then 'superseded' else ${hostedNotifications.status} end`,
  }).where(and(eq(hostedNotifications.leagueId, leagueId), inArray(hostedNotifications.type, [...REVIEW_NOTICE_TYPES]), sql`${hostedNotifications.payload}->>'tradeId' = ${tradeId}`));
}
