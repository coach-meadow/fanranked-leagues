import { siteName } from "../../league-site/identity";
/**
 * Admin test offer. A FanRanked admin who runs a team in a league sends themselves a real,
 * incoming offer from an UNCLAIMED team: the unclaimed team gives its most valuable player and asks for the
 * admin's player closest to him in this league's dollars. It goes through proposeTrade like any offer (window,
 * legality, notifications), so the admin sees exactly what a manager sees. Nobody else is notified: the
 * proposing team has no manager.
 */
import { and, eq } from "drizzle-orm";
import { hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { offerExpiresAtMs } from "../../shared/hosted/transactions";
import { clockNow } from "../lib/clock";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { proposeTrade, TEST_OFFER_ACTION } from "./transactionEngine";
import { valuesFor } from "./playerValues";

export interface ValuedId { playerId: string; dollars: number | null }

/** Pure: the unclaimed team's most valuable player, and the admin's player closest to him in dollars. */
export function pickTestOfferPlayers(from: ValuedId[], to: ValuedId[]): { give: string; get: string } | null {
  const priced = (xs: ValuedId[]) => xs.filter((x) => x.dollars != null && Number.isFinite(Number(x.dollars)));
  const fromP = priced(from).sort((a, b) => Number(b.dollars) - Number(a.dollars));
  const toP = priced(to);
  const give = fromP[0] ?? from[0];
  if (!give || to.length === 0) return null;
  const target = Number(give.dollars ?? 0);
  const get = (toP.length ? toP : to).slice().sort((a, b) => Math.abs(Number(a.dollars ?? 0) - target) - Math.abs(Number(b.dollars ?? 0) - target))[0];
  return get ? { give: give.playerId, get: get.playerId } : null;
}

export async function sendTestOffer(db: HostedDb, league: { id: string; settings: any; seasonYear?: number }, adminUserId: string, fromFranchiseId: string) {
  const teams = await (db as any).select({ id: hostedFranchises.id, userId: hostedFranchises.userId, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const from = teams.find((t: any) => t.id === fromFranchiseId);
  if (!from) throw new DraftEngineError("not_found", "That team is not in this league");
  if (from.userId) throw new DraftEngineError("not_allowed", "A test offer can only come from an unclaimed team, so no real manager is involved");
  const mine = teams.find((t: any) => t.userId === adminUserId);
  if (!mine) throw new DraftEngineError("not_allowed", "You need a team in this league to receive a test offer");
  const rows = await (db as any).select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId }).from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, league.id)));
  const ids = rows.filter((r: any) => r.franchiseId === from.id || r.franchiseId === mine.id).map((r: any) => r.playerId);
  const vals = await valuesFor(league, ids).catch(() => ({} as Record<string, any>));
  const priced = (fid: string): ValuedId[] => rows.filter((r: any) => r.franchiseId === fid).map((r: any) => ({ playerId: r.playerId, dollars: vals[r.playerId]?.dollars ?? null }));
  const pick = pickTestOfferPlayers(priced(from.id), priced(mine.id));
  if (!pick) throw new DraftEngineError("bad_trade", "Both teams need players on their rosters for a test offer");
  const now = clockNow();
  // The offer and its test marker are written together, so there is never a moment it could be accepted as real.
  const trade = await (db as any).transaction(async (tx: any) => {
  const t = await proposeTrade(tx, {
    leagueId: league.id,
    proposerFranchiseId: from.id,
    assets: [
      { kind: "player", from: from.id, to: mine.id, playerId: pick.give },
      { kind: "player", from: mine.id, to: from.id, playerId: pick.get },
    ] as any,
    note: `Test offer from ${siteName()} so you can see how an incoming offer looks. It cannot be accepted or countered; reject it to clear it.`,
    expiresAtMs: offerExpiresAtMs(league.settings, now),
    nowMs: now,
  } as any);
  await tx.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: adminUserId, action: TEST_OFFER_ACTION, payload: { tradeId: (t as any).id, from: from.id, to: mine.id, ...pick } });
  return t;
  });
  return { ok: true, tradeId: (trade as any).id, from: from.name, to: mine.name };
}
