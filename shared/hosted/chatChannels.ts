import { siteName, onNameChange } from "../../league-site/identity";
/**
 * League chat's channels, pure: which leagues have them, the set a league starts with, what a channel may
 * be named, who sees one, which channel a FanRanked line belongs in and how that line reads there, and the list a
 * member is shown. The I/O is server/hosted/chatChannels.ts; a message itself is shared/hosted/leagueChat.ts.
 *
 * A league with channels still has one main channel: every line with no channel belongs to it, so the chat written
 * before channels existed needs no backfill and a league without channels is the single stream it always was.
 */
import { classifyLine, HELPER_CHANGES_LINE_START } from "./discord";
import { isSeasonKind } from "./funRules";
import { chatImagePath } from "./leagueChat";
import { SYSTEM_USER } from "./chatSafety";
import { titleCase } from "./titleCase";

export type ChannelKind = "talk" | "feed";
/** What a feed channel carries. `draft` and `board` have no channel of their own by default; their lines land in `league`. */
export const FEED_KEYS = ["league", "trades", "waivers", "injuries", "trade-block", "rules", "commissioner", "draft", "board"] as const;
export type FeedKey = (typeof FEED_KEYS)[number];

/** A channel as the rules read it (hosted_chat_channels, migration 0125). */
export interface ChatChannel {
  id: string; leagueId: string; slug: string; kind: ChannelKind; feedKey: string | null;
  isMain: boolean; isPrivate: boolean; readOnly: boolean; topic: string | null; position: number;
  archivedAt?: Date | string | null;
  /** The channel of the league's Discord server this one is paired with (shared/hosted/discordChannels.ts), if any. */
  discordChannelId?: string | null;
}

/** Full-season leagues have channels; the fun and football formats keep the single stream. A null kind is a full-season league. */
export const chatChannelsForKind = (kind: string | null | undefined): boolean => isSeasonKind(kind);

export const CHANNEL_MAX = 30;
export const CHANNEL_SLUG_MAX = 40;
export const CHANNEL_TOPIC_MAX = 300;
/** The most unread lines a channel's count shows. */
export const UNREAD_CAP = 99;

export type ChannelDefault = Pick<ChatChannel, "slug" | "kind" | "feedKey" | "isMain" | "isPrivate" | "readOnly" | "topic">;
const def = (slug: string, kind: ChannelKind, feedKey: FeedKey | null, topic: string, flags: Partial<Pick<ChatChannel, "isMain" | "isPrivate" | "readOnly">> = {}): ChannelDefault =>
  ({ slug, kind, feedKey, topic, isMain: false, isPrivate: false, readOnly: false, ...flags });

/** The channels a full-season league starts with, in order. */
export let DEFAULT_CHANNELS: readonly ChannelDefault[] = [
  def("general", "talk", null, "League talk.", { isMain: true }),
  def("league-updates", "feed", "league", `Matchups, results and commissioner notes, posted by ${siteName()}.`),
  def("trades", "feed", "trades", `Completed trades and votes, posted by ${siteName()}. Talk about them here.`),
  def("waivers", "feed", "waivers", `Waiver runs, adds and drops, posted by ${siteName()}.`),
  def("injuries", "feed", "injuries", `Injured list moves for rostered players, posted by ${siteName()}.`),
  def("trade-block", "feed", "trade-block", "Who is on the block and what each team wants."),
  def("rules", "feed", "rules", "The league rules, posted again whenever they change.", { readOnly: true }),
  def("commissioner", "feed", "commissioner", "Private. Trades under review and flags.", { isPrivate: true }),
]; onNameChange(() => { DEFAULT_CHANNELS = [
  def("general", "talk", null, "League talk.", { isMain: true }),
  def("league-updates", "feed", "league", `Matchups, results and commissioner notes, posted by ${siteName()}.`),
  def("trades", "feed", "trades", `Completed trades and votes, posted by ${siteName()}. Talk about them here.`),
  def("waivers", "feed", "waivers", `Waiver runs, adds and drops, posted by ${siteName()}.`),
  def("injuries", "feed", "injuries", `Injured list moves for rostered players, posted by ${siteName()}.`),
  def("trade-block", "feed", "trade-block", "Who is on the block and what each team wants."),
  def("rules", "feed", "rules", "The league rules, posted again whenever they change.", { readOnly: true }),
  def("commissioner", "feed", "commissioner", "Private. Trades under review and flags.", { isPrivate: true }),
]; });

/** A channel name as it is saved, Discord style: lower case letters, digits and single hyphens. Null when nothing is left. */
export function channelSlug(raw: unknown): string | null {
  const s = String(raw ?? "").toLowerCase().trim().replace(/^#+/, "").replace(/[\s_]+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-").replace(/^-+|-+$/g, "").slice(0, CHANNEL_SLUG_MAX).replace(/-+$/, "");
  return s || null;
}

/** A channel's topic as it is saved: trimmed and cut, null when empty. */
export const channelTopic = (raw: unknown): string | null => String(raw ?? "").trim().slice(0, CHANNEL_TOPIC_MAX) || null;

export const CHANNEL_GROUPS = ["League Talk", "League Feeds", "Commissioners Only"] as const;
export type ChannelGroup = (typeof CHANNEL_GROUPS)[number];
/** The list's heading for a channel: private ones sit apart, whatever they carry. */
export const channelGroup = (c: Pick<ChatChannel, "kind" | "isPrivate">): ChannelGroup => (c.isPrivate ? "Commissioners Only" : c.kind === "feed" ? "League Feeds" : "League Talk");

/** A private channel is for the commissioner and co-commissioners; every other channel is for every member. */
export const maySeeChannel = (c: Pick<ChatChannel, "isPrivate">, isCommissioner: boolean): boolean => !c.isPrivate || isCommissioner;

/** Live channels in the order the list shows them: by group, then position. */
export function orderedChannels<T extends Pick<ChatChannel, "kind" | "isPrivate" | "position" | "archivedAt">>(channels: readonly T[]): T[] {
  const g = (c: T) => CHANNEL_GROUPS.indexOf(channelGroup(c));
  return channels.filter((c) => !c.archivedAt).sort((a, b) => g(a) - g(b) || a.position - b.position);
}

/** The league's main channel, where every line with no channel belongs. */
export const mainChannel = <T extends Pick<ChatChannel, "isMain" | "archivedAt">>(channels: readonly T[]): T | null => channels.find((c) => c.isMain && !c.archivedAt) ?? null;

// ── FanRanked's own lines ────────────────────────────────────────────────────

/** A FanRanked line as a feed channel shows it: which feed, a title, and one link into the league. */
export interface FeedLine { feedKey: FeedKey; title: string; link: { label: string; tab: string } }

/**
 * Where a FanRanked line belongs and how it is headed. Built on the classifier the Discord posts use
 * (shared/hosted/discord.ts classifyLine), so a line lands in the channel of the same name on both sides; injured
 * list lines, which Discord gets as their own card, are read here first.
 */
export function feedLineFor(text: string): FeedLine {
  const body = String(text ?? "");
  // The three updates Discord gets as a card of their own name themselves, before any word in them is read.
  if (body.startsWith(TRADE_BLOCK_LINE)) return { feedKey: "trade-block", title: "Trade Block", link: { label: "Open Trade Block", tab: "league" } };
  if (body.startsWith(REVIEW_LINE)) return { feedKey: "commissioner", title: "Trade Under Review", link: { label: "Review the Trade", tab: "league" } };
  if (body.startsWith(RULES_LINE)) return { feedKey: "rules", title: "League Rules", link: { label: "Open the Rules", tab: "rules" } };
  // The Fantrax Helper's rules landing names settings (the injured list, the trade deadline) but is one settings line.
  if (body.startsWith(HELPER_CHANGES_LINE_START)) return { feedKey: "rules", title: "League Settings", link: { label: "Open the League", tab: "league" } };
  if (/injured list|injury status/i.test(body) || /\bIL\b/.test(body)) {
    const title = /\boff the\b/i.test(body) ? "Off the Injured List" : /went on the/i.test(body) ? "To the Injured List" : "Injury Update";
    return { feedKey: "injuries", title, link: { label: "Open Lineup", tab: "team" } };
  }
  // Three lines that only mention trades: the classifier reads the word and files them as a trade.
  if (/^the commissioner updated league settings\b/i.test(body)) return { feedKey: "rules", title: "League Settings", link: { label: "Open the Rules", tab: "rules" } };
  if (/^commissioner report\b/i.test(body)) return { feedKey: "league", title: "Commissioner Report", link: { label: "Open the League", tab: "league" } };
  if (/\btrade deadline\b/i.test(body)) return { feedKey: "league", title: "Trade Deadline", link: { label: "Open the League", tab: "league" } };
  const c = classifyLine(body);
  const feedKey: FeedKey = c.kind === "trade" ? "trades" : c.kind === "waiver" ? "waivers" : c.kind === "draft" ? "draft" : c.kind === "board" ? "board" : c.title === "League settings" ? "rules" : "league";
  return { feedKey, title: titleCase(c.title), link: { label: titleCase(c.action.label), tab: c.action.tab || "league" } };
}

// The updates a league's Discord gets as a card of their own (the trade block, a trade waiting on the commissioner,
// the rules), as the FanRanked line the matching feed channel shows. Each starts with the words feedLineFor reads.
export const TRADE_BLOCK_LINE = "Trade block: ";
export const REVIEW_LINE = "Trade under review: ";
export const RULES_LINE = "League rules: ";
const FEED_LINE_MAX = 500;
const cutLine = (s: string): string => (s.length > FEED_LINE_MAX ? `${s.slice(0, FEED_LINE_MAX - 3).trimEnd()}...` : s);

/** A team changed its trade block. */
export function tradeBlockLine(block: { team: string; players: readonly string[]; wants?: string | null }): string {
  const wants = String(block.wants ?? "").trim();
  if (!block.players.length && !wants) return `${TRADE_BLOCK_LINE}${block.team} cleared the block.`;
  const shopping = block.players.length ? `${block.team} is shopping ${block.players.join(", ")}.` : `${block.team} has nobody listed.`;
  return cutLine(`${TRADE_BLOCK_LINE}${shopping}${wants ? ` Wants: ${wants}${/[.!?]$/.test(wants) ? "" : "."}` : ""}`);
}

/** A trade is waiting on the commissioner. */
export function tradeReviewLine(sides: readonly { team: string; sends: readonly string[] }[]): string {
  return cutLine(`${REVIEW_LINE}${sides.map((s) => `${s.team} sends ${s.sends.join(", ") || "nothing"}`).join("; ")}. Approve or veto it on the site.`);
}

/** The league's rules, posted again when they change. */
export function rulesLine(rules: readonly { label: string; value: string }[]): string {
  return cutLine(`${RULES_LINE}${rules.map((r) => `${r.label} ${r.value || "None"}`).join(". ")}.`);
}

/** The channel a feed's lines land in: its own, else the league updates channel, else none (the main channel). */
export function feedChannelFor<T extends Pick<ChatChannel, "feedKey" | "archivedAt">>(channels: readonly T[], key: FeedKey): T | null {
  const live = channels.filter((c) => !c.archivedAt);
  return live.find((c) => c.feedKey === key) ?? live.find((c) => c.feedKey === "league") ?? null;
}

// ── The list a member is shown ───────────────────────────────────────────────

export interface ChatChannelView {
  id: string; slug: string; kind: ChannelKind; topic: string | null;
  isMain: boolean; isPrivate: boolean; readOnly: boolean; group: ChannelGroup;
  /** Its lines also post in the league's Discord. */
  mirrored: boolean;
  /** Where the channel it is paired with opens in Discord, or null when it has none. */
  discordUrl: string | null;
  /** Lines since the reader last had it open that the reader did not write, up to UNREAD_CAP. */
  unread: number;
  /** The newest line, for the phone list: who and the start of what they said. Null for an empty channel. */
  lastLine: string | null;
}

/** The newest line as the phone list shows it. */
export function lastLineText(line: { userId: string; displayName: string | null; body: string }): string {
  if (line.userId === SYSTEM_USER) return line.body.slice(0, 80);
  const who = line.displayName ?? "Manager";
  return `${who}: ${chatImagePath(line.body) ? "sent a picture" : line.body.slice(0, 80)}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isChannelId = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/**
 * `?seen=<channelId>:<epochMs>,...`: when the reader last had each channel open, as their device remembers it.
 * Anything malformed is dropped; at most CHANNEL_MAX + 10 entries are read.
 */
export function parseSeen(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (typeof raw !== "string" || !raw) return out;
  for (const part of raw.split(",").slice(0, CHANNEL_MAX + 10)) {
    const [id, ms] = part.split(":");
    const at = Number(ms);
    if (isChannelId(id) && Number.isFinite(at) && at > 0) out[id.toLowerCase()] = Math.trunc(at);
  }
  return out;
}

/** `?since=<epochMs>`: the seen time for every channel `seen` leaves out. Null when absent or malformed. */
export function parseSince(raw: unknown): number | null {
  const at = typeof raw === "string" && /^\d{1,16}$/.test(raw) ? Number(raw) : NaN;
  return Number.isFinite(at) && at > 0 ? at : null;
}

/** The other way: a device's seen times as the query value. */
export const seenParam = (seen: Readonly<Record<string, number>>): string => Object.entries(seen).filter(([, at]) => at > 0).map(([id, at]) => `${id}:${Math.trunc(at)}`).join(",");
