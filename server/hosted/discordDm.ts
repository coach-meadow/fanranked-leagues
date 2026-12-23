import { siteName, siteAddress } from "../../league-site/identity";
/**
 * Discord DMs from the notifications outbox (integration phase 1, Sep 21 2026).
 * Rides beside push in notifySender: every typed event a member already gets
 * by email and push also lands as a Discord DM once they link their account,
 * honoring the same per-event switches and quiet hours as push. Silent until
 * the Discord env vars and migration 0084 exist. Never throws into the outbox.
 */
import { discordForKind } from "@shared/hosted/discord";
import { discordText as md } from "@shared/hosted/discordChat";
import { clockNow } from "../lib/clock";
import { eq } from "drizzle-orm";
import { and, desc, inArray } from "drizzle-orm";
import { hostedLeagues, hostedDrafts, hostedDraftSelections, hostedDraftQueues } from "../../shared/models/hostedLeagues";
import { players } from "../../shared/models/players";
import { relTime, draftRoomUrl } from "../discord/draftFeed";
import type { HostedDb } from "./core/db";
import type { OutboxNotification } from "./notifySender";
import { renderPush } from "./pushChannel";
import { prefsOf, pushWanted } from "./fun/notifyPrefs";
import { discordConfig, createDmChannel, sendMessage, DiscordApiError } from "../discord/api";
import { linkForUser, rememberDmChannel } from "../discord/link";
import { guildConnection } from "../discord/guild";
import { button, linkButton, row, packCustomId, ButtonStyle } from "../discord/interactions";
import { teamNamesOf } from "./rows";

const SITE = (process.env.PUBLIC_SITE_URL || `${siteAddress()}`).replace(/\/$/, "");
const COLOR: Record<string, number> = { trade: 0xc2410c, waiver: 0x2563eb, draft: 0x7c3aed, lock: 0xb45309, recap: 0x1f6f5c, default: 0x1c3454 };

function colorFor(type: string): number {
  if (type.startsWith("trade")) return COLOR.trade;
  if (type.startsWith("waiver") || type === "watch_drop") return COLOR.waiver;
  if (type === "on_the_clock" || type === "clock_warning" || type.startsWith("draft") || type === "pick_made") return COLOR.draft;
  if (type === "lock_alert" || type === "lineup_reminder" || type === "legality_issue" || type === "pick_reminder") return COLOR.lock;
  if (type.endsWith("_recap")) return COLOR.recap;
  return COLOR.default;
}

/** Buttons a member can press from the DM (phase 2b): accept or decline an offer, vote on a deal, make today's pick. */
export function dmButtons(n: OutboxNotification, url: string): any[] {
  const p = n.payload ?? {};
  const open = linkButton(`Open on ${siteName()}`, url);
  if ((n.type === "trade_offered" || n.type === "trade_countered") && p.tradeId && !p.forCommissioner) return [row(button("Accept", packCustomId({ kind: "trade", action: "accept", id: String(p.tradeId) }), ButtonStyle.SUCCESS), button("Decline", packCustomId({ kind: "trade", action: "decline", id: String(p.tradeId) }), ButtonStyle.DANGER), button("Counter", packCustomId({ kind: "trade", action: "counter", id: String(p.tradeId) }), ButtonStyle.PRIMARY), open)];
  if (n.type === "trade_vote_open" && p.tradeId && !p.resolved) return [row(button("Approve", packCustomId({ kind: "trade", action: "approve", id: String(p.tradeId) }), ButtonStyle.SUCCESS), button("Veto", packCustomId({ kind: "trade", action: "veto", id: String(p.tradeId) }), ButtonStyle.DANGER), open)];
  return [row(open)];
}

/** The DM body: one embed with the push title and line, the league as footer, and the buttons for it. */
export function renderDm(n: OutboxNotification, leagueName: string | null) {
  const msg = renderPush(n);
  const url = /^https?:\/\//.test(msg.url) ? msg.url : `${SITE}${msg.url.startsWith("/") ? "" : "/"}${msg.url}`;
  return {
    embeds: [{ title: md(msg.title).slice(0, 240), description: md(msg.body).slice(0, 1800), url, color: colorFor(n.type), footer: leagueName ? { text: leagueName.slice(0, 100) } : undefined, timestamp: new Date(clockNow()).toISOString() }],
    components: dmButtons(n, url),
  };
}

/**
 * On the clock: the DM carries the last three picks, the top of the manager's queue and a
 * Pick button for the first name in it, so a slow-draft pick is one tap from the phone.
 */
export async function draftContext(db: HostedDb, n: OutboxNotification): Promise<{ fields: any[]; components: any[] } | null> {
  if (!n.draftId) return null;
  const [draft] = await (db as any).select({ id: hostedDrafts.id, leagueId: hostedDrafts.leagueId, currentPickNo: hostedDrafts.currentPickNo, currentPickDeadline: hostedDrafts.currentPickDeadline }).from(hostedDrafts).where(eq(hostedDrafts.id, n.draftId));
  if (!draft) return null;
  const fid = String(n.payload?.franchiseId ?? "");
  const sel = await (db as any).select({ pickNo: hostedDraftSelections.pickNo, franchiseId: hostedDraftSelections.franchiseId, playerId: hostedDraftSelections.playerId }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id)).orderBy(desc(hostedDraftSelections.pickNo));
  const taken = new Set<string>(sel.map((s: any) => s.playerId));
  const [q] = fid ? await (db as any).select({ queue: hostedDraftQueues.queue }).from(hostedDraftQueues).where(and(eq(hostedDraftQueues.draftId, draft.id), eq(hostedDraftQueues.franchiseId, fid))) : [null];
  const queue: string[] = ((q?.queue as string[]) ?? []).filter((id) => !taken.has(id)).slice(0, 3);
  const last = sel.slice(0, 3);
  const ids = [...new Set([...last.map((s: any) => s.playerId), ...queue])];
  const ps = ids.length ? await (db as any).select({ id: players.id, name: players.name, team: players.team, positions: players.positions }).from(players).where(inArray(players.id, ids)) : [];
  const pn = new Map<string, { name: string; line: string }>(ps.map((p: any) => [p.id, { name: p.name, line: `${p.name}${p.positions ? ` (${String(p.positions).split(",")[0]}${p.team ? `, ${p.team}` : ""})` : ""}` }]));
  const fr = await teamNamesOf(db, draft.leagueId);
  const tn = new Map<string, string>(fr.map((f: any) => [f.id, f.name]));
  const fields: any[] = [];
  const deadline = n.payload?.deadline ?? draft.currentPickDeadline;
  if (deadline) fields.push({ name: "Clock", value: `Due ${relTime(deadline)}`, inline: true });
  // "Pick 7:" not "7.": Discord renders "N." lines as an ordered list and renumbers them (a live check showed 7, 8, 9 for picks 7, 6, 5).
  fields.push({ name: "Last picks", value: last.length ? last.map((s: any) => `Pick ${s.pickNo}: ${md(tn.get(s.franchiseId) ?? "A team")} took ${md(pn.get(s.playerId)?.name ?? "a player")}`).join("\n") : "None yet. You open the draft.", inline: false });
  fields.push({ name: "Your queue", value: queue.length ? queue.map((id, i) => `${i + 1}. ${md(pn.get(id)?.line ?? "a player")}`).join("\n") : "Empty. Set one in the draft room, or pick by name with /pick.", inline: false });
  const top = queue[0] ? pn.get(queue[0]) : null;
  const url = draftRoomUrl(draft.id);
  const components = [row(...(top ? [button(`Pick ${top.name}`.slice(0, 80), packCustomId({ kind: "draft", action: "pick", id: draft.id, extra: queue[0] }), ButtonStyle.SUCCESS)] : []), linkButton("Open the draft room", url))];
  return { fields, components };
}

export interface DmResult { sent: boolean; reason?: "off" | "unlinked" | "closed" | "muted" | "error" }

/** Best-effort DM to the member the notification is for. */
export async function dmToUser(db: HostedDb, n: OutboxNotification, nowMs = clockNow()): Promise<DmResult> {
  if (!discordConfig()) return { sent: false, reason: "off" };
  // An @mention written in Discord already pinged the member there; a DM about it would be the same news twice.
  if (n.type === "chat_mention" && (n.payload as any)?.fromDiscord) return { sent: false, reason: "off" };
  const link = await linkForUser(db, n.userId);
  if (!link) return { sent: false, reason: "unlinked" };
  // A closed DM stays closed for a day, then we try once more in case they reopened it.
  if (link.dmClosedAt && nowMs - new Date(link.dmClosedAt).getTime() < 24 * 3600_000) return { sent: false, reason: "closed" };
  let leagueName: string | null = null;
  if (n.leagueId) {
    const [l] = await (db as any).select({ name: hostedLeagues.name, kind: hostedLeagues.kind, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, n.leagueId));
    if (l && !discordForKind(l.kind)) return { sent: false, reason: "off" };
    // Discord is per league: a notice DMs only when its league has a server connected.
    const conn = await guildConnection(db, n.leagueId).catch(() => null);
    if (!conn || conn.status !== "connected") return { sent: false, reason: "off" };
    if (l && !pushWanted(prefsOf(l.settings, n.userId, l.kind), n.type, nowMs)) return { sent: false, reason: "muted" };
    leagueName = l?.name ?? null;
  }
  try {
    let channelId = link.dmChannelId;
    if (!channelId) {
      channelId = (await createDmChannel(link.discordUserId)).id;
      await rememberDmChannel(db, n.userId, channelId, false);
    }
    const payload: any = renderDm(n, leagueName);
    if ((n.type === "on_the_clock" || n.type === "clock_warning") && n.draftId) {
      const c = await draftContext(db, n).catch(() => null);
      if (c) { payload.embeds[0].fields = c.fields; payload.components = c.components; }
    }
    await sendMessage(channelId, payload);
    return { sent: true };
  } catch (e: any) {
    // 50007 = cannot send messages to this user (DMs closed or bot blocked); 404/403 on the channel = start over next time.
    if (e instanceof DiscordApiError && (e.code === 50007 || e.gone)) {
      await rememberDmChannel(db, n.userId, e.code === 50007 ? link.dmChannelId : null, e.code === 50007);
      return { sent: false, reason: "closed" };
    }
    console.warn("[discord-dm] failed:", e?.message ?? e);
    return { sent: false, reason: "error" };
  }
}
