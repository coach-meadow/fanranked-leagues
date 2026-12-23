import { siteName, onNameChange } from "../../league-site/identity";
/**
 * Connect a Discord Server, the five-step flow, pure: what each of a server's channels is suggested for,
 * what the commissioner's choices turn into (the connection's channel keys, the channels switched off, the private
 * ones switched on, and the feed channels FanRanked adds), which team a server member is suggested for, and how far
 * back a past-messages choice reaches. Every channel the whole league can see mirrors by default, a
 * private channel is off until the commissioner turns it on, an age-restricted channel is never mirrored, and the
 * commissioner decides whether any past messages come in (none is the default).
 *
 * The Discord calls are server/discord/setup.ts; pairing the chosen channels with the league's chat channels is
 * shared/hosted/discordChannels.ts.
 */
import { channelSlug } from "./chatChannels";
import { fieldAt } from "./jsonRead";
import { DISCORD_TEXT_CHANNEL, HIDDEN_CHANNEL_NAME, OFF_PREFIX, ON_PREFIX, everyoneCanView, type ServerChannel } from "./discordChannels";

// ── Step 2: what each channel is for ─────────────────────────────────────────

export const SETUP_USES = ["talk", "main", "updates", "trades", "waivers", "injuries"] as const;
export type SetupUse = (typeof SETUP_USES)[number];
const isSetupUse = (v: unknown): v is SetupUse => (SETUP_USES as readonly unknown[]).includes(v);
export let SETUP_USE_LABELS: Record<SetupUse, string> = {
  talk: "League Talk",
  main: `Main Chat (Your ${siteName()} Messages Go Here)`,
  updates: `League Updates From ${siteName()}`,
  trades: `Trade Updates From ${siteName()}`,
  waivers: `Waiver Updates From ${siteName()}`,
  injuries: `Injury Updates From ${siteName()}`,
}; onNameChange(() => { SETUP_USE_LABELS = {
  talk: "League Talk",
  main: `Main Chat (Your ${siteName()} Messages Go Here)`,
  updates: `League Updates From ${siteName()}`,
  trades: `Trade Updates From ${siteName()}`,
  waivers: `Waiver Updates From ${siteName()}`,
  injuries: `Injury Updates From ${siteName()}`,
}; });
/** The connection's channel key each use fills (server/discord/guild.ts CHANNEL_KEYS). League Talk fills none. */
export const USE_KEY: Record<Exclude<SetupUse, "talk">, string> = { main: "chat", updates: "league", trades: "trades", waivers: "waivers", injuries: "injuries" };

/** The names a channel is read by when FanRanked suggests what it is for. The first channel that matches a use takes it. */
const USE_NAMES: Record<Exclude<SetupUse, "talk">, readonly string[]> = {
  main: ["general", "chat"],
  updates: ["league", "league-updates", "announcements"],
  trades: ["trades"],
  waivers: ["waivers", "transactions"],
  injuries: ["injuries"],
};

/** What a channel of this name is suggested for, before any other channel has taken the use. */
export function suggestedUse(name: unknown): SetupUse {
  const slug = channelSlug(name);
  if (!slug) return "talk";
  for (const use of ["main", "updates", "trades", "waivers", "injuries"] as const) if (USE_NAMES[use].includes(slug)) return use;
  return "talk";
}

/**
 * Channels FanRanked keeps for itself in a server and adds when they are missing. Each has the connection key it
 * fills and the name it is made under; one that already exists by that name is taken as it is and never offered as a
 * choice. `private`: cut to the Commissioner role.
 */
export const OWN_CHANNELS: readonly { key: string; name: string; private?: boolean }[] = [
  { key: "trade-block", name: "trade-block" },
  { key: "rules", name: "rules" },
  { key: "commissioner", name: "commissioner", private: true },
];
/** Channels an earlier connection made that a new one keeps by name, without adding them: the draft feed and the board. */
export const KEPT_CHANNELS: readonly { key: string; name: string; type: number }[] = [
  { key: "draft", name: "draft", type: DISCORD_TEXT_CHANNEL },
  { key: "board", name: "board", type: DISCORD_TEXT_CHANNEL },
  { key: "voice", name: "draft room", type: 2 },
];
/** The feed a use needs when no channel was picked for it: the key it fills and the name the new channel gets. */
export const USE_CHANNELS: readonly { use: Exclude<SetupUse, "talk">; name: string }[] = [
  { use: "main", name: "chat" },
  { use: "updates", name: "league-updates" },
  { use: "trades", name: "trades" },
  { use: "waivers", name: "waivers" },
  { use: "injuries", name: "injuries" },
];

/** One of the server's text channels as step 2 lists it. */
export interface SetupChannelRow {
  id: string; name: string;
  /** Not visible to every member of the server. */
  isPrivate: boolean;
  ageRestricted: boolean;
  /** It mirrors: on by default for a channel everyone sees, off for a private one, never for an age-restricted one. */
  mirror: boolean;
  use: SetupUse;
  /** A private channel the FanRanked app has not been added to: nothing said there reaches FanRanked until the commissioner adds the app to it in Discord. */
  unseen: boolean;
  /** The switch cannot be turned on (age-restricted, or a private channel FanRanked is not in). */
  locked: boolean;
}

/** What step 2 says under a private channel the app is not in. Discord does not let an app add itself to one. */
export let UNSEEN_NOTE = `Private in Discord, and ${siteName()} is not in it yet. To mirror it, open the channel's settings in Discord, choose Permissions, and add the site's Discord app. Then check again.`; onNameChange(() => { UNSEEN_NOTE = `Private in Discord, and ${siteName()} is not in it yet. To mirror it, open the channel's settings in Discord, choose Permissions, and add the site's Discord app. Then check again.`; });

const ownNames = (): Set<string> => new Set([...OWN_CHANNELS.map((c) => c.name), ...KEPT_CHANNELS.filter((c) => c.type === DISCORD_TEXT_CHANNEL).map((c) => c.name)]);

/** The server's channels in the order Discord shows them: uncategorized first, then each category's, by position. */
export function inServerOrder<T extends ServerChannel>(server: readonly T[]): T[] {
  const cats = new Map(server.filter((c) => c.type === 4).map((c) => [c.id, c.position ?? 0]));
  const rank = (c: T): number => (c.parent_id && cats.has(c.parent_id) ? 1 + (cats.get(c.parent_id) ?? 0) : 0);
  return [...server].sort((a, b) => rank(a) - rank(b) || (a.position ?? 0) - (b.position ?? 0) || (a.id < b.id ? -1 : 1));
}

/**
 * Step 2's rows: every text channel the bot can see, in the server's order, each with what it is suggested for.
 * `current` is the connection's channels map when this server is already connected, so the screen opens on what is
 * set now rather than on suggestions. Channels FanRanked keeps for itself (the trade block, the rules, the
 * commissioners' channel, the draft feed, the board) are not choices and are left out. `unseen` are the private
 * channels the app cannot read (the caller asked Discord): each is off and locked until the app is added to it.
 */
export function setupChannelRows(server: readonly ServerChannel[], guildId: string, everyonePermissions: string | null | undefined, current?: Readonly<Record<string, string | undefined>> | null, unseen?: ReadonlySet<string> | null): SetupChannelRow[] {
  const own = ownNames();
  const text = inServerOrder(server).filter((c) => c.type === DISCORD_TEXT_CHANNEL && c.name !== HIDDEN_CHANNEL_NAME && !own.has(channelSlug(c.name) ?? ""));
  const taken = new Set<SetupUse>();
  const keyed = new Map<string, SetupUse>();
  for (const use of ["main", "updates", "trades", "waivers", "injuries"] as const) { const id = current?.[USE_KEY[use]]; if (id) keyed.set(id, use); }
  const connected = !!current && keyed.size > 0;
  return text.map((c) => {
    const isPrivate = !everyoneCanView(c, guildId, everyonePermissions);
    const ageRestricted = !!c.nsfw;
    let use: SetupUse = "talk";
    let mirror = !isPrivate && !ageRestricted;
    if (connected) {
      use = keyed.get(c.id) ?? "talk";
      mirror = !ageRestricted && (use !== "talk" || (isPrivate ? !!current?.[`${ON_PREFIX}${c.id}`] : !current?.[`${OFF_PREFIX}${c.id}`]));
    } else if (mirror) {
      const want = suggestedUse(c.name);
      if (want !== "talk" && !taken.has(want)) { use = want; taken.add(want); }
    }
    const blind = isPrivate && !!unseen?.has(c.id);
    return { id: c.id, name: c.name, isPrivate, ageRestricted, mirror: mirror && !blind, use, unseen: blind, locked: ageRestricted || blind };
  });
}

/** The commissioner's choice for one server channel. */
export interface SetupChoice { id: string; mirror: boolean; use: SetupUse }

/** A choice list as it arrives from a browser, cleaned: known uses only, one entry per channel id. Null when it is not a list. */
export function parseSetupChoices(raw: unknown): SetupChoice[] | null {
  if (!Array.isArray(raw)) return null;
  const out = new Map<string, SetupChoice>();
  for (const r of raw.slice(0, 500)) {
    const id = String(fieldAt(r, "id") ?? "");
    if (!/^\d{5,32}$/.test(id)) continue;
    const asked = fieldAt(r, "use");
    const use = isSetupUse(asked) ? asked : "talk";
    out.set(id, { id, mirror: fieldAt(r, "mirror") === true, use });
  }
  return Array.from(out.values());
}

export interface SetupConnectPlan {
  /** Connection keys the choices fill with a channel that exists (chat, league, trades, ...). */
  keys: Record<string, string>;
  /** Server channels switched off, to stay off on every later sync. */
  off: string[];
  /** Private server channels switched on, to mirror into a commissioners' channel. */
  on: string[];
  /** Channels FanRanked adds because the server has none for that job: the key each fills and its name. */
  make: { key: string; name: string; private?: boolean }[];
  /** What is wrong with the choices, as a sentence for the commissioner; null when they can be used. */
  problem: string | null;
}

/**
 * What the choices turn into. A channel that mirrors with a use other than League Talk fills that use's key; one use
 * may be picked once, and a private channel can only be League Talk (it becomes a commissioners' channel, never the
 * league's main chat or a feed the whole league reads). Every channel the commissioner left off is remembered, and
 * every job no channel does gets a new channel. An age-restricted channel is off whatever was sent, and so is a
 * private one the app is not in (`unseen`).
 */
export function planSetupConnect(server: readonly ServerChannel[], choices: readonly SetupChoice[], guildId: string, everyonePermissions?: string | null, unseen?: ReadonlySet<string> | null): SetupConnectPlan {
  const rows = new Map(setupChannelRows(server, guildId, everyonePermissions, null, unseen).map((r) => [r.id, r]));
  const plan: SetupConnectPlan = { keys: {}, off: [], on: [], make: [], problem: null };
  const picked = new Map<string, SetupChoice>(choices.filter((c) => rows.has(c.id)).map((c) => [c.id, c]));
  for (const row of rows.values()) {
    const choice = picked.get(row.id);
    // A channel the screen never showed a choice for keeps the default: on when everyone sees it, off when private.
    const mirror = !row.locked && (choice ? choice.mirror : row.mirror);
    const use: SetupUse = choice?.use ?? row.use;
    if (!mirror) { if (!row.isPrivate) plan.off.push(row.id); continue; }
    if (row.isPrivate) {
      if (use !== "talk") { plan.problem = plan.problem ?? `#${row.name} is private in Discord, so it can only be League Talk. Only commissioners will see it on ${siteName()}.`; continue; }
      plan.on.push(row.id);
      continue;
    }
    if (use === "talk") continue;
    const key = USE_KEY[use];
    if (plan.keys[key]) { plan.problem = plan.problem ?? `Two channels are set to ${SETUP_USE_LABELS[use]}. Pick one, and set the other to League Talk.`; continue; }
    plan.keys[key] = row.id;
  }
  // Channels FanRanked keeps for itself are taken by name when the server already has them.
  const byName = new Map<string, ServerChannel>();
  for (const c of inServerOrder(server)) { const slug = c.type === DISCORD_TEXT_CHANNEL && c.name !== HIDDEN_CHANNEL_NAME ? channelSlug(c.name) : null; if (slug && !byName.has(slug) && !c.nsfw) byName.set(slug, c); }
  for (const own of OWN_CHANNELS) { const have = byName.get(own.name); if (have) plan.keys[own.key] = have.id; }
  for (const kept of KEPT_CHANNELS) {
    const have = kept.type === DISCORD_TEXT_CHANNEL ? byName.get(kept.name) : server.find((c) => c.type === kept.type && c.name.toLowerCase() === kept.name);
    if (have) plan.keys[kept.key] = have.id;
  }
  for (const u of USE_CHANNELS) if (!plan.keys[USE_KEY[u.use]]) plan.make.push({ key: USE_KEY[u.use], name: u.name });
  for (const own of OWN_CHANNELS) if (!plan.keys[own.key]) plan.make.push({ key: own.key, name: own.name, ...(own.private ? { private: true } : {}) });
  return plan;
}

/** "FanRanked adds the channels this server is missing: #a, #b." Empty when there is nothing to add. */
export function addsLine(make: readonly { name: string }[]): string {
  return make.length ? `${siteName()} adds the channels this server is missing: ${make.map((m) => `#${m.name}`).join(", ")}.` : "This server already has a channel for every update.";
}

// ── Step 3: who each member is ───────────────────────────────────────────────

/** A member of the server, the parts the matching reads. */
export interface ServerMember { id: string; username: string; displayName?: string | null; nickname?: string | null; bot?: boolean }
export type MatchHow = "link" | "nickname" | "commissioner";
/** `team` is a franchise id, "none" for a member who is not in the league, or "" when nothing is set. */
export interface MemberMatchRow { id: string; username: string; nickname: string | null; team: string; how: MatchHow | null }

/** A name with case, spaces and punctuation taken out, so "2 Seamers!" and "2seamers" are the same team. */
export const plainName = (s: unknown): string => String(s ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

/**
 * The team a member is suggested for: the one their linked FanRanked account runs (when it runs exactly one here),
 * else the one team whose name is their server nickname or display name. Null when neither says.
 */
export function suggestTeam(member: ServerMember, teams: readonly { id: string; name: string; userId?: string | null }[], linkedUserId?: string | null): { team: string; how: "link" | "nickname" } | null {
  if (linkedUserId) {
    const mine = teams.filter((t) => t.userId === linkedUserId);
    if (mine.length === 1) return { team: mine[0].id, how: "link" };
  }
  for (const name of [member.nickname, member.displayName]) {
    const plain = plainName(name);
    if (!plain) continue;
    const hits = teams.filter((t) => plainName(t.name) === plain);
    if (hits.length === 1) return { team: hits[0].id, how: "nickname" };
  }
  return null;
}

/** What a saved match says, as the "How It Was Matched" column reads. */
export function matchHowText(row: Pick<MemberMatchRow, "team" | "how">): string {
  if (row.team === "none") return "Not in the league. Their messages show under their Discord name.";
  if (!row.team) return "Not matched yet";
  return row.how === "link" ? "Linked account" : row.how === "nickname" ? "Matched by nickname" : "Matched by you";
}

/**
 * The Managers role a save of the matches hands out or takes back: the bot's limits with Discord
 * are every league's, so a save acts for at most MATCH_ROLE_MEMBERS_MAX members (each one a membership check and a role
 * call), only for members of the server, and stops once Discord has refused MATCH_ROLE_REFUSALS_MAX calls. The cap is
 * every team of the biggest league (draftMath.ts TEAM_COUNT_MAX, 64) matched to two members.
 */
export const MATCH_ROLE_MEMBERS_MAX = 128;
export const MATCH_ROLE_REFUSALS_MAX = 3;

/** The commissioner's matches as they arrive from a browser: a team id, "none", or "" to clear. Null when not a list. */
export function parseMemberMatches(raw: unknown): { id: string; team: string }[] | null {
  if (!Array.isArray(raw)) return null;
  const out = new Map<string, { id: string; team: string }>();
  for (const r of raw.slice(0, 1000)) {
    const id = String(fieldAt(r, "id") ?? "");
    if (!/^\d{5,32}$/.test(id)) continue;
    const team = String(fieldAt(r, "team") ?? "");
    if (team !== "" && team !== "none" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(team)) continue;
    out.set(id, { id, team: team.toLowerCase() === "none" ? "none" : team.toLowerCase() });
  }
  return Array.from(out.values());
}

// ── Step 4: past messages ────────────────────────────────────────────────────

export const HISTORY_CHOICES = ["none", "d30", "d90", "season", "all"] as const;
export type HistoryChoice = (typeof HISTORY_CHOICES)[number];
export const isHistoryChoice = (v: unknown): v is HistoryChoice => (HISTORY_CHOICES as readonly string[]).includes(v as string);

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The first day of the league's season: its calendar's opening day, else Mar 1 of the season year. */
export function seasonStartDay(settings: unknown, seasonYear: number | null | undefined, now: Date = new Date()): string {
  const open = fieldAt(settings, "calendar", "openingDay");
  if (typeof open === "string" && ISO_DAY.test(open)) return open;
  return `${seasonYear && seasonYear > 2000 ? seasonYear : now.getUTCFullYear()}-03-01`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (iso: string): string => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;

export interface HistoryOption { id: HistoryChoice; label: string; desc: string }
/** Step 4's five choices, in order, with the season's own start in the wording. */
export function historyOptions(seasonStart: string): HistoryOption[] {
  return [
    { id: "none", label: "Do Not Import", desc: "Start fresh. Nothing older than today comes in." },
    { id: "d30", label: "Last 30 Days", desc: "Enough to keep current conversations whole." },
    { id: "d90", label: "Last 90 Days", desc: "The last three months of talk." },
    { id: "season", label: "This Season", desc: `Everything since ${dayLabel(seasonStart)}.` },
    { id: "all", label: "Everything", desc: "Back to the first message in each channel." },
  ];
}

const DAY_MS = 86_400_000;
/**
 * The oldest moment a choice brings in: a time for the windowed choices, null for Everything (no cutoff), and
 * undefined for Do Not Import (nothing comes in).
 */
export function historyCutoff(choice: HistoryChoice, now: Date, seasonStart: string): Date | null | undefined {
  if (choice === "none") return undefined;
  if (choice === "all") return null;
  if (choice === "d30") return new Date(now.getTime() - 30 * DAY_MS);
  if (choice === "d90") return new Date(now.getTime() - 90 * DAY_MS);
  return new Date(`${seasonStart}T00:00:00.000Z`);
}

const DISCORD_EPOCH = 1_420_070_400_000n;
/** The id Discord would give a message sent at this moment, for reading a channel's history from then backwards. */
export const snowflakeAt = (at: Date): string => String((BigInt(at.getTime()) - DISCORD_EPOCH) << 22n);
/** When a Discord id was made. */
export const snowflakeTime = (id: string): Date => new Date(Number((BigInt(id) >> 22n) + DISCORD_EPOCH));

/** One channel's place in an import: the oldest message read so far, what was read and saved, and whether it is done. */
export interface ImportChannelState { oldest: string | null; read: number; saved: number; done: boolean; note?: string }
/** A league's import as the connection keeps it, so a restart picks up where it stopped. */
export interface ImportState {
  choice: HistoryChoice;
  /** ISO time nothing older than is brought in; null for everything. */
  cutoff: string | null;
  /** The Discord id history is read backwards from: the moment the server was connected. */
  before: string;
  startedAt: string;
  channels: Record<string, ImportChannelState>;
  done: boolean;
  stopped?: boolean;
}

/** An import's state as the connection stores it (one string in the channels map), read back. Null when there is none or it is not ours. */
export function parseImportState(raw: unknown): ImportState | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const j = JSON.parse(raw);
    if (!j || typeof j !== "object" || !isHistoryChoice(j.choice) || typeof j.before !== "string" || typeof j.channels !== "object") return null;
    return j as ImportState;
  } catch { return null; }
}

/** What the settings panel and the flow's last screen say about an import. */
export interface ImportView { choice: HistoryChoice; running: boolean; done: boolean; stopped: boolean; read: number; saved: number; channels: number; channelsDone: number }
export function importView(state: ImportState, running: boolean): ImportView {
  const all = Object.values(state.channels);
  return {
    choice: state.choice, running: running && !state.done && !state.stopped, done: !!state.done, stopped: !!state.stopped,
    read: all.reduce((n, c) => n + c.read, 0), saved: all.reduce((n, c) => n + c.saved, 0), channels: all.length, channelsDone: all.filter((c) => c.done).length,
  };
}

/** One sentence on where an import stands. */
export function importLine(v: ImportView | null): string {
  if (!v) return "No past messages were imported.";
  const n = `${v.saved.toLocaleString("en-US")} ${v.saved === 1 ? "message" : "messages"}`;
  if (v.done) return `${n} imported from ${v.channels} ${v.channels === 1 ? "channel" : "channels"}.`;
  if (v.stopped) return `Import stopped. ${n} came in.`;
  return `Importing: ${n} so far, ${v.channelsDone} of ${v.channels} channels done. It keeps going if you leave this page.`;
}

// ── The flow's address ───────────────────────────────────────────────────────

export const SETUP_STEPS = ["server", "channels", "managers", "history", "review"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
export const SETUP_STEP_LABELS: Record<SetupStep, string> = { server: "Server", channels: "Channels", managers: "Managers", history: "Past Messages", review: "Review" };
export const isSetupStep = (v: unknown): v is SetupStep => (SETUP_STEPS as readonly string[]).includes(v as string);
/** The link param that opens the flow inside League Settings, and the one that carries the picked server through Discord's add-app screen. */
export const SETUP_PARAM = "discordSetup", SETUP_GUILD_PARAM = "guild";
/** Where the flow opens, from anywhere inside the league page. */
export const setupHref = (step: SetupStep = "server"): string => `?tab=settings&settings=league&group=messages&${SETUP_PARAM}=${step}`;
