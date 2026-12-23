/**
 * Who a Discord member is in a league (Connect a Discord Server, Nov 10 2026): the team the commissioner matched
 * them to, kept in hosted_discord_members (migration 0126, probed). The suggestions are pure
 * (shared/hosted/discordSetup.ts); this reads the server's members, saves the commissioner's choices, and answers
 * the two questions the chat asks: who does this member speak as, and is their line one nobody has matched yet.
 *
 * A linked FanRanked account always wins over a row here, so linked managers need no row at all.
 */
import { and, eq, inArray } from "drizzle-orm";
import { MATCH_ROLE_MEMBERS_MAX, MATCH_ROLE_REFUSALS_MAX, suggestTeam, type MatchHow, type MemberMatchRow, type ServerMember } from "../../shared/hosted/discordSetup";
import { hostedDiscordMembers, userDiscordLinks } from "../../shared/models/hostedDiscord";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import type { HostedDb } from "../hosted/core/db";
import { tableExists } from "../hosted/schemaProbe";
import { addMemberRole, DiscordApiError, getChannelMessages, getGuildChannels, isGuildMember, listGuildMembers, removeMemberRole } from "./api";
import { guildConnection } from "./guild";
import { linkForDiscordUser } from "./link";

/** Whether this database can hold matches (migration 0126). */
export async function memberMatchReady(db: HostedDb): Promise<boolean> {
  return tableExists(db, "hosted_discord_members");
}

export interface SavedMatch { discordUserId: string; franchiseId: string | null; notInLeague: boolean; matchedHow: string }

/** Every match the league has saved, by Discord account. Empty before 0126. */
export async function savedMatches(db: HostedDb, leagueId: string): Promise<Map<string, SavedMatch>> {
  if (!(await memberMatchReady(db))) return new Map();
  const rows: SavedMatch[] = await db.select({ discordUserId: hostedDiscordMembers.discordUserId, franchiseId: hostedDiscordMembers.franchiseId, notInLeague: hostedDiscordMembers.notInLeague, matchedHow: hostedDiscordMembers.matchedHow })
    .from(hostedDiscordMembers).where(eq(hostedDiscordMembers.leagueId, leagueId));
  return new Map(rows.map((r) => [r.discordUserId, r]));
}

/**
 * Each team's matched server member, by team: who an @<team> in league chat pings when the team's manager has not
 * linked an account. A team matched to two members names the first. Empty before 0126.
 */
export async function matchedDiscordIds(db: HostedDb, leagueId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const m of (await savedMatches(db, leagueId)).values()) if (m.franchiseId && !m.notInLeague && !out.has(m.franchiseId)) out.set(m.franchiseId, m.discordUserId);
  return out;
}

/**
 * The team a member with no linked account speaks as: the one the commissioner matched them to, when that team is
 * still in the league. Null when there is no match, they were set aside as not in the league, or before 0126.
 */
export async function matchedTeamName(db: HostedDb, leagueId: string, discordUserId: string): Promise<string | null> {
  if (!(await memberMatchReady(db))) return null;
  const [row] = await db.select({ name: hostedFranchises.name })
    .from(hostedDiscordMembers).innerJoin(hostedFranchises, and(eq(hostedFranchises.id, hostedDiscordMembers.franchiseId), eq(hostedFranchises.leagueId, hostedDiscordMembers.leagueId)))
    .where(and(eq(hostedDiscordMembers.leagueId, leagueId), eq(hostedDiscordMembers.discordUserId, discordUserId), eq(hostedDiscordMembers.notInLeague, false))).limit(1);
  return row?.name ?? null;
}

/**
 * The `discord:<id>` authors in a league that nobody has matched: no row, or a row with neither a team nor the
 * not-in-the-league mark. The chat tags their lines "Not Matched to a Team". Empty before 0126, so a database
 * without the table tags nothing.
 */
export async function unmatchedAuthors(db: HostedDb, leagueId: string, authorIds: readonly string[]): Promise<Set<string>> {
  const discordIds = Array.from(new Set(authorIds.filter((u) => u.startsWith("discord:")).map((u) => u.slice(8))));
  if (!discordIds.length || !(await memberMatchReady(db))) return new Set();
  const saved = await savedMatches(db, leagueId);
  return new Set(discordIds.filter((id) => { const m = saved.get(id); return !m || (!m.franchiseId && !m.notInLeague); }).map((id) => `discord:${id}`));
}

export interface MemberList { members: MemberMatchRow[]; /** Discord would not list the server's members, so this is only the ones FanRanked has seen. */ partial: boolean; ready: boolean }

/**
 * The server's members as step 3 lists them, each with the team saved for them, else the one suggested. Listing a
 * server's members needs the privileged Server Members intent; when Discord refuses, the list is the managers who
 * linked an account plus whoever wrote one of the last hundred messages in each channel given, and `partial` says so.
 */
export async function memberList(db: HostedDb, leagueId: string, guildId: string, mirroredChannelIds: readonly string[]): Promise<MemberList> {
  const teams: { id: string; name: string; userId: string | null }[] = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId));
  const userIds = teams.map((t) => t.userId).filter((u): u is string => !!u);
  const links: { userId: string; discordUserId: string; username: string; globalName: string | null }[] = userIds.length && (await tableExists(db, "user_discord_links"))
    ? await db.select({ userId: userDiscordLinks.userId, discordUserId: userDiscordLinks.discordUserId, username: userDiscordLinks.discordUsername, globalName: userDiscordLinks.discordGlobalName }).from(userDiscordLinks).where(inArray(userDiscordLinks.userId, userIds))
    : [];
  const linkedUser = new Map(links.map((l) => [l.discordUserId, l.userId]));

  let partial = false;
  const seen = new Map<string, ServerMember>();
  try {
    for (const m of await listGuildMembers(guildId)) {
      if (!m.user || m.user.bot) continue;
      seen.set(m.user.id, { id: m.user.id, username: m.user.username, displayName: m.user.global_name ?? null, nickname: m.nick ?? null });
    }
  } catch (e) {
    if (!(e instanceof DiscordApiError)) throw e;
    partial = true;
    for (const l of links) seen.set(l.discordUserId, { id: l.discordUserId, username: l.username, displayName: l.globalName, nickname: null });
    // Only the chosen server's own channels are read: a channel id from any other server is never asked for.
    const own = new Set(mirroredChannelIds.length ? (await getGuildChannels(guildId).catch(() => [])).map((c) => c.id) : []);
    for (const channelId of mirroredChannelIds.filter((id) => own.has(id)).slice(0, 30)) {
      const recent = await getChannelMessages(channelId, { limit: 100 }).catch(() => []);
      for (const msg of recent) {
        const a = msg.author;
        if (!a || a.bot || msg.webhook_id || seen.has(a.id)) continue;
        seen.set(a.id, { id: a.id, username: a.username, displayName: a.global_name ?? null, nickname: msg.member?.nick ?? null });
      }
    }
  }

  const ready = await memberMatchReady(db);
  const saved = await savedMatches(db, leagueId);
  const teamIds = new Set(teams.map((t) => t.id));
  const members: MemberMatchRow[] = Array.from(seen.values()).map((m) => {
    const hint = suggestTeam(m, teams, linkedUser.get(m.id) ?? null);
    // A linked account speaks as its own team whatever was saved, so the screen shows that.
    if (hint?.how === "link") return { id: m.id, username: m.username, nickname: m.nickname ?? m.displayName ?? null, team: hint.team, how: "link" };
    const row = saved.get(m.id);
    if (row?.notInLeague) return { id: m.id, username: m.username, nickname: m.nickname ?? m.displayName ?? null, team: "none", how: "commissioner" };
    if (row?.franchiseId && teamIds.has(row.franchiseId)) return { id: m.id, username: m.username, nickname: m.nickname ?? m.displayName ?? null, team: row.franchiseId, how: (row.matchedHow === "nickname" ? "nickname" : "commissioner") as MatchHow };
    return { id: m.id, username: m.username, nickname: m.nickname ?? m.displayName ?? null, team: hint?.team ?? "", how: hint?.how ?? null };
  });
  members.sort((a, b) => (a.team ? 0 : 1) - (b.team ? 0 : 1) || a.username.localeCompare(b.username));
  return { members, partial, ready };
}

/**
 * Save the commissioner's matches: a team, "none" for a member who is not in the league, or "" to clear one. A team
 * that is not this league's is refused; a member whose linked account already names their team needs no row. `how`
 * says where each match came from, for the screen's "How It Was Matched". Returns how many rows were written or
 * cleared; 0 before 0126.
 *
 * A member matched to a team also gets the server's Managers role, so an @everyone in league chat reaches them as it
 * does a manager who linked an account; a match that is cleared or set to "not in the league" takes it back, unless
 * the member holds it through a linked account. Best effort: a role Discord refuses never fails the save. The role
 * reaches only members of the server, for at most MATCH_ROLE_MEMBERS_MAX members a save, and stops once Discord has
 * refused MATCH_ROLE_REFUSALS_MAX calls (shared/hosted/discordSetup.ts).
 */
export async function saveMatches(db: HostedDb, leagueId: string, byUserId: string, matches: readonly { id: string; team: string; /** "link" or "nickname"; anything else is saved as the commissioner's own match. */ how?: string | null; username?: string | null; nickname?: string | null }[]): Promise<{ saved: number; ready: boolean }> {
  if (!(await memberMatchReady(db))) return { saved: 0, ready: false };
  const teamRows: { id: string }[] = await db.select({ id: hostedFranchises.id }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId));
  const teams = new Set<string>(teamRows.map((t) => t.id));
  const conn = await guildConnection(db, leagueId).catch(() => null);
  const role = conn && conn.status === "connected" && conn.roleId ? { guildId: conn.guildId, id: conn.roleId } : null;
  const before = role ? await savedMatches(db, leagueId) : new Map<string, SavedMatch>();
  // The server's members, listed once; null when Discord will not list them (or lists the most it gives), and each is asked for.
  let members: Set<string> | null | undefined;
  let acted = 0, refused = 0;
  const refusal = (e: unknown): boolean => e instanceof DiscordApiError && (e.status === 401 || e.status === 403 || e.status === 429);
  const inServer = async (guildId: string, discordUserId: string): Promise<boolean> => {
    if (members === undefined) members = await listGuildMembers(guildId).then((ms) => (ms.length >= 1000 ? null : new Set(ms.map((m) => m.user?.id).filter((id): id is string => !!id)))).catch(() => null);
    if (members) return members.has(discordUserId);
    try { return await isGuildMember(guildId, discordUserId); } catch (e) { if (refusal(e)) refused++; return false; }
  };
  const roleCall = async (discordUserId: string, call: (guildId: string, discordUserId: string, roleId: string) => Promise<void>): Promise<void> => {
    if (!role || acted >= MATCH_ROLE_MEMBERS_MAX || refused >= MATCH_ROLE_REFUSALS_MAX) return;
    acted++;
    if (!(await inServer(role.guildId, discordUserId))) return;
    try { await call(role.guildId, discordUserId, role.id); } catch (e) { if (refusal(e)) refused++; }
  };
  // Only a member this league had matched to a team can lose the role here: the screen sends every unmatched member too.
  const dropRole = async (discordUserId: string): Promise<void> => {
    if (!role || !before.get(discordUserId)?.franchiseId) return;
    if (await linkForDiscordUser(db, discordUserId).catch(() => null)) return;
    await roleCall(discordUserId, removeMemberRole);
  };
  let saved = 0;
  for (const m of matches) {
    const mine = and(eq(hostedDiscordMembers.leagueId, leagueId), eq(hostedDiscordMembers.discordUserId, m.id));
    if (m.team === "") { await db.delete(hostedDiscordMembers).where(mine); await dropRole(m.id); saved++; continue; }
    if (m.how === "link") continue;
    const notInLeague = m.team === "none";
    if (!notInLeague && !teams.has(m.team)) continue;
    const values = {
      leagueId, discordUserId: m.id, username: m.username ? m.username.slice(0, 64) : null, nickname: m.nickname ? m.nickname.slice(0, 64) : null,
      franchiseId: notInLeague ? null : m.team, notInLeague, matchedHow: m.how === "nickname" ? "nickname" : "commissioner", matchedByUser: byUserId, updatedAt: new Date(),
    };
    await db.insert(hostedDiscordMembers).values(values).onConflictDoUpdate({ target: [hostedDiscordMembers.leagueId, hostedDiscordMembers.discordUserId], set: values });
    if (notInLeague) await dropRole(m.id);
    else await roleCall(m.id, addMemberRole);
    saved++;
  }
  return { saved, ready: true };
}
