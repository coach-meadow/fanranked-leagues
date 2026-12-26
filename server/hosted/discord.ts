import { siteName, siteAddress } from "../../league-site/identity";
/**
 * Discord posting (dynasty build plan 7.3). A league that stores a webhook
 * gets its system chat lines, trades, waiver results, board threads and
 * (optionally) chat mirrored into its Discord channel as embeds with action
 * links back to the right screen. Posting never blocks the request that
 * caused it and never throws into callers; the last result per league is
 * kept in memory for the settings panel.
 */
import { eq, inArray } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { players } from "../../shared/models/players";
import { users } from "../../shared/models/auth";
import type { HostedDb } from "./core/db";
import { discordPostingOn, discordChatOn, resolveDiscordSettings, buildPayload, classifyLine, eventFor, leagueLink, maskWebhook, discordForKind, type DiscordPost, type DiscordKind, type DiscordField } from "@shared/hosted/discord";
import { chatLineForDiscord, discordText as md, replyQuoteLine, siteTextToDiscord } from "@shared/hosted/discordChat";
import { boardAuthorName } from "@shared/hosted/board";
import { guildConnection, guildView, type ChannelKey } from "../discord/guild";
import { discordIdsForUsers } from "../discord/link";
import { matchedDiscordIds } from "../discord/memberMatch";
import { postCard, postChatLine, editCard, deleteChatCopy, syncChatReaction, CHAT_COPY_KIND } from "../discord/post";
import { franchiseLogo } from "../../shared/hosted/franchiseLogo";
import { tradeGoesThrough } from "../../shared/hosted/tradeNotices";
import { fetchWithTimeout } from "../lib/http";
import { leagueSettingsOf, teamNamesOf } from "./rows";

const SITE = process.env.PUBLIC_SITE_URL || `${siteAddress()}`;
const TIMEOUT_MS = 8_000;

export type DiscordFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ status: number; ok: boolean; text(): Promise<string> }>;
// Callers pass their own abort signal (TIMEOUT_MS); the 60 s deadline is a backstop.
const realFetch: DiscordFetch = (u, i) => fetchWithTimeout(u, { ...i, timeoutMs: 60_000 }) as any;
let fetchImpl: DiscordFetch = realFetch;
/** Tests inject a fake; null restores the real one. */
export function setDiscordFetch(f: DiscordFetch | null) { fetchImpl = f ?? realFetch; }

export interface DiscordResult { sent: boolean; reason?: string; status?: number }
export interface DiscordStatus { lastAt: string | null; lastError: string | null; posts: number }
const statusByLeague = new Map<string, DiscordStatus>();
export function discordStatus(leagueId: string): DiscordStatus { return statusByLeague.get(leagueId) ?? { lastAt: null, lastError: null, posts: 0 }; }

async function deliver(leagueId: string, url: string, payload: any): Promise<DiscordResult> {
  const st = statusByLeague.get(leagueId) ?? { lastAt: null, lastError: null, posts: 0 };
  statusByLeague.set(leagueId, st);
  const body = JSON.stringify(payload);
  for (let attempt = 0; attempt < 2; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    try {
      const r = await fetchImpl(`${url}?wait=true`, { method: "POST", headers: { "content-type": "application/json" }, body, signal: ac.signal });
      if (r.ok) { st.lastAt = new Date(clockNow()).toISOString(); st.lastError = null; st.posts += 1; return { sent: true, status: r.status }; }
      if (r.status === 429 && attempt === 0) {
        let wait = 1000;
        try { const j = JSON.parse(await r.text()); wait = Math.min(5000, Math.max(250, Number(j.retry_after ?? 1) * 1000)); } catch { /* default wait */ }
        await new Promise((res) => setTimeout(res, wait));
        continue;
      }
      st.lastError = r.status === 404 || r.status === 401 ? "Discord no longer knows this webhook. Paste a fresh one." : r.status === 400 ? "Discord rejected the post. Turn off buttons unless the webhook belongs to an application." : `Discord answered ${r.status}.`;
      return { sent: false, reason: "http", status: r.status };
    } catch (e: any) {
      st.lastError = e?.name === "AbortError" ? "Discord did not answer in time." : `Could not reach Discord: ${e?.message ?? e}`;
      return { sent: false, reason: "network" };
    } finally { clearTimeout(timer); }
  }
  return { sent: false, reason: "http", status: 429 };
}

/** Which channel of a connected server a post kind lands in. */
export function channelKeyFor(kind: DiscordKind): ChannelKey {
  return kind === "trade" ? "trades" : kind === "waiver" ? "waivers" : kind === "chat" ? "chat" : kind === "draft" ? "draft" : kind === "board" ? "board" : kind === "rules" ? "rules" : kind === "injury" ? "injuries" : kind === "tradeblock" ? "trade-block" : kind === "commissioner" ? "commissioner" : "league";
}

/** The league's rules as one card in #rules: posted when a server connects and again when the commissioner saves rules. */
export async function postRulesCard(db: HostedDb, league: { id: string; name: string; settings: any; leagueType?: string | null; teamCount?: number | null }): Promise<DiscordResult> {
  const { rulesSummary } = await import("@shared/hosted/rulesSummary");
  const lines = rulesSummary(league.settings, { leagueType: league.leagueType ?? null, teamCount: league.teamCount ?? null });
  if (!lines.length) return { sent: false, reason: "disabled" };
  return postToDiscord(db, league.id, {
    kind: "rules", title: "League Rules", text: `How ${md(league.name)} plays. The Rules tab on ${siteName()} has the full version.`,
    fields: lines.slice(0, 25).map((l) => ({ name: l.label.slice(0, 256), value: md(l.value).slice(0, 1024) || "None", inline: l.value.length < 40 })),
    actions: [{ label: "Open the rules", url: leagueLink(SITE, league.id, "rules") }],
  }, { force: true });
}

/** Post one event for a league; honors the league's toggles unless forced. A connected server
 *  (phase 1b) takes the post through the bot; otherwise the pasted webhook does. */
export async function postToDiscord(db: HostedDb, leagueId: string, post: DiscordPost, opts: { force?: boolean } = {}): Promise<DiscordResult> {
  const [league] = await (db as any).select({ id: hostedLeagues.id, name: hostedLeagues.name, kind: hostedLeagues.kind, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  if (!league) return { sent: false, reason: "no_league" };
  if (!discordForKind(league.kind)) return { sent: false, reason: "not_for_kind" };
  const d = resolveDiscordSettings(league.settings);
  const conn = await guildConnection(db, leagueId);
  if (conn && conn.status === "connected") {
    const on = discordPostingOn(league.settings);
    if (!opts.force && !on) return { sent: false, reason: "disabled" };
    // A connected server mirrors chat unless the commissioner turned it off.
    const eventOn = post.kind === "chat" ? discordChatOn(league.settings) : d.events[eventFor(post.kind)];
    if (!opts.force && !eventOn) return { sent: false, reason: "event_off" };
    const st = statusByLeague.get(leagueId) ?? { lastAt: null, lastError: null, posts: 0 };
    statusByLeague.set(leagueId, st);
    // A chat line pings the managers it names: their Discord mention, and the Managers role for @everyone.
    const said = post.kind === "chat" ? siteTextToDiscord(post.text, post.mentionables ?? [], conn.roleId) : null;
    const r = said
      ? await postChatLine(db, leagueId, { name: post.author ?? "League chat", avatarUrl: post.avatarUrl ?? null }, post.quote ? [post.quote, said.content].join("\n") : said.content, conn, { pings: said.pings, remember: post.remember, chatChannelId: post.chatChannelId ?? null })
      : await postCard(db, leagueId, channelKeyFor(post.kind), buildPayload(post, { leagueName: league.name, leagueUrl: leagueLink(SITE, leagueId), buttons: true, interactive: true }), post.remember, conn, post.threadName);
    if (r.sent) { st.lastAt = new Date(clockNow()).toISOString(); st.lastError = null; st.posts += 1; return { sent: true }; }
    st.lastError = r.reason ?? "Discord did not take the post.";
    return { sent: false, reason: "http" };
  }
  if (!d.webhookUrl) return { sent: false, reason: "not_configured" };
  // A commissioners-only chat line never goes to the pasted webhook: its Discord channel is not limited to commissioners.
  if (post.kind === "chat" && post.restricted) return { sent: false, reason: "private_channel" };
  if (!opts.force && !d.enabled) return { sent: false, reason: "disabled" };
  if (!opts.force && !d.events[eventFor(post.kind)]) return { sent: false, reason: "event_off" };
  const payload = buildPayload(post.kind === "chat" ? { ...post, text: chatLineForDiscord(post.text) } : post, { leagueName: league.name, leagueUrl: leagueLink(SITE, leagueId), buttons: d.buttons });
  return deliver(leagueId, d.webhookUrl, payload);
}

/** A system chat line, classified into a titled event with one action link. */
export function mirrorSystemLine(db: HostedDb, leagueId: string, body: string): Promise<DiscordResult> {
  const c = classifyLine(body);
  return postToDiscord(db, leagueId, { kind: c.kind, title: c.title, text: md(body), actions: [{ label: c.action.label, url: leagueLink(SITE, leagueId, c.action.tab) }] });
}

/** Absolute URL for a stored image path such as /api/images/<id>; Discord fetches avatars itself. */
const absolute = (u: unknown): string | null => (typeof u === "string" && u ? (u.startsWith("http") ? u : `${SITE}${u.startsWith("/") ? "" : "/"}${u}`) : null);

/** The face on a mirrored chat line: the team's logo, else the member's photo, else the league image. */
export async function chatAvatar(db: HostedDb, leagueId: string, who: { franchiseId?: string | null; userId?: string | null }): Promise<string | null> {
  try {
    const league: any = await leagueSettingsOf(db, leagueId);
    const logo = absolute(franchiseLogo(league?.settings, who.franchiseId));
    if (logo) return logo;
    if (who.userId) {
      const [u] = await (db as any).select({ img: users.profileImageUrl }).from(users).where(eq(users.id, who.userId));
      const photo = absolute(u?.img);
      if (photo) return photo;
    }
    return absolute((league?.settings as any)?.logoUrl);
  } catch { return null; }
}

/**
 * A league chat line into the league's Discord. `chatId` is the chat row, remembered against the Discord copy so a
 * takedown or a reaction on the site finds it; `franchises` are the league's teams, so an @<team> pings its manager.
 * `channelId` is the line's chat channel (null for the main one): the copy goes to the server channel it is paired
 * with, and a channel with no pair sends nothing. `channelPrivate`: the channel is commissioners-only, so the pasted webhook
 * never takes the line. `replyTo` is the line a reply answers, quoted on the copy's first line.
 */
export async function mirrorChat(db: HostedDb, leagueId: string, author: string | null, body: string, who: { franchiseId?: string | null; userId?: string | null; chatId?: string | null; franchises?: readonly { id?: string | null; userId?: string | null; name?: string | null }[]; channelId?: string | null; channelPrivate?: boolean; replyTo?: { displayName: string | null; body: string } | null } = {}): Promise<DiscordResult> {
  const avatarUrl = who.franchiseId || who.userId ? await chatAvatar(db, leagueId, who) : null;
  const teams = (who.franchises ?? []).filter((f) => f.name);
  const named = body.includes("@") && teams.length > 0;
  const ids = named ? await discordIdsForUsers(db, teams.map((f) => f.userId).filter((u): u is string => !!u)).catch(() => ({} as Record<string, string>)) : {};
  // A manager who has not linked an account but whom the commissioner matched to a server member is pinged there too.
  const matched = named ? await matchedDiscordIds(db, leagueId).catch(() => new Map<string, string>()) : new Map<string, string>();
  const mentionables = teams.map((f) => ({ name: String(f.name), discordUserId: (f.userId ? ids[f.userId] : null) ?? (f.id ? matched.get(f.id) : null) ?? null }));
  return postToDiscord(db, leagueId, { kind: "chat", title: author ?? "League chat", author: author ?? undefined, text: body, avatarUrl, mentionables, remember: who.chatId ? { kind: CHAT_COPY_KIND, refId: who.chatId } : undefined, chatChannelId: who.channelId ?? null, restricted: !!who.channelPrivate, quote: who.replyTo ? replyQuoteLine(who.replyTo.displayName, who.replyTo.body) : null, actions: [{ label: "Open chat", url: leagueLink(SITE, leagueId, "chat") }] });
}

/** A league chat line was taken down on the site: its copy in the league's Discord goes too. Best effort. */
export async function unmirrorChat(db: HostedDb, leagueId: string, line: { chatId: string; discordMessageId?: string | null; channelId?: string | null }): Promise<DiscordResult> {
  const r = await deleteChatCopy(db, leagueId, line);
  return r.sent ? { sent: true } : { sent: false, reason: r.reason };
}

/**
 * One emoji on a chat line, carried to its Discord copy: `reactors` are the user ids holding it on the site. Honors
 * the league's Posting On switch and its chat toggle, like the line itself.
 */
export async function mirrorChatReaction(db: HostedDb, leagueId: string, line: { chatId: string; discordMessageId?: string | null; emoji: string; reactors: readonly string[] }): Promise<DiscordResult> {
  const [league] = await (db as any).select({ kind: hostedLeagues.kind, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  if (!league || !discordForKind(league.kind)) return { sent: false, reason: "not_for_kind" };
  if (!discordPostingOn(league.settings) || !discordChatOn(league.settings)) return { sent: false, reason: "disabled" };
  const r = await syncChatReaction(db, leagueId, line);
  return r.sent ? { sent: true } : { sent: false, reason: r.reason };
}

// ── Typed cards (richer than a classified chat line, Sep 22 2026) ────────────

/** A completed, vetoed or reversed trade: one field per team with what it sent. */
export const WHO_WON_FIELD = "Who won?";
/** The tally line for the who-won poll: one count per side, then Even. */
export function whoWonTally(sides: { id?: string; team: string }[], votes: Record<string, string>): string {
  const counts = sides.map((s, i) => ({ team: s.team, n: Object.values(votes).filter((v) => v === (s.id ?? String(i))).length }));
  const even = Object.values(votes).filter((v) => v === "even").length;
  const total = counts.reduce((a, c) => a + c.n, 0) + even;
  if (!total) return "No votes yet. Cast yours.";
  return [...counts.map((c) => `${c.team}: ${c.n}`), `Even: ${even}`].join("\n") + `\n${total} vote${total === 1 ? "" : "s"}`;
}
/**
 * A trade card. With `poll` the card carries one
 * button per side and Even, and a Who won? field the votes fill in; votes live on the trade's payload.
 */
export function postTradeCard(db: HostedDb, leagueId: string, card: { title: string; sides: { id?: string; team: string; sends: string[] }[]; note?: string | null; poll?: { tradeId: string } }): Promise<DiscordResult> {
  const fields: DiscordField[] = card.sides.map((s) => ({ name: `${md(s.team)} sends`, value: s.sends.length ? s.sends.map((x) => `• ${md(x)}`).join("\n") : "nothing", inline: card.sides.length <= 3 }));
  const poll = card.poll && card.sides.length >= 2 && card.sides.length <= 4 ? card.poll : undefined;
  if (poll) fields.push({ name: WHO_WON_FIELD, value: whoWonTally(card.sides, {}), inline: false });
  return postToDiscord(db, leagueId, {
    kind: "trade", title: md(card.title), text: card.note != null ? md(card.note) : (poll ? "Who got the better of it? One vote each; you can change it." : ""), fields,
    buttons: poll ? [...card.sides.map((s, i) => ({ label: `${s.team} won`, customId: `tradewon:vote:${poll.tradeId}:${s.id ?? i}`, style: 2 as const })), { label: "Even", customId: `tradewon:vote:${poll.tradeId}:even`, style: 2 as const }] : undefined,
    actions: [{ label: "Open trades", url: leagueLink(SITE, leagueId, "league") }], remember: poll ? { kind: "tradewon", refId: poll.tradeId } : undefined, threadName: poll ? `Trade talk: ${card.sides.map((s) => s.team).join(" / ")}`.slice(0, 100) : undefined,
  });
}

/** A waiver run: one field per team that won something. */
export function postWaiverCard(db: HostedDb, leagueId: string, run: { awards: { team: string; lines: string[] }[]; processed: number; /** When the players join, where that is not at once (waiverJoinsLine). */ joins?: string | null }): Promise<DiscordResult> {
  const fields = run.awards.slice(0, 25).map((a) => ({ name: md(a.team), value: a.lines.map((l) => `• ${md(l)}`).join("\n"), inline: true }));
  const text = run.awards.length ? `${run.awards.reduce((n, a) => n + a.lines.length, 0)} claims awarded across ${run.awards.length} teams.${run.joins ? ` ${run.joins}` : ""}` : `${run.processed} claims processed, none awarded.`;
  return postToDiscord(db, leagueId, { kind: "waiver", title: "Waivers ran", text, fields, actions: [{ label: "Open transactions", url: leagueLink(SITE, leagueId, "league") }] });
}

/** The week's recap with the standings top five. */
export function postStandingsCard(db: HostedDb, leagueId: string, week: { week: number; recap: string; standings: { name: string; record: string }[]; power?: { name: string; place: number }[]; results?: { line: string }[] }): Promise<DiscordResult> {
  const fields: DiscordField[] = [];
  if (week.results?.length) fields.push({ name: "Results", value: week.results.slice(0, 10).map((r) => md(r.line)).join("\n").slice(0, 1024), inline: false });
  fields.push({ name: "Standings", value: week.standings.slice(0, 5).map((s, i) => `${i + 1}. ${md(s.name)}  ${s.record}`).join("\n") || "No games yet", inline: true });
  if (week.power?.length) fields.push({ name: "Power", value: week.power.slice(0, 3).map((p) => `${p.place}. ${md(p.name)}`).join("\n"), inline: true });
  return postToDiscord(db, leagueId, { kind: "system", title: `Week ${week.week} is final`, text: md(week.recap), fields, actions: [{ label: "Full standings", url: leagueLink(SITE, leagueId, "league") }] });
}

/** A new thread or poll. With the thread id a poll's options become vote buttons the bot answers (slice B, Sep 22). */
export function mirrorBoardThread(db: HostedDb, leagueId: string, thread: { id?: string | null; title?: string | null; body?: string | null; author?: string | null; poll?: any }): Promise<DiscordResult> {
  const title = thread.poll ? `New poll: ${md(thread.title ?? "untitled")}` : `New thread: ${md(thread.title ?? "untitled")}`;
  const options: string[] = Array.isArray(thread.poll?.options) ? thread.poll.options.map((o: any) => String(o)) : [];
  const question = thread.poll?.question ? String(thread.poll.question) : "";
  const text = [md(String(thread.body ?? "").slice(0, 600)), question && question !== thread.title ? `**${md(question)}**` : "", options.length ? options.map((o, i) => `${i + 1}. ${md(o)}`).join("\n") : ""].filter(Boolean).join("\n\n");
  const buttons = thread.id && options.length ? options.slice(0, 10).map((o, i) => ({ label: o.slice(0, 80), customId: `poll:vote:${thread.id}:${i}`, style: 2 as const })) : undefined;
  return postToDiscord(db, leagueId, { kind: "board", title, author: thread.author ?? undefined, text, buttons, remember: thread.id ? { kind: "board", refId: thread.id } : undefined, threadName: thread.id ? String(thread.title ?? "Discussion").slice(0, 100) : undefined, actions: [{ label: thread.poll ? "Vote on the board" : "Reply on the board", url: leagueLink(SITE, leagueId, "chat") }] });
}

/** A team the commissioner opened: a card with a Claim button in the league channel. */
export function postOpenTeamCard(db: HostedDb, leagueId: string, team: { franchiseId: string; name: string; note?: string | null; pitch?: string | null }): Promise<DiscordResult> {
  const text = [`${md(team.name)} is open for a new manager.`, team.note?.trim() ? md(team.note.trim()) : "", team.pitch?.trim() ? md(team.pitch.trim()) : ""].filter(Boolean).join("\n\n");
  return postToDiscord(db, leagueId, { kind: "system", title: "Team open", text, buttons: [{ label: `Claim ${team.name}`.slice(0, 80), customId: `claim:take:${team.franchiseId}:${leagueId}`, style: 3 }], remember: { kind: "orphan", refId: team.franchiseId }, actions: [{ label: "See the team", url: leagueLink(SITE, leagueId, "league") }] });
}

/** A thread removed on the site: its Discord card loses its vote buttons so nobody presses a dead one. */
export async function retireBoardCard(db: HostedDb, leagueId: string, postId: string): Promise<boolean> {
  const { editCard } = await import("../discord/post");
  return editCard(db, leagueId, "board", postId, { components: [], embeds: [{ title: "Thread removed", description: "This thread was taken down on the board.", color: 0x525252 }] });
}

/** After a claim from either side: the open-team card loses its button and says who took it. */
export async function settleOpenTeamCard(db: HostedDb, leagueId: string, franchiseId: string, line: string, title = "Team claimed"): Promise<boolean> {
  const { editCard } = await import("../discord/post");
  return editCard(db, leagueId, "orphan", franchiseId, { components: [], embeds: [{ title: md(title), description: md(line).slice(0, 2000), color: 0x1f6f5c }] });
}

/** The commissioner's test post; ignores toggles so a paused webhook still proves out. */
export async function sendTestPost(db: HostedDb, leagueId: string, leagueName: string): Promise<DiscordResult & DiscordStatus> {
  const r = await postToDiscord(db, leagueId, { kind: "test", title: `${siteName()} is connected`, text: `${md(leagueName)} will post league updates here. Trades, waivers, board threads and commissioner notes each arrive with a link to the right screen. Members: connect your own Discord under My Team on ${siteName()} to get your notices as DMs too.`, actions: [{ label: "Open the league", url: leagueLink(SITE, leagueId) }] }, { force: true });
  return { ...r, ...discordStatus(leagueId) };
}

/** What the settings panel sees: never the full webhook. */
export function discordView(settings: any, leagueId: string) {
  const d = resolveDiscordSettings(settings);
  return { configured: !!d.webhookUrl, masked: maskWebhook(d.webhookUrl), enabled: d.enabled, buttons: d.buttons, events: d.events, ...discordStatus(leagueId) };
}

/**
 * What a reader without a seat sees of the connected server. Anyone signed in reads a public league, so a visitor
 * learns that a server exists and its name, never its invite link or channel ids.
 */
export function discordGuildForSeat(guild: ReturnType<typeof guildView>, seated: boolean): ReturnType<typeof guildView> {
  if (seated || !guild) return guild;
  return { ...guild, channels: {}, inviteUrl: null };
}

/** The panel view plus the connected server (phase 1b), when the tables and env exist. `seated` false hides the invite and channels. */
export async function discordViewFull(db: HostedDb, settings: any, leagueId: string, seated = true) {
  const base = discordView(settings, leagueId);
  const conn = await guildConnection(db, leagueId).catch(() => null);
  const guild = discordGuildForSeat(guildView(conn), seated);
  const events = conn ? { ...base.events, chat: discordChatOn(settings) } : base.events;
  return { ...base, events, enabled: conn ? discordPostingOn(settings) : base.enabled, guild, lastAt: guild?.lastPostAt ? new Date(guild.lastPostAt).toISOString() : base.lastAt, lastError: guild?.lastError ?? base.lastError, posts: guild ? guild.posts : base.posts };
}

/** For callers on a request path: log and move on. */
export function discordInBackground(p: Promise<DiscordResult>) {
  p.catch((e) => console.warn("[discord] post failed:", e?.message ?? e));
}

// ── Sep 25 2026: matchups, trade votes, commissioner review, the block, injuries ──

/** Monday: the week's pairings with records, once per week (remembered as preview/<week>). */
export function postMatchupCard(db: HostedDb, leagueId: string, week: { week: number; pairs: { a: string; aRec: string; b: string | null; bRec: string | null }[]; /** What the card is remembered by (season and week, KE4); the week alone when unset. */ refId?: string }): Promise<DiscordResult> {
  // Several opponents a week (30 teams, 7 games each is 105 pairings): the card's text holds about 1,800 characters, so say so instead of listing them.
  const seen = new Map<string, number>();
  for (const p of week.pairs) for (const t of [p.a, p.b]) if (t) seen.set(t, (seen.get(t) ?? 0) + 1);
  const many = Math.max(0, ...seen.values());
  const text = many > 1 ? `Every team plays up to ${many} opponents this week, ${week.pairs.length} games in all. Pairings and records are on the Matchups page.` : week.pairs.map((p) => (p.b ? `**${md(p.a)}** (${p.aRec}) vs **${md(p.b)}** (${p.bRec})` : `**${md(p.a)}** (${p.aRec}) has the bye`)).join("\n");
  return postToDiscord(db, leagueId, { kind: "system", title: `Week ${week.week} matchups`, text, actions: [{ label: "Matchups", url: leagueLink(SITE, leagueId, "league") }], remember: { kind: "preview", refId: week.refId ?? String(week.week) } });
}

const tallyOf = (votes: Record<string, string> | null | undefined) => { const v = Object.values(votes ?? {}); return { approve: v.filter((x) => x === "approve").length, veto: v.filter((x) => x === "veto").length }; };
const sidesText = (sides: { team: string; sends: string[] }[]) => sides.map((s) => `**${md(s.team)}** sends ${s.sends.map(md).join(", ") || "nothing"}`).join("\n");
const rel = (iso: string | null | undefined) => (iso ? `<t:${Math.floor(new Date(iso).getTime() / 1000)}:R>` : null);

/** A trade goes to a league vote: the card in #trades with Approve and Veto for every uninvolved manager. */
export function postTradeVoteCard(db: HostedDb, leagueId: string, trade: { id: string; sides: { team: string; sends: string[] }[]; closesAt: string | null; votes?: Record<string, string> }): Promise<DiscordResult> {
  const t = tallyOf(trade.votes);
  return postToDiscord(db, leagueId, {
    kind: "trade", title: "Trade vote open", text: `${sidesText(trade.sides)}\n\nUninvolved managers vote here or on the site.${trade.closesAt ? ` Closes ${rel(trade.closesAt)}.` : ""}`,
    fields: [{ name: "Tally", value: `${t.approve} approve, ${t.veto} veto`, inline: true }],
    buttons: [{ label: "Approve", customId: `trade:approve:${trade.id}`, style: 3 }, { label: "Veto", customId: `trade:veto:${trade.id}`, style: 4 }],
    actions: [{ label: "Open the trade", url: leagueLink(SITE, leagueId, "league") }], remember: { kind: "tradevote", refId: trade.id }, threadName: `Vote: ${trade.sides.map((s) => s.team).join(" / ")}`.slice(0, 100),
  });
}

/** Where a league vote's trade stands: still open, approved and waiting for its day, gone through, or vetoed. */
export type TradeVoteCardStatus = "accepted" | "passed" | "executed" | "vetoed";
export interface TradeVoteCardState {
  status: TradeVoteCardStatus;
  /** Who decided it: the league's vote or the commissioner (a commissioner can approve or veto during a vote). */
  by?: "league" | "commissioner" | null;
  closesAt?: string | null;
  /** A passed trade's day (payload.effectiveOn) and when the card is edited, for "goes through at 12:05 AM ET tonight". */
  effectiveOn?: string | null;
  at?: number;
}

/**
 * The vote card's title and line, and whether its Approve and Veto buttons stay up: only while the vote is open. A vote
 * that passed while the trade waits for midnight, a commissioner's decision, and the close all take the buttons away.
 */
export function tradeVoteCardWords(s: TradeVoteCardState): { title: string; line: string; open: boolean } {
  const byCommish = s.by === "commissioner";
  if (s.status === "passed") return { title: "Trade approved", line: `${byCommish ? "The commissioner approved it." : "The vote passed."} The trade goes through ${tradeGoesThrough(s.effectiveOn, s.at ?? clockNow()).short}.`, open: false };
  if (s.status === "executed") return { title: "Trade approved", line: s.by === "league" ? "The vote passed and the trade went through." : byCommish ? "The commissioner approved it and the trade went through." : "The trade went through.", open: false };
  if (s.status === "vetoed") return { title: "Trade vetoed", line: byCommish ? "The commissioner vetoed it. The trade is dead." : "The vote failed. The trade is dead.", open: false };
  return { title: "Trade vote open", line: `Uninvolved managers vote here or on the site.${s.closesAt ? ` Closes ${rel(s.closesAt)}.` : ""}`, open: true };
}

/** Every vote (site or Discord) and the close: the card shows the tally, and loses its buttons once decided. */
export async function updateTradeVoteCard(db: HostedDb, leagueId: string, trade: { id: string; sides: { team: string; sends: string[] }[]; votes: Record<string, string> | null } & TradeVoteCardState): Promise<DiscordResult> {
  const [league] = await (db as any).select({ name: hostedLeagues.name }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  if (!league) return { sent: false, reason: "no_league" };
  const t = tallyOf(trade.votes);
  const words = tradeVoteCardWords(trade);
  const post: DiscordPost = {
    kind: "trade", title: words.title,
    text: `${sidesText(trade.sides)}\n\n${words.line}`,
    fields: trade.votes ? [{ name: "Tally", value: `${t.approve} approve, ${t.veto} veto`, inline: true }] : undefined,
    buttons: words.open ? [{ label: "Approve", customId: `trade:approve:${trade.id}`, style: 3 }, { label: "Veto", customId: `trade:veto:${trade.id}`, style: 4 }] : undefined,
    actions: [{ label: "Open the trade", url: leagueLink(SITE, leagueId, "league") }],
  };
  const ok = await editCard(db, leagueId, "tradevote", trade.id, buildPayload(post, { leagueName: league.name, leagueUrl: leagueLink(SITE, leagueId), buttons: true, interactive: true }));
  return { sent: ok, reason: ok ? undefined : "no_card" };
}

/** A trade waits on the commissioner: a card in the private #commissioner channel. */
export function postCommissionerReviewCard(db: HostedDb, leagueId: string, trade: { id: string; sides: { team: string; sends: string[] }[]; closesAt: string | null }): Promise<DiscordResult> {
  return postToDiscord(db, leagueId, { kind: "commissioner", title: "Trade under review", text: `${sidesText(trade.sides)}\n\nApprove or veto it on the site.${trade.closesAt ? ` It goes through on its own ${rel(trade.closesAt)}.` : ""}`, actions: [{ label: "Review the trade", url: leagueLink(SITE, leagueId, "league") }] });
}

/** The players on a team's block as the card and the feed line name them: the name and first position, up to 25. */
export async function tradeBlockNames(db: HostedDb, playerIds: readonly string[]): Promise<string[]> {
  const ids = playerIds.slice(0, 25);
  const rows = ids.length ? await (db as any).select({ id: players.id, name: players.name, team: players.team, positions: players.positions }).from(players).where(inArray(players.id, ids)) : [];
  return ids.map((id: string) => { const p = rows.find((r: any) => r.id === id); return p ? `${p.name}${p.positions ? ` (${String(p.positions).split(",")[0]})` : ""}` : null; }).filter(Boolean) as string[];
}

/** The trade block: one card per team in #trade-block, edited in place as the team changes it. */
export async function postTradeBlockCard(db: HostedDb, leagueId: string, block: { franchiseId: string; team: string; players: string[]; wants?: string | null; note?: string | null }): Promise<DiscordResult> {
  const names = await tradeBlockNames(db, block.players);
  const fields: DiscordField[] = [];
  if (names.length) fields.push({ name: "On the block", value: names.map(md).join("\n").slice(0, 1024), inline: false });
  if (block.wants) fields.push({ name: "Wants", value: md(block.wants).slice(0, 1024), inline: false });
  const empty = !names.length && !block.wants;
  const post: DiscordPost = { kind: "tradeblock", title: empty ? `${md(block.team)} cleared the block` : `${md(block.team)} is shopping`, text: block.note ? md(block.note).slice(0, 1000) : empty ? "Nothing listed right now." : "Make an offer on the site.", fields, actions: [{ label: "Propose a trade", url: leagueLink(SITE, leagueId, "team") }] };
  const [league] = await (db as any).select({ name: hostedLeagues.name }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  if (league && (await editCard(db, leagueId, "block", block.franchiseId, buildPayload(post, { leagueName: league.name, leagueUrl: leagueLink(SITE, leagueId), buttons: true, interactive: true })))) return { sent: true };
  return postToDiscord(db, leagueId, { ...post, remember: { kind: "block", refId: block.franchiseId } });
}

/** An IL move for a rostered player, in #injuries. */
export function postInjuryCard(db: HostedDb, leagueId: string, il: { name: string; team: string | null; words: string; parked: boolean; playerId?: string | null }): Promise<DiscordResult> {
  return postToDiscord(db, leagueId, { kind: "injury", title: `${md(il.name)} to the ${il.words}`, text: il.parked ? `${il.team ? md(il.team) : "The team"}'s ${md(il.name)} went on the ${il.words} and moved to the IL spot.` : `${il.team ? md(il.team) : "A team"}'s ${md(il.name)} went on the ${il.words}.`, actions: [{ label: "Lineups", url: leagueLink(SITE, leagueId, "team") }] });
}

/** Before a week locks: one line in #league naming the teams with no lineup yet. Once per period. */
export async function postLineupNudge(db: HostedDb, leagueId: string, nudge: { periodKey: string; week: number; lockAt: string; teams: string[] }): Promise<DiscordResult> {
  const { cardExists } = await import("../discord/post");
  if (!nudge.teams.length || (await cardExists(db, leagueId, "lineup_nudge", nudge.periodKey))) return { sent: false, reason: "duplicate" };
  const n = nudge.teams.length;
  return postToDiscord(db, leagueId, { kind: "system", title: `Week ${nudge.week} lineups lock ${rel(nudge.lockAt)}`, text: `${n === 1 ? "1 team has" : `${n} teams have`} no lineup set yet: ${nudge.teams.map(md).join(", ")}.`, actions: [{ label: "Set my lineup", url: leagueLink(SITE, leagueId, "team") }], remember: { kind: "lineup_nudge", refId: nudge.periodKey } });
}

/** Playoffs are seeded: the first round as one card in #league. */
export async function postPlayoffsCard(db: HostedDb, leagueId: string): Promise<DiscordResult> {
  const { playoffBracket } = await import("./playoffEngine");
  const b = await playoffBracket(db, leagueId);
  const first = b.rounds.find((r: any) => r.round === 1);
  if (!first) return { sent: false, reason: "no_round" };
  const fr = await teamNamesOf(db, leagueId);
  const name = (id: string | null) => (id ? md(fr.find((f: any) => f.id === id)?.name ?? "Team") : null);
  const seed = (id: string | null) => (id && b.seeds[id] ? `(${b.seeds[id]}) ` : "");
  const lines = first.matchups.map((m: any) => (m.franchiseB ? `${seed(m.franchiseA)}**${name(m.franchiseA)}** vs ${seed(m.franchiseB)}**${name(m.franchiseB)}**` : `${seed(m.franchiseA)}**${name(m.franchiseA)}** has the bye`));
  return postToDiscord(db, leagueId, { kind: "system", title: `Playoffs are set: ${b.config.teams} teams`, text: `${lines.join("\n")}\n\n${b.config.weeksPerRound === 1 ? "One week per round." : `${b.config.weeksPerRound} weeks per round.`}${b.startsOn ? ` Starts ${b.startsOn}.` : ""}`, actions: [{ label: "Bracket", url: leagueLink(SITE, leagueId, "league") }] });
}

/** A champion is crowned (playoffs) or the season closes (roto): the card in #league. */
export async function postChampionCard(db: HostedDb, leagueId: string, c: { champion: string; runnerUp?: string | null; seasonYear?: number | null; top?: { name: string; place: number }[] }): Promise<DiscordResult> {
  const fields: DiscordField[] = [];
  if (c.top?.length) fields.push({ name: "Final standings", value: c.top.slice(0, 5).map((t) => `${t.place}. ${md(t.name)}`).join("\n"), inline: false });
  return postToDiscord(db, leagueId, { kind: "system", title: `${md(c.champion)} wins the ${c.seasonYear ?? ""} title`.replace("  ", " "), text: c.runnerUp ? `${md(c.champion)} over ${md(c.runnerUp)}. Congratulations, and better luck next year to everyone else.` : `Champion: ${md(c.champion)}. Congratulations.`, fields, actions: [{ label: "League history", url: leagueLink(SITE, leagueId, "league") }] });
}

/** A board reply made on the site lands in the Discord thread under that board card. */
export async function mirrorBoardReply(db: HostedDb, leagueId: string, postId: string, author: string | null, body: string): Promise<DiscordResult> {
  const { postIntoThread } = await import("../discord/post");
  const ok = await postIntoThread(db, leagueId, "board", postId, `**${md(boardAuthorName(author).slice(0, 60))}**: ${md(String(body).slice(0, 1800))}`);
  return { sent: ok, reason: ok ? undefined : "no_card" };
}
