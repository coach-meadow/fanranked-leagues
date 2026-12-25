import { siteName, siteAddress } from "../../league-site/identity";
/**
 * The draft in #draft. Every draft-room event the engine appends
 * to hosted_draft_events is mirrored into the league's #draft channel: picks
 * (autopicks flagged), who is on the clock with a mention of the linked manager
 * and Discord's live countdown, pauses, resumes, the start and a finish card.
 * For a slow draft this is the whole experience: the channel is the log and the
 * mention replaces refreshing.
 *
 * The engine calls `afterDraftChange` once per committed transaction; this reads
 * the events it has not mirrored yet. Progress is remembered in
 * hosted_discord_messages (kind "draft", refId "<draftId>:<seq>"), so a restart
 * never replays and a draft already underway when a server connects starts from
 * its latest events only. Nothing here throws into the engine.
 */
import { and, asc, desc, eq, gt, inArray, like, notInArray } from "drizzle-orm";
import { discordText as md } from "@shared/hosted/discordChat";
import { hostedDrafts, hostedDraftSelections, hostedFranchises, hostedLeagues, hostedDraftEvents } from "../../shared/models/hostedLeagues";
import { hostedDiscordMessages, userDiscordLinks } from "../../shared/models/hostedDiscord";
import { players } from "../../shared/models/players";
import { overallToRoundSlot } from "../../shared/hosted/draftMath";
import { resolveDiscordSettings, discordForKind, discordPostingOn, DISCORD_COLORS } from "../../shared/hosted/discord";
import type { HostedDb } from "../hosted/core/db";
import { guildConnection, guildsReady, type GuildConnection } from "./guild";
import { postCard } from "./post";
import { linkButton, row } from "./interactions";
import { notDemoLeague } from "../hosted/demoLeagues";

const SITE = (process.env.PUBLIC_SITE_URL || `${siteAddress()}`).replace(/\/$/, "");
export const draftRoomUrl = (draftId: string) => `${SITE}/leagues/draft/${draftId}`;
/** Discord renders `<t:unix:R>` as "in 3 hours" and keeps it live. */
export const relTime = (iso: string | Date) => `<t:${Math.floor(new Date(iso).getTime() / 1000)}:R>`;
const absTime = (iso: string | Date) => `<t:${Math.floor(new Date(iso).getTime() / 1000)}:f>`;

/**
 * What the feed reads off a draft event's payload. Each event type writes its own few of these (the draft engine owns
 * the payloads); the fields are typed as the event that carries them writes them.
 */
interface DraftEventPayload {
  pickNo: number; round?: number; slotInRound?: number; franchiseId?: string | null; playerId?: string | null; madeBy?: string;
  count?: number; deadline?: string | Date | null; totalPicks?: number; franchiseA?: string | null; franchiseB?: string | null;
  source?: string; body?: unknown; displayName?: unknown;
}
export interface DraftEventRow { seq: number; type: string; payload: unknown; createdAt: Date }
const payloadOf = (e: DraftEventRow): DraftEventPayload => (e.payload ?? {}) as DraftEventPayload;
export interface FeedNames { team: (fid: string | null | undefined) => string; player: (pid: string | null | undefined) => string; mention: (fid: string | null | undefined) => string | null }

/** Pure: the lines one batch of events becomes. Exported for tests. */
export function renderDraftEvents(events: DraftEventRow[], teamCount: number, names: FeedNames, draftId: string, opts: { offline?: boolean } = {}): { lines: string[]; mentions: string[]; card: { title: string; text: string } | null } {
  const lines: string[] = [];
  const mentions: string[] = [];
  let card: { title: string; text: string } | null = null;
  const slot = (pickNo: number, round?: number, s?: number) => {
    const p = round && s ? { round, slotInRound: s } : overallToRoundSlot(pickNo, Math.max(1, teamCount));
    return `Pick ${pickNo} (R${p.round}.${p.slotInRound})`;
  };
  for (const e of events) {
    const p = payloadOf(e);
    switch (e.type) {
      // Offline draft: held elsewhere; the results post here as the commissioner enters them, nobody is on a clock.
      case "draft_started": card = opts.offline
        ? { title: "Offline draft results", text: "The commissioner is entering the results of the draft. Picks post here as they go in." }
        : { title: "The draft is on", text: `Picks post here as they happen. Whoever is on the clock gets a mention.` }; break;
      case "pick_made": lines.push(`${slot(p.pickNo, p.round, p.slotInRound)}: **${md(names.team(p.franchiseId))}** takes **${md(names.player(p.playerId))}**${p.madeBy === "autopick" ? " (autopick)" : p.madeBy === "commissioner" ? " (commissioner)" : ""}.`); break;
      case "pick_passed": lines.push(`${slot(p.pickNo)}: **${md(names.team(p.franchiseId))}** passed${p.madeBy === "autopick" ? " (clock ran out)" : ""}.`); break;
      case "keepers_loaded": if (Number(p.count) > 0) lines.push(`${p.count} keeper${Number(p.count) === 1 ? "" : "s"} fill their rounds on the board.`); break;
      case "clock_started": {
        const m = names.mention(p.franchiseId);
        if (m) mentions.push(m);
        lines.push(`${slot(p.pickNo)}: **${md(names.team(p.franchiseId))}** is on the clock${m ? ` ${m}` : ""}${p.deadline ? `, due ${relTime(p.deadline)}` : ""}.`);
        break;
      }
      case "paused": lines.push("The draft is paused."); break;
      case "resumed": lines.push(`The draft is back on${p.deadline ? `, the pick is due ${relTime(p.deadline)}` : ""}.`); break;
      case "undo": lines.push(`Pick ${p.pickNo} was undone: ${md(names.player(p.playerId))} is back in the pool.`); break;
      case "draft_completed": card = { title: "The draft is complete", text: `${p.totalPicks ?? ""} picks made. Rosters are set on ${siteName()}.`.replace(/^ /, "") }; break;
      case "seat_reassigned": lines.push(`Draft seats swapped: ${md(names.team(p.franchiseA))} and ${md(names.team(p.franchiseB))}.`); break;
      case "chat": if (p.source !== "discord" && p.body) lines.push(`**${md(String(p.displayName ?? "A manager").slice(0, 60))}**: ${md(String(p.body).replace(/\s+/g, " ").slice(0, 400))}`); break; // draft-room chat, both ways
      default: break; // keepers_loaded, auction lots: not mirrored
    }
  }
  return { lines, mentions, card };
}

async function lastMirroredSeq(db: HostedDb, leagueId: string, draftId: string): Promise<number | null> {
  const [m] = await db.select({ refId: hostedDiscordMessages.refId }).from(hostedDiscordMessages)
    .where(and(eq(hostedDiscordMessages.leagueId, leagueId), eq(hostedDiscordMessages.kind, "draft"), like(hostedDiscordMessages.refId, `${draftId}:%`)))
    .orderBy(desc(hostedDiscordMessages.createdAt)).limit(1);
  const n = m?.refId ? Number(String(m.refId).split(":")[1]) : NaN;
  return Number.isFinite(n) ? n : null;
}

async function namesFor(db: HostedDb, leagueId: string, playerIds: readonly (string | null | undefined)[]): Promise<FeedNames> {
  const fr: { id: string; name: string; userId: string | null }[] = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId));
  const teams = new Map<string, string>(fr.map((f) => [f.id, f.name]));
  const userIds = fr.map((f) => f.userId).filter(Boolean) as string[];
  const links: { userId: string; discordUserId: string }[] = userIds.length ? await db.select({ userId: userDiscordLinks.userId, discordUserId: userDiscordLinks.discordUserId }).from(userDiscordLinks).where(inArray(userDiscordLinks.userId, userIds)).catch(() => []) : [];
  const discordByUser = new Map<string, string>(links.map((l) => [l.userId, l.discordUserId]));
  const userByFid = new Map<string, string | null>(fr.map((f) => [f.id, f.userId]));
  const ids = [...new Set(playerIds.filter((id): id is string => !!id))];
  const ps: { id: string; name: string; team: string | null; positions: string[] }[] = ids.length ? await db.select({ id: players.id, name: players.name, team: players.team, positions: players.positions }).from(players).where(inArray(players.id, ids)) : [];
  const pl = new Map<string, string>(ps.map((p) => [p.id, `${p.name}${p.positions ? ` (${String(p.positions).split(",")[0]}${p.team ? `, ${p.team}` : ""})` : p.team ? ` (${p.team})` : ""}`]));
  return {
    team: (fid) => (fid && teams.get(fid)) || "A team",
    player: (pid) => (pid && pl.get(pid)) || "a player",
    mention: (fid) => { const u = fid ? userByFid.get(fid) : null; const d = u ? discordByUser.get(u) : null; return d ? `<@${d}>` : null; },
  };
}

/** Mirror everything the engine appended since the last mirrored event. Called after each committed draft transaction. */
export async function mirrorDraft(db: HostedDb, draftId: string): Promise<{ posted: number }> {
  if (!(await guildsReady(db))) return { posted: 0 };
  const [draft] = await db.select({ id: hostedDrafts.id, leagueId: hostedDrafts.leagueId, draftOrder: hostedDrafts.draftOrder, mode: hostedDrafts.mode }).from(hostedDrafts).where(eq(hostedDrafts.id, draftId));
  if (!draft) return { posted: 0 };
  const conn = await guildConnection(db, draft.leagueId);
  if (!conn || conn.status !== "connected") return { posted: 0 };
  const [league] = await db.select({ kind: hostedLeagues.kind, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, draft.leagueId));
  if (!league || !discordForKind(league.kind)) return { posted: 0 };
  const ds = resolveDiscordSettings(league.settings);
  if (!discordPostingOn(league.settings) || !ds.events.draft) return { posted: 0 };

  const since = await lastMirroredSeq(db, draft.leagueId, draftId);
  // Room Chat reactions never post, so they stay out of the read: a run of them would fill the 100-row
  // batch, post nothing, leave the cursor where it was and hold back the pick behind them.
  // An auction's nominations and bids are the same.
  const mirrored = notInArray(hostedDraftEvents.type, ["reaction", "nomination_open", "lot_opened", "bid"]);
  const rows: DraftEventRow[] = since != null
    ? await db.select({ seq: hostedDraftEvents.seq, type: hostedDraftEvents.type, payload: hostedDraftEvents.payload, createdAt: hostedDraftEvents.createdAt }).from(hostedDraftEvents).where(and(eq(hostedDraftEvents.draftId, draftId), gt(hostedDraftEvents.seq, since), mirrored)).orderBy(asc(hostedDraftEvents.seq)).limit(100)
    // First time for this draft: only what just happened, never the whole history.
    : await db.select({ seq: hostedDraftEvents.seq, type: hostedDraftEvents.type, payload: hostedDraftEvents.payload, createdAt: hostedDraftEvents.createdAt }).from(hostedDraftEvents).where(and(eq(hostedDraftEvents.draftId, draftId), gt(hostedDraftEvents.createdAt, new Date(Date.now() - 20_000)), mirrored)).orderBy(asc(hostedDraftEvents.seq)).limit(100);
  if (!rows.length) return { posted: 0 };
  const lastSeq = rows[rows.length - 1].seq;
  const teamCount = Array.isArray(draft.draftOrder) ? draft.draftOrder.length : 0;
  const names = await namesFor(db, draft.leagueId, rows.flatMap((r) => [payloadOf(r).playerId]).filter(Boolean));
  const out = renderDraftEvents(rows, teamCount, names, draftId, { offline: draft.mode === "offline" });
  const remember = { kind: "draft", refId: `${draftId}:${lastSeq}` };
  let posted = 0;
  if (out.card) {
    const text = out.card.title === "The draft is complete" ? `${out.card.text}\n\n${await firstRoundLines(db, draftId, names)}` : out.card.text;
    const r = await postCard(db, draft.leagueId, "draft", { content: out.card.title === "The draft is on" && conn.roleId ? `<@&${conn.roleId}>` : undefined, embeds: [{ title: out.card.title, description: text.slice(0, 3900), color: DISCORD_COLORS.draft, timestamp: new Date().toISOString() }], components: [row(linkButton("Open the draft room", draftRoomUrl(draftId)))], allowed_mentions: { roles: conn.roleId ? [conn.roleId] : [] } }, out.lines.length ? undefined : remember, conn);
    if (r.sent) posted++;
  }
  if (out.lines.length) {
    const content = out.lines.join("\n").slice(0, 1950);
    const r = await postCard(db, draft.leagueId, "draft", { content, allowed_mentions: { users: out.mentions.map((m) => m.replace(/[<@>]/g, "")) } }, remember, conn);
    if (r.sent) posted++;
  }
  return { posted };
}

async function firstRoundLines(db: HostedDb, draftId: string, names: FeedNames): Promise<string> {
  const rows: { pickNo: number; franchiseId: string; playerId: string }[] = await db.select({ pickNo: hostedDraftSelections.pickNo, franchiseId: hostedDraftSelections.franchiseId, playerId: hostedDraftSelections.playerId }).from(hostedDraftSelections)
    .where(and(eq(hostedDraftSelections.draftId, draftId), eq(hostedDraftSelections.round, 1))).orderBy(asc(hostedDraftSelections.pickNo));
  if (!rows.length) return "";
  const ids = rows.map((r) => r.playerId);
  const ps: { id: string; name: string }[] = await db.select({ id: players.id, name: players.name }).from(players).where(inArray(players.id, ids));
  const pn = new Map<string, string>(ps.map((p) => [p.id, p.name]));
  return `**First round**\n${rows.map((r) => `${r.pickNo}. ${names.team(r.franchiseId)}: ${pn.get(r.playerId) ?? "a player"}`).join("\n")}`.slice(0, 1800);
}

/** Fire-and-forget hook for the engine: never throws, never blocks the caller. */
export function afterDraftChange(db: HostedDb, draftId: string): void {
  mirrorDraft(db, draftId).catch((e) => console.warn("[discord-draft] mirror failed:", e?.message ?? e));
}

/**
 * Ten minutes out: "the draft starts soon, join the Draft Room" in #draft with the Managers role
 * mentioned. Runs every few minutes from the jobs registry; remembered per draft so it posts once.
 */
export async function announceDraftsStartingSoon(db: HostedDb, nowMs = Date.now()): Promise<{ announced: number }> {
  if (!(await guildsReady(db))) return { announced: 0 };
  const soon = new Date(nowMs + 15 * 60_000), notYet = new Date(nowMs + 2 * 60_000);
  const drafts = await db.select({ id: hostedDrafts.id, leagueId: hostedDrafts.leagueId, scheduledAt: hostedDrafts.scheduledAt, mode: hostedDrafts.mode, rounds: hostedDrafts.rounds }).from(hostedDrafts).where(and(eq(hostedDrafts.status, "scheduled"), notDemoLeague(hostedDrafts.leagueId)));
  let announced = 0;
  for (const d of drafts) {
    if (!d.scheduledAt || d.mode === "offline") continue; // an offline draft has no start to announce
    const at = new Date(d.scheduledAt);
    if (at > soon || at < notYet) continue;
    const [done] = await db.select({ id: hostedDiscordMessages.id }).from(hostedDiscordMessages).where(and(eq(hostedDiscordMessages.leagueId, d.leagueId), eq(hostedDiscordMessages.kind, "draft_soon"), eq(hostedDiscordMessages.refId, d.id))).limit(1);
    if (done) continue;
    const conn: GuildConnection | null = await guildConnection(db, d.leagueId);
    if (!conn || conn.status !== "connected") continue;
    const voice = conn.channels.voice ? ` Join <#${conn.channels.voice}>.` : "";
    const r = await postCard(db, d.leagueId, "draft", {
      content: conn.roleId ? `<@&${conn.roleId}>` : undefined,
      embeds: [{ title: "The draft starts soon", description: `Starts ${relTime(at)} (${absTime(at)}).${voice} ${d.mode === "slow" ? "Slow draft: each pick has its own clock and posts here." : "Live draft: picks post here as they happen."}`, color: DISCORD_COLORS.draft }],
      components: [row(linkButton("Open the draft room", draftRoomUrl(d.id)))],
      allowed_mentions: { roles: conn.roleId ? [conn.roleId] : [] },
    }, { kind: "draft_soon", refId: d.id }, conn);
    if (r.sent) announced++;
  }
  return { announced };
}
