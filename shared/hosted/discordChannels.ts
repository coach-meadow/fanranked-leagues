/**
 * Pairing a league's chat channels with the channels of its Discord server, pure. The two
 * sides show the same channel under the same name; every channel the whole league can see mirrors by default; a
 * channel that is private in Discord stays off; an age-restricted channel is never mirrored. The rows are
 * server/hosted/chatChannels.ts and the Discord calls server/discord/channelSync.ts; the channels themselves are
 * shared/hosted/chatChannels.ts.
 */
import { CHANNEL_MAX, channelSlug, type ChatChannel } from "./chatChannels";

export const DISCORD_TEXT_CHANNEL = 0;
/** The name Discord gives a channel the bot may not view, over the gateway. Never a channel of ours. */
export const HIDDEN_CHANNEL_NAME = "___hidden___";
const VIEW_CHANNEL = 1n << 10n;

/** A server channel as Discord sends it, the parts the pairing reads. */
export interface ServerChannel {
  id: string; name: string; type: number; position?: number | null; nsfw?: boolean | null; parent_id?: string | null;
  permission_overwrites?: { id: string; allow?: string | null; deny?: string | null }[] | null;
}

const bits = (v: string | null | undefined): bigint => { try { return BigInt(v ?? "0"); } catch { return 0n; } };

/**
 * Whether every member of the server can see a channel: the @everyone role's own permissions (its id is the server's
 * id), then the channel's overwrite for it. Unknown role permissions count as "can view", Discord's default.
 */
export function everyoneCanView(c: Pick<ServerChannel, "permission_overwrites">, guildId: string, everyonePermissions?: string | null): boolean {
  const base = everyonePermissions == null ? true : (bits(everyonePermissions) & VIEW_CHANNEL) !== 0n;
  const own = (c.permission_overwrites ?? []).find((o) => o.id === guildId);
  if (own && (bits(own.deny) & VIEW_CHANNEL) !== 0n) return false;
  if (own && (bits(own.allow) & VIEW_CHANNEL) !== 0n) return true;
  return base;
}

export type MirrorSkip = "not_text" | "hidden" | "nsfw" | "private" | "ours" | "cap" | "name" | "off" | "taken";

/** The connection's own record of the commissioner's choices (server/discord/guild.ts ChannelMap): `off:<id>` and `on:<id>`. */
export const OFF_PREFIX = "off:", ON_PREFIX = "on:";
/** The server channels the commissioner switched off, and the private ones they switched on, as the channels map holds them. */
export function mirrorChoices(keys: Readonly<Record<string, string | undefined>> | null | undefined): { off: Set<string>; on: Set<string> } {
  const off = new Set<string>(), on = new Set<string>();
  for (const [k, v] of Object.entries(keys ?? {})) {
    if (!v) continue;
    if (k.startsWith(OFF_PREFIX)) off.add(k.slice(OFF_PREFIX.length));
    else if (k.startsWith(ON_PREFIX)) on.add(k.slice(ON_PREFIX.length));
  }
  return { off, on };
}

/** Why a server channel is not mirrored on its own merits, or null when it qualifies. */
export function mirrorSkipReason(c: ServerChannel, guildId: string, everyonePermissions?: string | null): MirrorSkip | null {
  if (c.name === HIDDEN_CHANNEL_NAME) return "hidden";
  if (c.type !== DISCORD_TEXT_CHANNEL) return "not_text";
  if (c.nsfw) return "nsfw";
  if (!everyoneCanView(c, guildId, everyonePermissions)) return "private";
  return null;
}

/**
 * What decides whether a server channel may pair, besides the channel itself: the @everyone role's permissions, the
 * commissioner's two switches (`off`, `on`), and `taken`, the server channels another league's chat channel is paired
 * with already. A server channel carries one league's chat: a second league never pairs it.
 */
export interface PairRules { everyonePermissions?: string | null; off?: ReadonlySet<string>; on?: ReadonlySet<string>; taken?: ReadonlySet<string> }

/**
 * Why a server channel may not pair with one of a league's chat channels, or null when it may: switched off, paired
 * with another league's channel, age-restricted, hidden, not text, or private and not switched on by the commissioner.
 * The one test every pairing takes: the sync's plan below and a channel the commissioner adds on the site
 * (server/discord/channelSync.ts mirrorChannelAdded).
 */
export function pairSkipReason(c: ServerChannel, guildId: string, rules: PairRules = {}): MirrorSkip | null {
  if (rules.off?.has(c.id)) return "off";
  if (rules.taken?.has(c.id)) return "taken";
  const why = mirrorSkipReason(c, guildId, rules.everyonePermissions);
  return why === "private" && rules.on?.has(c.id) ? null : why;
}

/** A chat channel as the pairing reads it. */
export type PairableChannel = Pick<ChatChannel, "id" | "slug" | "kind" | "feedKey" | "isMain" | "isPrivate" | "position" | "archivedAt"> & { discordChannelId?: string | null };

/**
 * The server channels a connection already knows by key (hosted_discord_guilds.channels) and the chat channel each
 * pairs with: the server's chat channel is the league's main channel, and each feed pairs by what it carries.
 */
export const KEYED_PAIRS: readonly { key: string; pick: (c: PairableChannel) => boolean }[] = [
  { key: "chat", pick: (c) => c.isMain },
  { key: "league", pick: (c) => c.feedKey === "league" },
  { key: "trades", pick: (c) => c.feedKey === "trades" },
  { key: "waivers", pick: (c) => c.feedKey === "waivers" },
  { key: "injuries", pick: (c) => c.feedKey === "injuries" },
  { key: "trade-block", pick: (c) => c.feedKey === "trade-block" },
  { key: "rules", pick: (c) => c.feedKey === "rules" },
  { key: "commissioner", pick: (c) => c.feedKey === "commissioner" },
];
/** Server channels of ours that are never a chat channel: the draft room's and the board's. */
export const UNMIRRORED_KEYS: readonly string[] = ["draft", "board", "voice"];

export interface ChannelPairPlan {
  /** Chat channels that take a (new) server channel. */
  pair: { channelId: string; discordChannelId: string }[];
  /** Chat channels that take their server channel's name. */
  rename: { channelId: string; slug: string }[];
  /** Server channels that become a new talk channel; `isPrivate` for a private one the commissioner switched on. */
  create: { slug: string; discordChannelId: string; position: number; isPrivate?: boolean }[];
  /** Talk channels paired with a private server channel that are not commissioners-only yet. */
  makePrivate: string[];
  /** Chat channels whose server channel is gone, hidden, private or age-restricted now. */
  unpair: string[];
  skipped: { discordChannelId: string; name: string; reason: MirrorSkip }[];
}

/**
 * What it takes to make a league's chat channels match its server. In order: the channels the connection knows by
 * key; pairings that still hold; each paired channel takes the server's name unless another live channel has it; then
 * every other qualifying text channel, in the server's order, pairs with an unpaired talk channel of the same name or
 * becomes a new one, up to `max` channels in all. Running it again on its own result plans nothing.
 *
 * `off` are server channels the commissioner switched off: never paired, and unpaired if they were. `on` are private
 * server channels the commissioner switched on: they mirror like any other, into a channel only commissioners see.
 * `taken` are server channels another league has paired: never paired here, by key or by name. A pair this league
 * already holds is left as it is.
 */
export function planChannelPairs(site: readonly PairableChannel[], server: readonly ServerChannel[], keys: Readonly<Record<string, string | undefined>>, guildId: string, opts: PairRules & { max?: number } = {}): ChannelPairPlan {
  const max = opts.max ?? CHANNEL_MAX;
  const off = opts.off ?? new Set<string>();
  const elsewhere = opts.taken ?? new Set<string>();
  // Why a server channel is not mirrored, with the commissioner's two switches and the other leagues' pairs read in.
  const skip = (c: ServerChannel): MirrorSkip | null => pairSkipReason(c, guildId, opts);
  const isPrivate = (c: ServerChannel): boolean => mirrorSkipReason(c, guildId, opts.everyonePermissions) === "private";
  const live = site.filter((c) => !c.archivedAt);
  const byId = new Map(server.filter((c) => c.name !== HIDDEN_CHANNEL_NAME).map((c) => [c.id, c]));
  const want = new Map<string, string>(); // chat channel id -> server channel id
  const claimed = new Set<string>();
  const plan: ChannelPairPlan = { pair: [], rename: [], create: [], unpair: [], skipped: [], makePrivate: [] };

  // 1. The channels the connection knows by key. Ours whatever their permissions: #commissioner is private on purpose.
  for (const { key, pick } of KEYED_PAIRS) {
    const id = keys[key];
    const ch = id ? byId.get(id) : undefined;
    if (!id || !ch || ch.type !== DISCORD_TEXT_CHANNEL || ch.nsfw || off.has(id)) continue;
    const mine = live.find((c) => pick(c) && !want.has(c.id));
    if (!mine || (elsewhere.has(id) && mine.discordChannelId !== id)) continue;
    want.set(mine.id, id);
    claimed.add(id);
  }
  for (const key of UNMIRRORED_KEYS) { const id = keys[key]; if (id) claimed.add(id); }

  // 2. Pairings that still hold. One this league holds already stays, whatever another league did since.
  for (const c of live) {
    if (want.has(c.id) || !c.discordChannelId) continue;
    const ch = byId.get(c.discordChannelId);
    if (ch && !claimed.has(ch.id) && pairSkipReason(ch, guildId, { ...opts, taken: undefined }) === null) { want.set(c.id, ch.id); claimed.add(ch.id); }
  }
  for (const c of live) if (c.discordChannelId && !want.has(c.id)) plan.unpair.push(c.id);

  // 3. A paired channel takes the server channel's name, unless another live channel has it.
  const slugs = new Map(live.map((c) => [c.id, c.slug]));
  const taken = () => new Set(slugs.values());
  for (const [channelId, discordId] of want) {
    const target = channelSlug(byId.get(discordId)?.name);
    if (!target || target === slugs.get(channelId) || taken().has(target)) continue;
    slugs.set(channelId, target);
    plan.rename.push({ channelId, slug: target });
  }

  // 4. Every other qualifying text channel, in the server's order.
  let count = live.length;
  let position = live.reduce((m, c) => Math.max(m, c.position), -1) + 1;
  const rest = server.filter((c) => !claimed.has(c.id)).sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || (a.id < b.id ? -1 : 1));
  for (const ch of rest) {
    const why = skip(ch);
    if (why === "not_text") continue; // categories, voice, forums: nothing to say about them
    if (why) { plan.skipped.push({ discordChannelId: ch.id, name: ch.name, reason: why }); continue; }
    const slug = channelSlug(ch.name);
    if (!slug) { plan.skipped.push({ discordChannelId: ch.id, name: ch.name, reason: "name" }); continue; }
    const priv = isPrivate(ch);
    // A private server channel never becomes the league's main channel; a public one never takes a commissioners' channel.
    const twin = live.find((c) => !want.has(c.id) && c.kind === "talk" && (priv ? !c.isMain : !c.isPrivate) && slugs.get(c.id) === slug);
    if (twin) { want.set(twin.id, ch.id); claimed.add(ch.id); continue; }
    if (count >= max) { plan.skipped.push({ discordChannelId: ch.id, name: ch.name, reason: "cap" }); continue; }
    let free = slug;
    for (let n = 2; taken().has(free) || plan.create.some((x) => x.slug === free); n++) free = `${slug.slice(0, 36)}-${n}`;
    plan.create.push({ slug: free, discordChannelId: ch.id, position: position++, ...(priv ? { isPrivate: true } : {}) });
    claimed.add(ch.id);
    count++;
  }

  for (const [channelId, discordChannelId] of want) {
    const mine = live.find((c) => c.id === channelId);
    if (mine?.discordChannelId !== discordChannelId) plan.pair.push({ channelId, discordChannelId });
    // A talk channel whose server channel is private is the commissioners' on the site too. Ours by key (the
    // commissioner feed) already are, and the main channel is never private.
    const ch = byId.get(discordChannelId);
    if (mine && ch && mine.kind === "talk" && !mine.isMain && !mine.isPrivate && isPrivate(ch)) plan.makePrivate.push(channelId);
  }
  return plan;
}

/** Whether a plan changes anything. */
export const planIsEmpty = (p: ChannelPairPlan): boolean => !p.pair.length && !p.rename.length && !p.create.length && !p.unpair.length && !p.makePrivate.length;

/** Where a paired channel opens in Discord. */
export const discordChannelUrl = (guildId: string, channelId: string): string => `https://discord.com/channels/${guildId}/${channelId}`;
