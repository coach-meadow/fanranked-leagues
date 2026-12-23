/**
 * The chat bridge's rules, pure: how a Discord message reads as league chat lines (mentions, emoji,
 * pictures, length), how a league chat line reads in Discord (who it pings), which Discord reactions are one of the
 * site's six, and when the bot holds a reaction for the site. The I/O around them is server/discord/chatIn.ts (in),
 * server/hosted/discord.ts (out) and server/hosted/leagueChat.ts (the chat rows). Message length and the six reactions
 * themselves stay in leagueChat.ts.
 */
import { CHAT_MAX, chatImagePath, isLeagueChatReaction, mentionKey, mentionPattern } from "./leagueChat";

// ── Discord to the site ──────────────────────────────────────────────────────

/** What a Discord message's markup points at, by id: members, channels and roles as the league names them. */
export interface DiscordNames { users: Record<string, string>; channels: Record<string, string>; roles: Record<string, string> }

/**
 * A Discord message's words as the site shows them: `<@id>` becomes `@name`, `<#id>` `#channel`, `<@&id>` `@role`
 * (the league's Managers role is named "everyone", so it reads and notifies as @everyone), and a custom emoji
 * `<:name:id>` becomes `:name:`. An id nobody named reads as a plain "@member", "#channel" or "@role".
 */
export function discordTextToSite(content: string, names: DiscordNames): string {
  return String(content ?? "")
    .replace(/<@!?(\d+)>/g, (_m, id: string) => `@${names.users[id] ?? "member"}`)
    .replace(/<@&(\d+)>/g, (_m, id: string) => `@${names.roles[id] ?? "role"}`)
    .replace(/<#(\d+)>/g, (_m, id: string) => `#${names.channels[id] ?? "channel"}`)
    .replace(/<a?:(\w+):\d+>/g, (_m, name: string) => `:${name}:`);
}

/** What a too-long message's last line ends with. */
export const CONTINUES_NOTE = "(continues in Discord)";
/** The most chat lines one Discord message's words become. */
export const DISCORD_TEXT_LINES = 4;

/**
 * Words too long for one chat line, as consecutive lines cut between words (a single word longer than a line is cut
 * where the line ends). Past `maxLines` the last line says the rest is in Discord. Empty text is no lines.
 */
export function splitChatText(text: string, max: number = CHAT_MAX, maxLines: number = DISCORD_TEXT_LINES): string[] {
  let rest = String(text ?? "").trim();
  const out: string[] = [];
  while (rest && out.length < maxLines) {
    if (rest.length <= max) { out.push(rest); rest = ""; break; }
    const last = out.length === maxLines - 1;
    const room = last ? max - CONTINUES_NOTE.length - 1 : max;
    const window = rest.slice(0, room + 1);
    const at = window.search(/\s\S*$/); // the last break at or before `room`
    const cut = at > room / 2 ? at : room;
    const line = rest.slice(0, cut).trimEnd();
    out.push(last ? `${line} ${CONTINUES_NOTE}` : line);
    rest = last ? "" : rest.slice(cut).trimStart();
  }
  return out;
}

/** A picture's chat line, or null when its address would not fit on one (a cut address shows a broken picture). */
export const imageLine = (url: string, max: number = CHAT_MAX): string | null => {
  const line = `[image] ${url}`;
  return /^https?:\/\/\S+$/.test(url) && line.length <= max ? line : null;
};

/**
 * A Discord message as league chat lines: its words (translated, split when long) and then one line per picture, so
 * each picture is a line of its own and the chat draws it. No words and no pictures is no lines.
 */
export function discordMessageLines(content: string, imageUrls: readonly string[], names: DiscordNames): string[] {
  const words = splitChatText(discordTextToSite(content, names));
  const pictures = imageUrls.map((u) => imageLine(u)).filter((l): l is string => !!l);
  return [...words, ...pictures];
}

// ── The site to Discord ──────────────────────────────────────────────────────

/** A team a chat line can @mention, with its manager's Discord id when they linked one. */
export interface Mentionable { name: string; discordUserId?: string | null }
/** Discord's allowed_mentions for a chat line: only the members and the one role named here are pinged. */
export interface ChatPings { parse: []; users: string[]; roles: string[] }

/**
 * Text a person typed (a team, league or player name, a note, a chat line, a thread) as Discord shows it, literally
 *: markdown characters are escaped, so "[text](url)" is never a link, `*`, `_`, `~`, a backtick and `|`
 * never format, a line never turns into a quote, a heading or a list, "<@id>" is never a mention, and @everyone and
 * @here never ping. The one helper for every place the bot writes user text; the bot's own words around it keep their
 * markdown. Not for an embed's author or footer, or a thread or button name, which Discord never formats.
 */
export function discordText(v: unknown): string {
  return String(v ?? "")
    .replace(/[\\*_~`|[\]<]/g, "\\$&")
    .replace(/^(\s*)([>#-])/gm, "$1\\$2")
    .replace(/@(everyone|here)\b/gi, "@\u200b$1");
}

/** A chat line for a plain webhook post, which makes no pings: literal (discordText), a picture line as it is. */
export const chatLineForDiscord = (body: string): string => (chatImagePath(String(body ?? "")) ? String(body) : discordText(body));

/**
 * A league chat line as Discord posts it: `@<team>` becomes that manager's Discord mention when they linked an
 * account, and `@everyone` the league's Managers role when the server has one, so Discord pings the same people the
 * site notifies. Everything else stays as written. The longest team name wins where one name starts another
 * ("@Bobcats" is never "@Bob" plus "cats"), and a team with no linked manager keeps its plain text.
 */
export function siteTextToDiscord(body: string, teams: readonly Mentionable[], managersRoleId: string | null | undefined): { content: string; pings: ChatPings } {
  const byName = new Map<string, Mentionable>();
  for (const t of teams) { const key = mentionKey(t.name); if (key && !byName.has(key)) byName.set(key, t); }
  const users = new Set<string>(), roles = new Set<string>();
  const pattern = mentionPattern(Array.from(byName.keys()));
  // A picture line ("[image] /api/images/<id>") is the site's own marker, so it goes as it is; it names nobody.
  if (chatImagePath(String(body ?? ""))) return { content: String(body), pings: { parse: [], users: [], roles: [] } };
  // Everything a mention does not turn into a ping reads literally in Discord (discordText), as it did on the site.
  const text = String(body ?? "");
  let content = "";
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    const whole = m[0], team = m[1] as string | undefined;
    content += discordText(text.slice(last, m.index));
    last = m.index! + whole.length;
    if (team === undefined) {
      if (!managersRoleId) { content += discordText(whole); continue; }
      roles.add(managersRoleId);
      content += `<@&${managersRoleId}>`;
      continue;
    }
    const id = byName.get(mentionKey(team))?.discordUserId;
    if (!id) { content += discordText(whole); continue; }
    users.add(id);
    content += `<@${id}>`;
  }
  content += discordText(text.slice(last));
  return { content, pings: { parse: [], users: Array.from(users).slice(0, 100), roles: Array.from(roles) } };
}

/** How much of the answered line a reply quotes in Discord. */
export const REPLY_QUOTE_CHARS = 100;

/**
 * The first line of a reply's Discord copy: who it answers and the start of what they said, as a quote. A webhook
 * cannot make a real Discord reply, so the quote is how the copy says which line it answers. Pings in it are plain
 * text: the copy's allowed_mentions name only who the reply itself mentions.
 */
export function replyQuoteLine(who: string | null | undefined, body: string | null | undefined): string {
  const said = String(body ?? "").replace(/\s+/g, " ").trim();
  const text = said.length > REPLY_QUOTE_CHARS ? `${said.slice(0, REPLY_QUOTE_CHARS).trimEnd()}...` : said;
  return `> ${discordText(String(who ?? "").trim() || "Manager")}: ${text ? discordText(text) : "a picture"}`;
}

// ── Reactions ────────────────────────────────────────────────────────────────

/** Skin tones and the emoji presentation selector: a thumbs up in any tone is the site's thumbs up. */
const TONE = /[\u{1F3FB}-\u{1F3FF}\u{FE0F}]/gu;

/** The site reaction a Discord reaction stands for, or null: a custom emoji (it has an id) or one outside the six. */
export function siteReactionFor(emoji: { id?: string | null; name?: string | null } | null | undefined): string | null {
  if (!emoji || emoji.id || !emoji.name) return null;
  const plain = emoji.name.replace(TONE, "");
  return isLeagueChatReaction(plain) ? plain : null;
}

/**
 * Whether the bot should hold this reaction on the Discord copy. A webhook cannot react as a member, so the bot's one
 * reaction stands for everyone who reacted on the site and not in Discord: a `discord:<id>` reactor is already
 * counted there, and so is a linked manager whose Discord account is among the message's reactors.
 */
export function botReactionWanted(siteReactors: readonly string[], discordReactors: readonly string[], discordIdOf: Readonly<Record<string, string | undefined>>): boolean {
  const inDiscord = new Set(discordReactors);
  return siteReactors.some((r) => !r.startsWith("discord:") && !(discordIdOf[r] && inDiscord.has(discordIdOf[r]!)));
}

// ── Message ids ──────────────────────────────────────────────────────────────

/** Whether Discord id `a` is newer than `b`: ids are 64-bit counters, too wide to compare as numbers. */
export function newerDiscordId(a: string, b: string | null | undefined): boolean {
  if (!b) return true;
  try { return BigInt(a) > BigInt(b); } catch { return false; }
}

/** Messages oldest first, by id. */
export function oldestFirst<T extends { id: string }>(messages: readonly T[]): T[] {
  return [...messages].sort((x, y) => (x.id === y.id ? 0 : newerDiscordId(x.id, y.id) ? 1 : -1));
}
