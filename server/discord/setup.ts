/**
 * Connect a Discord Server, the five-step flow, the Discord side. The rules are pure
 * (shared/hosted/discordSetup.ts); connecting is guild.ts connectGuild in its "setup" mode; pairing the chosen
 * channels is channelSync.ts; the matches are memberMatch.ts; the past messages are historyImport.ts. This file is
 * what each step of the screen reads and the one call its last step makes.
 *
 * Nothing in Discord or on FanRanked changes before that last call: steps 2 to 4 only read.
 */
import { eq } from "drizzle-orm";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import { addsLine, historyOptions, importLine, isHistoryChoice, planSetupConnect, seasonStartDay, setupChannelRows, SETUP_USE_LABELS, type HistoryChoice, type ImportView, type SetupChannelRow, type SetupChoice } from "../../shared/hosted/discordSetup";
import { mirrorChoices } from "../../shared/hosted/discordChannels";
import { pairedChannels } from "../hosted/chatChannels";
import type { HostedDb } from "../hosted/core/db";
import { getGuild, getGuildChannels, getGuildRoles, thrownMessage } from "./api";
import { syncLeagueChannels } from "./channelSync";
import { connectGuild, guildConnection, GuildError, guildsReady, joinLinkedMembers, managedGuild, nudgeUnlinkedMembers, unseenPrivateChannels, type GuildConnection } from "./guild";
import { syncEventsInBackground } from "./events";
import { sendTestPost } from "../hosted/discord";
import { postRulesUpdate } from "../hosted/discordFeeds";
import { importProgress, startImport } from "./historyImport";
import { userAccessToken } from "./link";
import { memberList, memberMatchReady, saveMatches, type MemberList } from "./memberMatch";

type LeagueRef = { id: string; name: string; kind?: string | null; settings?: unknown; seasonYear?: number | null; leagueType?: string | null; teamCount?: number | null };

/**
 * What every connect ends with, whichever screen started it (the flow's last step, the old Connect button, or the
 * return from Discord's add-app screen): a welcome card in the league channel, the league's chat channels paired with
 * the server's before anything is said in them, the rules in #rules, every manager who already linked their Discord
 * seated under their team name, a nudge to the ones who have not, and the calendar's Discord events. Each step is
 * best effort. Returns how many managers were seated.
 */
export async function afterServerConnected(db: HostedDb, league: LeagueRef, franchises?: readonly { userId: string | null; name: string }[]): Promise<{ seated: number }> {
  const teams: readonly { userId: string | null; name: string }[] = franchises ?? (await db.select({ userId: hostedFranchises.userId, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)));
  await sendTestPost(db, league.id, league.name).catch(() => undefined);
  await syncLeagueChannels(db, league.id).catch((e: unknown) => console.warn("[discord-channels] sync on connect failed:", thrownMessage(e)));
  await postRulesUpdate(db, { id: league.id, name: league.name, settings: league.settings, leagueType: league.leagueType ?? null, teamCount: league.teamCount ?? null }).catch(() => undefined);
  const seated = await joinLinkedMembers(db, league.id, teams.map((f) => ({ userId: f.userId, name: f.name }))).catch(() => 0);
  await nudgeUnlinkedMembers(db, league.id, teams.map((f) => ({ userId: f.userId, name: f.name }))).catch(() => 0);
  syncEventsInBackground(db, league.id);
  return { seated };
}

/** The commissioner manages this server and the FanRanked app is in it; else a GuildError the route can show. */
async function reachableGuild(db: HostedDb, userId: string, guildId: string): Promise<{ id: string; name: string }> {
  if (!(await guildsReady(db))) throw new GuildError("not_ready", "Discord is not set up on this site yet");
  if (!/^\d{5,32}$/.test(String(guildId ?? ""))) throw new GuildError("bad_request", "Pick a server");
  const token = await userAccessToken(db, userId);
  if (!token) throw new GuildError("unlinked", "Connect your own Discord account first");
  await managedGuild(userId, token, guildId);
  try { return { id: guildId, name: (await getGuild(guildId)).name }; }
  catch { throw new GuildError("bot_missing", "Add the site's Discord app to that server first"); }
}

export interface SetupChannelsView {
  guildId: string; guildName: string;
  /** The league is already connected to this server, so the rows show what is set now. */
  connected: boolean;
  channels: SetupChannelRow[];
  uses: { key: string; label: string }[];
  /** What the suggested choices would add, for the line under the table before anything is changed. */
  adds: string[]; addsLine: string;
}

/** Step 2: the server's text channels with what each is suggested (or set) to be. Reads only. */
export async function setupChannels(db: HostedDb, league: LeagueRef, userId: string, guildId: string): Promise<SetupChannelsView> {
  const guild = await reachableGuild(db, userId, guildId);
  const server = await getGuildChannels(guildId);
  const everyone = (await getGuildRoles(guildId).catch(() => [])).find((r) => r.id === guildId)?.permissions ?? null;
  const conn = await guildConnection(db, league.id).catch(() => null);
  const mine = conn && conn.status === "connected" && conn.guildId === guildId ? conn : null;
  const unseen = await unseenPrivateChannels(server, guildId, everyone);
  const channels = setupChannelRows(server, guildId, everyone, mine ? (mine.channels as Record<string, string | undefined>) : null, unseen);
  const plan = planSetupConnect(server, channels.map((c) => ({ id: c.id, mirror: c.mirror, use: c.use })), guildId, everyone, unseen);
  return {
    guildId, guildName: guild.name, connected: !!mine, channels,
    uses: Object.entries(SETUP_USE_LABELS).map(([key, label]) => ({ key, label })),
    adds: plan.make.map((m) => m.name), addsLine: addsLine(plan.make),
  };
}

/** What a set of choices would add to the server, as the screen's line reads while switches are flipped. Reads only. */
export async function setupAdds(db: HostedDb, userId: string, guildId: string, choices: readonly SetupChoice[]): Promise<{ adds: string[]; addsLine: string; problem: string | null }> {
  await reachableGuild(db, userId, guildId);
  const server = await getGuildChannels(guildId);
  const everyone = (await getGuildRoles(guildId).catch(() => [])).find((r) => r.id === guildId)?.permissions ?? null;
  const plan = planSetupConnect(server, choices, guildId, everyone, await unseenPrivateChannels(server, guildId, everyone));
  return { adds: plan.make.map((m) => m.name), addsLine: addsLine(plan.make), problem: plan.problem };
}

/** Step 3: the server's members with the team saved or suggested for each. Reads only. */
export async function setupMembers(db: HostedDb, league: LeagueRef, userId: string, guildId: string, mirrorIds: readonly string[] = []): Promise<MemberList & { teams: { id: string; name: string }[] }> {
  await reachableGuild(db, userId, guildId);
  // The fallback reads recent authors from the channels that will mirror: the ones asked for, else the ones paired now.
  let channelIds = mirrorIds.filter((id) => /^\d{5,32}$/.test(id));
  if (!channelIds.length) channelIds = (await pairedChannels(db, league.id).catch(() => [])).map((c) => c.discordChannelId).filter((id): id is string => !!id);
  const list = await memberList(db, league.id, guildId, channelIds);
  const teams: { id: string; name: string }[] = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  teams.sort((a, b) => a.name.localeCompare(b.name));
  return { ...list, teams };
}

/** Step 4: the five choices, worded with this league's season start. */
export function setupHistory(league: LeagueRef, now: Date = new Date()): { options: ReturnType<typeof historyOptions>; seasonStart: string } {
  const seasonStart = seasonStartDay(league.settings, league.seasonYear ?? null, now);
  return { options: historyOptions(seasonStart), seasonStart };
}

export interface SetupPlan { guildId: string; channels: readonly SetupChoice[]; members?: readonly { id: string; team: string; /** "link" or "nickname"; anything else is saved as the commissioner's own match. */ how?: string | null; username?: string | null; nickname?: string | null }[]; history?: unknown }

export interface SetupSummary {
  serverName: string;
  mirrored: string[]; notMirrored: string[]; added: string[];
  matched: number; teams: number; matchingReady: boolean;
  history: HistoryChoice; historyLine: string; import: ImportView | null;
}

/** The connection's channels, as "What Was Set Up" names them. */
async function summaryOf(db: HostedDb, league: LeagueRef, conn: GuildConnection, input: { added: string[]; history: HistoryChoice; view: ImportView | null }): Promise<SetupSummary> {
  const server = await getGuildChannels(conn.guildId).catch(() => []);
  const paired = await pairedChannels(db, league.id).catch(() => []);
  const pairedIds = new Set(paired.map((c) => c.discordChannelId).filter(Boolean));
  const { off } = mirrorChoices(conn.channels as Record<string, string | undefined>);
  const teams: { id: string; userId: string | null }[] = await db.select({ id: hostedFranchises.id, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const list = await memberList(db, league.id, conn.guildId, []).catch(() => null);
  const matchedTeams = new Set((list?.members ?? []).map((m) => m.team).filter((t) => t && t !== "none"));
  return {
    serverName: conn.guildName ?? "your server",
    mirrored: paired.filter((c) => c.discordChannelId).map((c) => c.slug),
    notMirrored: server.filter((c) => c.type === 0 && !pairedIds.has(c.id) && (off.has(c.id) || !!c.nsfw)).map((c) => c.name),
    added: input.added,
    matched: matchedTeams.size, teams: teams.length, matchingReady: await memberMatchReady(db),
    history: input.history, historyLine: input.history === "none" ? "None. Mirroring starts today." : importLine(input.view), import: input.view,
  };
}

/**
 * Step 5, the one call that changes anything: connect the server with the commissioner's choices, do what every
 * connect ends with (afterServerConnected: the channels pair before any history lands), save the matches, and start
 * the import if one was asked for.
 */
export async function connectWithSetup(db: HostedDb, league: LeagueRef, userId: string, plan: SetupPlan, now: Date = new Date()): Promise<SetupSummary> {
  const history: HistoryChoice = isHistoryChoice(plan.history) ? plan.history : "none";
  const before = await getGuildChannels(plan.guildId).catch(() => []);
  const prior = await guildConnection(db, league.id).catch(() => null);
  // Change Channels on a league already connected to this server: the same connect, without a second welcome.
  const again = !!prior && prior.status === "connected" && prior.guildId === String(plan.guildId ?? "");
  const conn = await connectGuild(db, { id: league.id, name: league.name }, userId, { guildId: String(plan.guildId ?? ""), mode: "setup", setup: plan.channels });
  const beforeIds = new Set(before.map((c) => c.id));
  const added = (await getGuildChannels(conn.guildId).catch(() => [])).filter((c) => c.type === 0 && !beforeIds.has(c.id)).map((c) => c.name);
  if (again) await syncLeagueChannels(db, league.id).catch((e: unknown) => console.warn("[discord-channels] sync on connect failed:", thrownMessage(e)));
  else await afterServerConnected(db, league);
  if (plan.members?.length) await saveMatches(db, league.id, userId, plan.members);
  const view = history === "none" ? null : await startImport(db, league.id, history, { now, seasonStart: seasonStartDay(league.settings, league.seasonYear ?? null, now) });
  return summaryOf(db, league, (await guildConnection(db, league.id)) ?? conn, { added, history, view });
}

/** Where the league's import stands, for the settings panel and the flow's last screen. */
export async function setupImport(db: HostedDb, leagueId: string): Promise<{ import: ImportView | null; line: string }> {
  const view = await importProgress(db, leagueId);
  return { import: view, line: importLine(view) };
}

