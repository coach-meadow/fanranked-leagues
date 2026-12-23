/**
 * The three updates a league's Discord gets as a card with no chat line behind it: a team's trade block,
 * a trade waiting on the commissioner, and the league's rules. With chat channels mirrored, the site's feed channel of
 * the same name (trade-block, commissioner, rules) shows the same update as a FanRanked line, so the two sides match.
 *
 * The line is written only for a league whose server is connected and posting: a league with no server reads exactly
 * as it did. The wording is shared/hosted/chatChannels.ts (each line names its own feed); the cards stay in ./discord.
 * This sits apart from ./discord because the line goes through postSystemMessage, which itself imports ./discord.
 */
import { eq } from "drizzle-orm";
import { rulesLine, tradeBlockLine, tradeReviewLine } from "@shared/hosted/chatChannels";
import { discordForKind, discordPostingOn } from "@shared/hosted/discord";
import { rulesSummary } from "@shared/hosted/rulesSummary";
import { hostedLeagues } from "@shared/models/hostedLeagues";
import { guildConnection } from "../discord/guild";
import { postRulesCard, postTradeBlockCard, tradeBlockNames, type DiscordResult } from "./discord";
import type { HostedDb } from "./core/db";
import { postSystemMessage } from "./fun/onboarding";

/** Whether this league's updates go to a Discord server right now: a full-season league, a connected server, posting on. */
export async function leaguePostsToDiscord(db: HostedDb, leagueId: string): Promise<boolean> {
  const [league] = await (db as any).select({ kind: hostedLeagues.kind, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  if (!league || !discordForKind(league.kind) || !discordPostingOn(league.settings)) return false;
  const conn = await guildConnection(db, leagueId).catch(() => null);
  return !!conn && conn.status === "connected";
}

async function feedLine(db: HostedDb, leagueId: string, line: string): Promise<boolean> {
  if (!(await leaguePostsToDiscord(db, leagueId).catch(() => false))) return false;
  await postSystemMessage(db, leagueId, line, { discord: false });
  return true;
}

/** A team changed its trade block: the line in the site's trade-block channel, then the card in the server's. One line a change; the card is edited in place. */
export async function postTradeBlockUpdate(db: HostedDb, leagueId: string, block: { franchiseId: string; team: string; players: string[]; wants?: string | null; note?: string | null }): Promise<DiscordResult> {
  await feedLine(db, leagueId, tradeBlockLine({ team: block.team, players: await tradeBlockNames(db, block.players), wants: block.wants })).catch((e: any) => console.warn("[discord-feeds] trade block line not written:", e?.message ?? e));
  return postTradeBlockCard(db, leagueId, block);
}

/**
 * A trade is waiting on the commissioner: the line in the site's commissioners' channel. Awaited by the caller inside
 * its transaction, so the line is saved with the trade's new state; the card itself is posted by the caller as before.
 */
export async function tradeReviewFeedLine(db: HostedDb, leagueId: string, sides: readonly { team: string; sends: readonly string[] }[]): Promise<boolean> {
  return feedLine(db, leagueId, tradeReviewLine(sides));
}

/** The league's rules were set or changed: the line in the site's rules channel, then the card in the server's. */
export async function postRulesUpdate(db: HostedDb, league: { id: string; name: string; settings: any; leagueType?: string | null; teamCount?: number | null }): Promise<DiscordResult> {
  const rules = rulesSummary(league.settings, { leagueType: league.leagueType ?? null, teamCount: league.teamCount ?? null });
  if (rules.length) await feedLine(db, league.id, rulesLine(rules)).catch((e: any) => console.warn("[discord-feeds] rules line not written:", e?.message ?? e));
  return postRulesCard(db, league);
}
