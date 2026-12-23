import { siteName } from "../../league-site/identity";
/**
 * Discord posting (dynasty build plan 7.3). Pure: the per-league settings
 * shape, webhook URL validation, how a system chat line becomes a titled
 * event with an action link, and the webhook payload itself. Every post
 * carries its actions as markdown links so a plain webhook shows them; when
 * the commissioner marks the webhook as application-owned the same actions
 * also ride as real link buttons under the embed.
 */
import { kindInfo } from "./funRules";
import { fieldAt, spreadOf } from "./jsonRead";

/** How the chat line on a Fantrax Helper run's changes starts (fantraxChangesLine.ts); it is filed under the league's settings by it. */
export const HELPER_CHANGES_LINE_START = "The Fantrax Helper brought this league's own rules over from Fantrax.";

/** Discord is for full-season leagues only, from the kind registry: no fun pools and no football playoff leagues (Q27). A null kind is a dynasty league. */
export const discordForKind = (kind: string | null | undefined): boolean => kindInfo(kind)?.discord ?? true;

/** A connected server posts unless the commissioner switched posting off. */
export const discordPostingOn = (settings: unknown): boolean => fieldAt(settings, "discord", "enabled") !== false;
/** A connected server mirrors league chat unless the commissioner turned that off. */
export const discordChatOn = (settings: unknown): boolean => fieldAt(settings, "discord", "events", "chat") !== false;

export const DISCORD_EVENTS = ["system", "trades", "waivers", "draft", "board", "injuries", "chat"] as const;
export type DiscordEvent = typeof DISCORD_EVENTS[number];
export const DISCORD_EVENT_LABELS: Record<DiscordEvent, string> = {
  system: "League updates: joins, rollover, lineup and IL alerts, commissioner notes",
  trades: "Trades offered, accepted, vetoed and completed",
  waivers: "Waiver runs, claims, adds and drops",
  draft: "Every draft pick and clock notice in #draft",
  board: "New board threads and polls",
  injuries: "IL moves for rostered players in #injuries",
  chat: "Every league chat message",
};
export interface DiscordSettings {
  webhookUrl: string | null;
  enabled: boolean;
  /** The webhook belongs to a Discord application, so link buttons are allowed. */
  buttons: boolean;
  events: Record<DiscordEvent, boolean>;
}
const WEBHOOK_RE = /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
export function isWebhookUrl(u: unknown): u is string { return typeof u === "string" && WEBHOOK_RE.test(u.trim()); }

export function resolveDiscordSettings(settings: unknown): DiscordSettings {
  const d = fieldAt(settings, "discord") ?? {};
  const url = fieldAt(d, "webhookUrl");
  const webhookUrl = isWebhookUrl(url) ? url.trim() : null;
  const events = {} as Record<DiscordEvent, boolean>;
  for (const e of DISCORD_EVENTS) { const on = fieldAt(d, "events", e); events[e] = on == null ? e !== "chat" : !!on; }
  return { webhookUrl, enabled: webhookUrl ? fieldAt(d, "enabled") !== false : false, buttons: !!fieldAt(d, "buttons"), events };
}

export function validateDiscordSettings(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return "discord settings must be an object";
  const v = raw as Record<string, unknown>;
  if (v.webhookUrl != null && v.webhookUrl !== "" && !isWebhookUrl(v.webhookUrl)) return "paste the full Discord webhook URL (it starts with https://discord.com/api/webhooks/)";
  if (v.enabled != null && typeof v.enabled !== "boolean") return "enabled must be boolean";
  if (v.buttons != null && typeof v.buttons !== "boolean") return "buttons must be boolean";
  if (v.events != null) {
    if (typeof v.events !== "object") return "events must be an object";
    const events = v.events as Record<string, unknown>;
    for (const k of Object.keys(events)) {
      if (!(DISCORD_EVENTS as readonly string[]).includes(k)) return `unknown Discord event ${k}`;
      if (typeof events[k] !== "boolean") return `event ${k} must be boolean`;
    }
  }
  return null;
}

/** The stored shape: a validated patch over what the league already has. */
export function normalizeDiscordSettings(v: unknown, cur?: unknown): DiscordSettings {
  const merged: Record<string, unknown> = { ...spreadOf(cur), ...spreadOf(v), events: { ...spreadOf(fieldAt(cur, "events")), ...spreadOf(fieldAt(v, "events")) } };
  if (merged.webhookUrl === "" || merged.webhookUrl == null) merged.webhookUrl = null;
  else merged.webhookUrl = String(merged.webhookUrl).trim();
  // The Posting On switch is stored as set, webhook or not: a league posting through a connected
  // server has no webhook, and its bot path reads `enabled !== false`.
  return { ...resolveDiscordSettings({ discord: merged }), enabled: merged.enabled !== false };
}

/** Only the tail of the webhook is shown back to the commissioner. */
export function maskWebhook(url: string | null): string | null {
  if (!url) return null;
  const tail = url.split("/").pop() ?? "";
  return `discord.com/api/webhooks/.../${tail.slice(0, 4)}...${tail.slice(-4)}`;
}

export type DiscordKind = "system" | "trade" | "waiver" | "board" | "chat" | "draft" | "rules" | "injury" | "tradeblock" | "commissioner" | "test";
export interface DiscordAction { label: string; url: string }
export interface DiscordField { name: string; value: string; inline?: boolean }
/** An interactive button the bot answers (custom_id is `<kind>:<action>:<id>[:<extra>]`); style 1 primary, 2 secondary, 3 success, 4 danger. */
export interface DiscordButton { label: string; customId: string; style?: 1 | 2 | 3 | 4 }
export interface DiscordPost {
  kind: DiscordKind; title: string; text: string; actions: DiscordAction[]; author?: string;
  /** Embed fields, up to 25 (richer cards, Sep 22). */ fields?: DiscordField[];
  /** Webhook avatar for chat lines: the team logo or the member's photo. */ avatarUrl?: string | null;
  /** Interactive buttons, up to five per row and five rows; only a bot post can carry them (connected server). */ buttons?: DiscordButton[];
  /** Remember the posted card under kind + refId so a later status change can edit it in place. */ remember?: { kind: string; refId: string };
  /** Open a discussion thread under the card with this name. */ threadName?: string;
  /** A chat line's teams, each with its manager's Discord id when linked: an @<team> in the line pings that member (discordChat.ts siteTextToDiscord). */ mentionables?: { name: string; discordUserId?: string | null }[];
  /** A chat line's chat channel (null or absent for the main one): the copy goes to the server channel it is paired with. */ chatChannelId?: string | null;
  /** A chat line from a commissioners-only channel: only a connected server's paired channel takes it, never the pasted webhook, which anyone in its channel reads. */ restricted?: boolean;
  /** A reply's first line in Discord: a quote of the line it answers (discordChat.ts replyQuoteLine). */ quote?: string | null;
}

export function eventFor(kind: DiscordKind): DiscordEvent {
  return kind === "trade" || kind === "tradeblock" || kind === "commissioner" ? "trades" : kind === "waiver" ? "waivers" : kind === "draft" ? "draft" : kind === "injury" ? "injuries" : kind === "board" ? "board" : kind === "chat" ? "chat" : "system";
}

/** Where a system chat line belongs and which screen its action opens. Trades and transactions live on every shell's League tab. */
export function classifyLine(text: string): { kind: DiscordKind; title: string; action: { label: string; tab: string } } {
  const t = String(text ?? "").toLowerCase();
  // The Fantrax Helper's changes line names settings such as the trade deadline; it is a settings line, not a trade.
  if (String(text ?? "").startsWith(HELPER_CHANGES_LINE_START)) return { kind: "system", title: "League settings", action: { label: "Open the league", tab: "league" } };
  if (/\btrade/.test(t)) {
    const title = /vetoed|rejected|declined|withdrawn|expired/.test(t) ? "Trade closed" : /executed|accepted|processed|completed|approved|went through/.test(t) ? "Trade completed" : "Trade offered";
    return { kind: "trade", title, action: { label: "Open trades", tab: "league" } };
  }
  if (/waiver|\bclaim|free agent|\badded\b|\bdropped\b|\bsigned\b|\breleased\b|\bfaab\b/.test(t)) return { kind: "waiver", title: /waiver run|waivers ran|processed/.test(t) ? "Waivers ran" : "Roster move", action: { label: "Open transactions", tab: "league" } };
  if (/\bboard\b|\bthread\b|\bpoll\b/.test(t)) return { kind: "board", title: "League board", action: { label: "Open the board", tab: "chat" } };
  if (/\bdraft\b/.test(t)) return { kind: "draft", title: "Draft", action: { label: "Open the draft", tab: "draft" } };
  if (/\bsettings\b|\bconstitution\b|\brules?\b/.test(t)) return { kind: "system", title: "League settings", action: { label: "Open the rules", tab: "rules" } };
  return { kind: "system", title: "League update", action: { label: "Open the league", tab: "" } };
}

/** Discord's silent-message flag (SUPPRESS_NOTIFICATIONS): the post lands and the channel shows unread, but no phone or desktop buzzes. */
export const DISCORD_SILENT = 1 << 12;
/**
 * The posts that notify like any message: a trade, the draft, and what a manager wrote (chat, a
 * board thread) or a commissioner must act on. Every other update posts quietly, so a league that brings its own
 * server over does not buzz its members for each waiver claim, injury or settings change.
 */
const NOTIFYING_KINDS: ReadonlySet<DiscordKind> = new Set<DiscordKind>(["trade", "draft", "chat", "board", "commissioner"]);
export function postsQuietly(kind: DiscordKind): boolean { return !NOTIFYING_KINDS.has(kind); }

export const DISCORD_COLORS: Record<DiscordKind, number> = { system: 0x1f6f5c, trade: 0xc2410c, waiver: 0x2563eb, board: 0x7c3aed, chat: 0x525252, draft: 0x7c3aed, rules: 0x1c3454, injury: 0xb45309, tradeblock: 0xc2410c, commissioner: 0x1c3454, test: 0x16a34a };

export function leagueLink(base: string, leagueId: string, tab = ""): string {
  return `${base.replace(/\/$/, "")}/leagues/fun/${leagueId}${tab ? `?tab=${encodeURIComponent(tab)}` : ""}`;
}

const clip = (s: string, n: number) => { const t = String(s ?? "").trim(); return t.length > n ? `${t.slice(0, n - 3)}...` : t; };

/** The one embed a card carries. */
export interface DiscordEmbed {
  title: string; description: string; url: string; color: number; footer: { text: string }; timestamp: string;
  author?: { name: string }; fields?: { name: string; value: string; inline: boolean }[];
}
/** A button under a card: one the bot answers (custom_id), or a link (style 5, url). */
export interface DiscordButtonComponent { type: 2; style: number; label: string; custom_id?: string; url?: string }
/** A row of up to five buttons. */
export interface DiscordButtonRow { type: 1; components: DiscordButtonComponent[] }
/** A card as Discord takes it, from a webhook or the bot. */
export interface DiscordPayload {
  username: string; embeds: DiscordEmbed[]; allowed_mentions: { parse: string[] };
  flags?: number; components?: DiscordButtonRow[];
}

/** The JSON Discord's webhook endpoint takes. */
export function buildPayload(p: DiscordPost, opts: { leagueName: string; leagueUrl: string; buttons: boolean; interactive?: boolean; now?: Date }): DiscordPayload {
  const actions = p.actions.slice(0, 5);
  const links = actions.map((a) => `[${a.label}](${a.url})`).join("  |  ");
  const description = [clip(p.text, 1800), links].filter(Boolean).join("\n\n");
  const embed: DiscordEmbed = {
    title: clip(p.title, 240), description, url: opts.leagueUrl, color: DISCORD_COLORS[p.kind],
    footer: { text: clip(opts.leagueName, 100) }, timestamp: (opts.now ?? new Date()).toISOString(),
  };
  if (p.author) embed.author = { name: clip(p.author, 200) };
  if (p.fields?.length) embed.fields = p.fields.slice(0, 25).map((f) => ({ name: clip(f.name, 256) || "\u200b", value: clip(f.value, 1024) || "\u200b", inline: !!f.inline }));
  const body: DiscordPayload = { username: `${siteName()}`, embeds: [embed], allowed_mentions: { parse: [] } };
  // On an edit Discord keeps the flag the card was sent with and ignores this one, so the same payload serves both.
  if (postsQuietly(p.kind)) body.flags = DISCORD_SILENT;
  const rows: DiscordButtonRow[] = [];
  // Interactive buttons ride only on bot posts (opts.interactive); a plain webhook cannot answer them.
  if (opts.interactive && p.buttons?.length) {
    const bs = p.buttons.slice(0, 25).map((b): DiscordButtonComponent => ({ type: 2, style: b.style ?? 1, label: clip(b.label, 80) || "Go", custom_id: b.customId.slice(0, 100) }));
    for (let i = 0; i < bs.length; i += 5) rows.push({ type: 1, components: bs.slice(i, i + 5) });
  }
  if (opts.buttons && actions.length && rows.length < 5) rows.push({ type: 1, components: actions.map((a) => ({ type: 2, style: 5, label: clip(a.label, 80), url: a.url })) });
  if (rows.length) body.components = rows;
  return body;
}
