/**
 * The trade block (plan 2.3), as one writer the site route and the Discord
 * /block flow share. A team's entry lives in
 * settings.tradeBlock[franchiseId]; only players the team actually rosters
 * stay on it; every write is audited and mirrored to #trade-block.
 */
import { eq } from "drizzle-orm";
import { hostedLeagues, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { normalizeTradeBlock, validateTradeBlock, type TradeBlockEntry } from "../../shared/hosted/trades";
import { bestBallLeagueOn, BEST_BALL_MOVES_CLOSED } from "../../shared/hosted/bestBallLeague";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { assertChatClean } from "./chatSafetyError";
import { discordInBackground } from "./discord";
import { postTradeBlockUpdate } from "./discordFeeds";
import { assertTeamLockAllows } from "./legality";
import { leagueSettingsOf, teamPlayerIdsOf } from "./rows";

/**
 * A block's wants and note reach every manager (the trade block, the #trade-block card), so the league chat's word filter
 * refuses them the same way: 422 chat_refused (chatSafetyError.ts, App Review Guideline 1.2). Each field on its own; empty
 * passes. Swearing and trash talk still go through.
 */
function assertBlockWordsClean(words: { wants?: unknown; note?: unknown }): void {
  assertChatClean(String(words.wants ?? ""));
  assertChatClean(String(words.note ?? ""));
}

/**
 * The entry a manager's block write asks for (the website's PUT .../trade-block and the app's), or the refusal: a best
 * ball league never trades, so there is no block to put players on (TRADE-1); a malformed body is a bad request.
 */
export function tradeBlockEntryFrom(league: { settings: any }, body: unknown, nowIso: string): TradeBlockEntry {
  if (bestBallLeagueOn(league.settings)) throw new DraftEngineError("not_allowed", BEST_BALL_MOVES_CLOSED);
  const bad = validateTradeBlock(body ?? {});
  if (bad) throw new DraftEngineError("bad_request", bad);
  const entry = normalizeTradeBlock(body, nowIso);
  assertBlockWordsClean(entry);
  return entry;
}

export function blockOf(settings: any, franchiseId: string): TradeBlockEntry {
  return normalizeTradeBlock(settings?.tradeBlock?.[franchiseId] ?? {}, settings?.tradeBlock?.[franchiseId]?.updatedAt ?? new Date(0).toISOString());
}

/** Replace a team's block. Players not on the team's roster are dropped. The word filter runs first, for every writer. */
export async function writeTradeBlock(db: HostedDb, league: { id: string; settings: any }, mine: { id: string; name: string }, actorUserId: string, entry: TradeBlockEntry): Promise<TradeBlockEntry> {
  assertBlockWordsClean(entry);
  const owned = new Set((await teamPlayerIdsOf(db, league.id, mine.id)).map((r: any) => r.playerId));
  const next: TradeBlockEntry = { ...entry, players: entry.players.filter((p) => owned.has(p)) };
  const fresh: any = await leagueSettingsOf(db, league.id);
  const settings = { ...((fresh?.settings ?? league.settings) as any), tradeBlock: { ...(((fresh?.settings ?? league.settings) as any)?.tradeBlock ?? {}), [mine.id]: next } };
  await (db as any).update(hostedLeagues).set({ settings }).where(eq(hostedLeagues.id, league.id));
  await (db as any).insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "trade_block_set", payload: { franchiseId: mine.id, ...next } });
  discordInBackground(postTradeBlockUpdate(db, league.id, { franchiseId: mine.id, team: mine.name, players: next.players, wants: next.wants || null, note: next.note || null }));
  return next;
}

export interface BlockChange { add?: string[]; remove?: string[]; wants?: string; note?: string; clear?: boolean }

/**
 * Apply a change from Discord (add or remove names, set wants, clear) on top of what the team has. The words it brings
 * meet the word filter before anything is read; the handler answers the refusal's line (discord/handlers.ts errorLine).
 */
export async function changeTradeBlock(db: HostedDb, league: { id: string; settings: any }, mine: { id: string; name: string }, actorUserId: string, change: BlockChange): Promise<TradeBlockEntry> {
  assertBlockWordsClean(change);
  // A locked team's block is paused, as the website's trade-block route is at the router.
  await assertTeamLockAllows(db, league.id, mine, actorUserId, `/api/hosted/leagues/${league.id}/trade-block`, change);
  const fresh: any = await leagueSettingsOf(db, league.id);
  const cur = blockOf(fresh?.settings ?? league.settings, mine.id);
  const players = change.clear ? [] : Array.from(new Set([...cur.players.filter((p) => !(change.remove ?? []).includes(p)), ...(change.add ?? [])]));
  const entry = normalizeTradeBlock({ players: players.slice(0, 40), wants: change.clear ? "" : change.wants ?? cur.wants, note: change.clear ? "" : change.note ?? cur.note }, new Date().toISOString());
  return writeTradeBlock(db, { id: league.id, settings: fresh?.settings ?? league.settings }, mine, actorUserId, entry);
}
