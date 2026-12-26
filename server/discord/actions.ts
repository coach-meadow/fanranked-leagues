import { siteName } from "../../league-site/identity";
/**
 * What a button or slash command does (integration phase 2b, Sep 22 2026).
 * Every action resolves the member's league and franchise the same way the
 * site's routes do, then calls the same engine function, so permissions,
 * audits and notifications are identical whichever side the click came from.
 * Replies are short Discord messages: an embed for a view, a line for an act.
 */
import { amountAssetText } from "@shared/hosted/trades";
import { discordText as md } from "@shared/hosted/discordChat";
import { and, eq, inArray, ilike, desc } from "drizzle-orm";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedDraftPicks, type HostedLeague, type HostedFranchise, type HostedDraft } from "../../shared/models/hostedLeagues";
import { leagueTypeLabelOf } from "../../shared/hosted/leagueType";
import { applyPick, ownerForPick, totalPicksOf, pauseDraft, resumeDraft } from "../hosted/draftEngine";
import { resolveDraftPool, type PoolFilter } from "../hosted/pool";
import { relTime, draftRoomUrl } from "./draftFeed";
import { hostedTrades, type TradeAsset } from "../../shared/models/hostedTransactions";
import { players, type DbPlayer } from "../../shared/models/players";
import { fieldAt, spreadOf } from "@shared/hosted/jsonRead";
import { isReserveSlot, isMinorsSlot } from "../../shared/hosted/rosterSlots";
import { resolveCopies, holdState } from "../../shared/hosted/playerPool";
import type { HostedDb } from "../hosted/core/db";
import type { MessageEmbed, MessagePayload } from "./api";
import type { DiscordLink } from "./link";
import { optionValue, subcommand, select, row, button, linkButton, ButtonStyle, packCustomId, disableAll, textModal, modalValue, type Interaction, type DiscordUserLite, type CustomId } from "./interactions";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { blockOf, changeTradeBlock } from "../hosted/tradeBlock";
import { WHO_WON_FIELD, whoWonTally } from "../hosted/discord";
import { acceptTrade, declineTrade, voteOnTrade, proposeTrade, counterTrade, acceptDropsNeeded, bidLeft, commissionerResolveTrade } from "../hosted/transactionEngine";
import { tradePage } from "../hosted/tradePage";
import { lockTrade } from "../hosted/tradeRows";
import { etDate } from "../hosted/scoring/statSync";
import { h2hStandings, seasonStandings, currentWeek, previewWeek } from "../hosted/seasonEngine";
import { lineupPlayers, leagueLineupIssues, isBenchSlot } from "../hosted/lineupIntel";
import { isCoCommissioner } from "../hosted/fun/gaps";
import { earliestLockMs } from "../hosted/fun/daySchedule";
import { playerCard, type CardLine } from "../hosted/fun/playerCard";
import { leagueNumberOf } from "../hosted/fun/leagueNumber";
import { discordForKind } from "../../shared/hosted/discord";
import { pickViolationFor } from "../hosted/draftLegality";
import { lookupPlayerFacts } from "../hosted/fun/playerFacts";
import { guildConnection } from "./guild";
import { clockNow } from "../lib/clock";
import { outsideContest } from "../hosted/outsideContest";
import { claimDecidesAt, claimPoolFor, moveBidSystem, bidLeftShort, bidLimitOf, type BidLimit } from "../../shared/hosted/waivers";
import { WAIVERS_SET_LINE, waiverSetIds } from "@shared/hosted/commishOverrides";
import { undoAny } from "../hosted/auctionEngine";
import { openTeam } from "../hosted/orphans";
import { setNote, NOTE_MAX } from "../hosted/fun/commish";
import { dynastyRosterMove, moveTimingRead } from "../hosted/fun/rosterMove";
import { isDynasty } from "../hosted/fun/dynastyShell";
import { resolveReviewPolicy, offerExpiresAtMs, TRADE_DAY_NOTE, TRADE_GOES_THROUGH_AT } from "../../shared/hosted/transactions";
import { seatMask } from "../hosted/lineupVisibility";
import { settingsViewerOf } from "../hosted/leagueApi";
import { ownedFranchises } from "../hosted/actingFranchise";
import { attachCoManagers, managedTeamsWhere } from "../hosted/teamManagers";
import { periodRecord } from "../../shared/hosted/matchupOrder";

export interface ActionContext { db: HostedDb; interaction: Interaction; link: DiscordLink; discordUser: DiscordUserLite; guildLeagueId: string | null; site: string }
export interface ComponentResult { edit?: MessagePayload; note?: string; follow?: MessagePayload }

const NAVY = 0x1c3454, GREEN = 0x498a28, ORANGE = 0xc2410c, PURPLE = 0x7c3aed;
const fmtTime = (d: Date | string | number) => new Date(d).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }) + " ET";
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// ── Membership ───────────────────────────────────────────────────────────────

/** `owned`: every team the member runs here, first by draft position (multiple teams per manager, Sep 26 2026). */
interface Membership { league: HostedLeague; franchises: Franchise[]; mine: Franchise | null; owned: Franchise[]; isCommissioner: boolean }
/** A team's row with its co-managers on it, as attachCoManagers leaves it. */
type Franchise = HostedFranchise & { coManagerUserIds?: readonly string[] | null };
/** A membership that acts for a team. */
type Seated = Membership & { mine: Franchise };
const seated = (m: Membership): m is Seated => !!m.mine;

// The rows of buttons and menus a card carries.
type Row = ReturnType<typeof row>;
type Button = ReturnType<typeof button> | ReturnType<typeof linkButton>;
type SelectOption = Parameters<typeof select>[2][number];
type PlayerInfo = Pick<DbPlayer, "id" | "name" | "team" | "positions">;
type TradeRow = typeof hostedTrades.$inferSelect;
/** The assets on a trade's payload, `payload?.assets ?? []`. */
const assetsOf = (payload: unknown) => (fieldAt(payload, "assets") ?? []) as TradeAsset[];

// The team a multi-team manager last named in a command, per member and league, so the buttons and
// menus on that command's card act for the same team. Half an hour, like the builders.
const teamChoices = new Map<string, { fid: string; at: number }>();
const TEAM_CHOICE_TTL_MS = 30 * 60_000;
function rememberTeam(userId: string, leagueId: string, fid: string) {
  for (const [k, v] of Array.from(teamChoices.entries())) if (Date.now() - v.at > TEAM_CHOICE_TTL_MS) teamChoices.delete(k);
  teamChoices.set(`${userId}:${leagueId}`, { fid, at: Date.now() });
}
function rememberedTeam(userId: string, leagueId: string): string | null {
  const c = teamChoices.get(`${userId}:${leagueId}`);
  if (!c || Date.now() - c.at > TEAM_CHOICE_TTL_MS) return null;
  return c.fid;
}

/** A member's own team by name (exact, then partial, ignoring case) or id; null when none matches. Pure, exported for tests. */
export function matchOwnedTeam<T extends { id: string; name: string }>(owned: T[], q: string): T | null {
  const s = q.trim().toLowerCase();
  if (!s) return null;
  return owned.find((f) => f.id === q.trim()) ?? owned.find((f) => String(f.name).toLowerCase() === s) ?? owned.find((f) => String(f.name).toLowerCase().includes(s)) ?? null;
}

async function membership(db: HostedDb, leagueId: string, userId: string): Promise<Membership | null> {
  const [league]: HostedLeague[] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  // Discord is for full-season leagues only: pools never answer a command or a button.
  if (!league || !discordForKind(league.kind)) return null;
  // Co-managers run their team from Discord too, as on the website and in the app.
  const franchises = await attachCoManagers<Franchise>(db, await db.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)), [leagueId]);
  const owned = ownedFranchises(franchises, userId);
  // The team named last in a command (for its card's buttons), else the first team.
  const remembered = rememberedTeam(userId, leagueId);
  const mine = (remembered ? owned.find((f) => f.id === remembered) : null) ?? owned[0] ?? null;
  const isCommissioner = league.commissionerUserId === userId || isCoCommissioner(league, userId);
  if (!mine && !isCommissioner) return null;
  return { league, franchises, mine, owned, isCommissioner };
}

/** The same membership acting as one of the member's own teams. */
function actingAs(m: Seated, fid: string | null | undefined): Seated;
function actingAs(m: Membership, fid: string | null | undefined): Membership;
function actingAs(m: Membership, fid: string | null | undefined): Membership {
  const f = fid ? m.owned.find((x) => x.id === fid) : null;
  return f ? { ...m, mine: f } : m;
}

type LeagueListRow = Pick<HostedLeague, "id" | "name" | "kind" | "leagueType" | "state" | "seasonYear" | "commissionerUserId" | "settings">;

/** Every league the member runs a team in or commissions, newest season first. */
export async function leaguesFor(db: HostedDb, userId: string): Promise<{ id: string; name: string; kind: string; state: string; seasonYear: number }[]> {
  // The leagues where they run a team, as its owner or a co-manager (teamManagers.ts), as the League home reads them.
  const owned: { leagueId: string }[] = await db.select({ leagueId: hostedFranchises.leagueId }).from(hostedFranchises).where(await managedTeamsWhere(db, userId));
  const ids = owned.map((r) => r.leagueId);
  const rows: LeagueListRow[] = await db.select({ id: hostedLeagues.id, name: hostedLeagues.name, kind: hostedLeagues.kind, leagueType: hostedLeagues.leagueType, state: hostedLeagues.state, seasonYear: hostedLeagues.seasonYear, commissionerUserId: hostedLeagues.commissionerUserId, settings: hostedLeagues.settings }).from(hostedLeagues)
    .where(ids.length ? inArray(hostedLeagues.id, ids) : eq(hostedLeagues.commissionerUserId, userId));
  const extra: LeagueListRow[] = ids.length ? await db.select({ id: hostedLeagues.id, name: hostedLeagues.name, kind: hostedLeagues.kind, leagueType: hostedLeagues.leagueType, state: hostedLeagues.state, seasonYear: hostedLeagues.seasonYear, commissionerUserId: hostedLeagues.commissionerUserId, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.commissionerUserId, userId)) : [];
  const seen = new Set<string>();
  const all = [...rows, ...extra].filter((l) => (seen.has(l.id) ? false : (seen.add(l.id), true)));
  return all.filter((l) => discordForKind(l.kind)).filter((l) => l.state !== "done" && l.state !== "archived").sort((a, b) => b.seasonYear - a.seasonYear || a.name.localeCompare(b.name));
}

/** The league a command is about: this server's league if the member is in it, else their only league, else a picker. */
async function resolveLeague(ctx: ActionContext, command: string): Promise<{ m: Membership } | { ask: MessagePayload } | { none: MessagePayload }> {
  const { db, link } = ctx;
  if (ctx.guildLeagueId) {
    const m = await membership(db, ctx.guildLeagueId, link.userId);
    if (m) return { m };
  }
  const leagues = await leaguesFor(db, link.userId);
  if (leagues.length === 0) return { none: { content: `You are not in a league on ${siteName()} yet. Start or join one at ${ctx.site}/leagues.` } };
  if (leagues.length === 1) { const m = await membership(db, leagues[0].id, link.userId); if (m) return { m }; }
  return { ask: { content: "Which league?", components: [row(select(packCustomId({ kind: "league", action: "choose", id: command }), "Pick a league", leagues.slice(0, 25).map((l) => ({ label: clip(l.name, 100), value: l.id, description: `${kindLabelOf(l)} ${l.seasonYear}` }))))] } };
}

const KIND_LABEL: Record<string, string> = { playoff_draft: "Playoff Draft", one_and_done: "One and Done", october_box: "October Box", long_ball: "Long Ball" };
/** A league's format in words: a full-season league by its type (leagueTypeLabelOf, so a contract league is Contract, a keeper league Keeper), a fun format by its own label. */
const kindLabelOf = (l: { kind?: string | null; leagueType?: string | null; settings?: unknown } | null | undefined): string => (!l?.kind || l.kind === "dynasty" ? leagueTypeLabelOf(l ?? {}) : KIND_LABEL[l.kind] ?? l.kind);
const leagueUrl = (site: string, league: { id: string; settings: unknown }, tab = "") => `${site}/leagues/fun/${leagueNumberOf(league) ?? league.id}${tab ? `?tab=${tab}` : ""}`;
/** A team's name as a reply prints it, literally (discordText): never a link, a ping or formatting. Not for a button or a menu. */
const nameOf = (m: Membership, fid: string | null | undefined) => md(m.franchises.find((f) => f.id === fid)?.name ?? "A team");

// ── Commands ─────────────────────────────────────────────────────────────────

export async function runCommand(ctx: ActionContext): Promise<MessagePayload> {
  const name = ctx.interaction.data?.name ?? "";
  if (name === "league") return leagueStatus(ctx);
  const r = await resolveLeague(ctx, name);
  if ("ask" in r) return r.ask;
  if ("none" in r) return r.none;
  return runCommandFor(ctx, r.m, name);
}

/** Commands that act for or read one of the member's own teams, and so take a `team` option. */
export const TEAM_COMMANDS = ["lineup", "matchup", "trades", "block", "trade", "pick", "claim"] as const;

/**
 * Which team a command acts for. A single-team member: that team. A member who runs several: the
 * `team` option, else (for /pick) the one on the clock, else a reply asking which, listing names.
 */
async function teamFor(ctx: ActionContext, m: Membership, name: string): Promise<{ m: Membership } | { ask: MessagePayload }> {
  if (!(TEAM_COMMANDS as readonly string[]).includes(name) || m.owned.length < 2) return { m };
  const names = m.owned.map((f) => md(f.name));
  const teamArg = String(optionValue(ctx.interaction, "team") ?? "").trim();
  if (teamArg) {
    const hit = matchOwnedTeam(m.owned, teamArg);
    if (!hit) return { ask: { content: `You do not run a team called "${md(clip(teamArg, 60))}" in ${md(m.league.name)}. Your teams: ${names.join(", ")}.` } };
    rememberTeam(ctx.link.userId, m.league.id, hit.id);
    return { m: actingAs(m, hit.id) };
  }
  if (name === "pick") {
    const d = await leagueDraft(ctx.db, m.league.id);
    if (d?.status === "active" && d.currentPickNo) {
      const onClock = (await ownerForPick(ctx.db, d, d.currentPickNo)).franchiseId;
      if (m.owned.some((f) => f.id === onClock)) { rememberTeam(ctx.link.userId, m.league.id, onClock); return { m: actingAs(m, onClock) }; }
    }
  }
  return { ask: { content: `You run ${m.owned.length} teams in ${md(m.league.name)}: ${names.join(", ")}. Run /${name} again with team: set to one of them.` } };
}

async function runCommandFor(ctx: ActionContext, m0: Membership, name: string): Promise<MessagePayload> {
  const t = await teamFor(ctx, m0, name);
  if ("ask" in t) return t.ask;
  const m = t.m;
  switch (name) {
    case "lineup": return lineupView(ctx, m, String(optionValue(ctx.interaction, "date") ?? ""));
    case "standings": return standingsView(ctx, m);
    case "matchup": return matchupView(ctx, m);
    case "roster": return rosterView(ctx, m, String(optionValue(ctx.interaction, "team") ?? ""));
    case "trades": return tradesView(ctx, m);
    case "player": return playerView(ctx, m, String(optionValue(ctx.interaction, "name") ?? ""));
    case "draft": return draftView(ctx, m);
    case "block": return blockView(ctx, m);
    case "trade": return tradeStartView(ctx, m);
    case "pick": return pickView(ctx, m, String(optionValue(ctx.interaction, "name") ?? ""));
    case "claim": return claimStartView(ctx, m, String(optionValue(ctx.interaction, "name") ?? ""));
    case "commish": return commishView(ctx, m, subcommand(ctx.interaction) ?? "");
    default: return { content: "That command is not wired up yet." };
  }
}

async function leagueStatus(ctx: ActionContext): Promise<MessagePayload> {
  if (subcommand(ctx.interaction) !== "status") return { content: "Try /league status." };
  if (!ctx.interaction.guild_id) return { content: "Run this inside a server." };
  const conn = ctx.guildLeagueId ? await guildConnection(ctx.db, ctx.guildLeagueId) : null;
  if (!conn) return { content: `This server is not connected to a league on ${siteName()}. A commissioner connects one under Settings > Messages > Discord at ${ctx.site}/leagues.` };
  const [league]: HostedLeague[] = await ctx.db.select().from(hostedLeagues).where(eq(hostedLeagues.id, conn.leagueId));
  const channels = Object.entries(conn.channels).filter(([k]) => !k.includes(":") && k !== "invite").map(([k, id]) => `${k}: <#${id}>`).join("\n"); // channels only: the map also holds role, event and read-mark ids
  return { embeds: [{ title: league?.name ? md(league.name) : "League", color: NAVY, description: `Connected to this server. ${conn.posts} posts so far${conn.lastPostAt ? `, last ${fmtTime(conn.lastPostAt)}` : ""}.\n\n${channels}`, footer: { text: `${league ? kindLabelOf(league) : ""} ${league?.seasonYear ?? ""}`.trim() } }], components: [row(linkButton("Open the league", leagueUrl(ctx.site, league)))] };
}

async function lineupView(ctx: ActionContext, m: Membership, dateArg: string): Promise<MessagePayload> {
  const { db, site } = ctx;
  if (!seated(m)) return { content: "You do not run a team in this league." };
  const today = etDate(Date.now());
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateArg) ? dateArg : today;
  const ps = await lineupPlayers(db, m.league, m.mine.id, date);
  const issues = leagueLineupIssues(m.league, ps);
  const starters = ps.filter((p) => !isBenchSlot(p.slot));
  const parked = ps.length - starters.length;
  const line = (p: typeof ps[number]) => `\`${(p.slot ?? "").padEnd(4)}\` ${p.name}${p.onIl ? " (IL)" : ""}${!p.hasGame ? " (no game)" : ""}`;
  const lockMs = date === today ? await earliestLockMs(db, date) : null;
  const lockLine = lockMs ? (lockMs > Date.now() ? `Locks at ${fmtTime(lockMs)}.` : "Locked for today.") : date < today ? "Locked." : "";
  const desc = [starters.map(line).join("\n") || "No starters set.", parked ? `${parked} on the bench, IL or in the minors.` : "", "", issues.length ? `**To fix**\n${issues.map((i) => `• ${i.line}`).join("\n")}` : "Nothing to fix.", lockLine].filter((s) => s !== undefined).join("\n");
  return { embeds: [{ title: `${md(m.mine.name)}: ${date === today ? "today" : date}`, color: issues.length ? ORANGE : GREEN, description: clip(desc, 3900), footer: { text: m.league.name } }], components: [row(linkButton(issues.length ? "Fix lineup" : "Open lineup", leagueUrl(site, m.league, "team")))] };
}

async function rosterView(ctx: ActionContext, m: Membership, teamArg: string): Promise<MessagePayload> {
  const { db, site } = ctx;
  const q = teamArg.trim().toLowerCase();
  const f = q ? m.franchises.find((x) => String(x.name).toLowerCase() === q) ?? m.franchises.find((x) => String(x.name).toLowerCase().includes(q)) : m.mine;
  if (!f) return { content: q ? `No team named "${teamArg}" here. Teams: ${m.franchises.map((x) => x.name).join(", ")}` : "You do not run a team in this league. Name one: /roster team:<name>." };
  const held = await lineupPlayers(db, m.league, f.id, etDate(Date.now()));
  // Hide Rosters Until the Deadline: the roster shows; another team's seats wait for their lock.
  const seatOf = await seatMask(db, m.league, settingsViewerOf(m), held.map((p) => ({ franchiseId: f.id, playerId: p.playerId })));
  const ps = held.map((p) => ({ ...p, slot: seatOf(f.id, p.playerId, p.slot) }));
  const order = ["C", "1B", "2B", "3B", "SS", "CI", "MI", "IF", "OF", "UTIL", "SP", "RP", "P"];
  const rank = (sl: string | null) => { const i = order.indexOf(String(sl ?? "")); return i >= 0 ? i : isReserveSlot(sl) ? 20 : 10; };
  const sorted = [...ps].sort((a, b) => rank(a.slot) - rank(b.slot) || a.name.localeCompare(b.name));
  const desc = sorted.map((p) => `\`${(p.slot ?? "").padEnd(4)}\` ${p.name} (${p.positions.join("/")})${p.onIl ? " IL" : ""}`).join("\n");
  return { embeds: [{ title: md(f.name), color: NAVY, description: clip(desc || "Empty roster.", 3900), footer: { text: `${m.league.name}, ${ps.length} players` } }], components: [row(linkButton("Open team", `${leagueUrl(site, m.league, "team")}&franchise=${f.id}`))] };
}

async function standingsView(ctx: ActionContext, m: Membership): Promise<MessagePayload> {
  const { db, site } = ctx;
  const kind = m.league.kind ?? "dynasty";
  let lines: string[] = [];
  if (kind === "dynasty") {
    const format = fieldAt(m.league.settings, "scoring", "format") ?? "h2h_categories";
    if (format === "h2h_categories" || format === "h2h_points") {
      const rows = await h2hStandings(db, m.league.id);
      lines = rows.map((r, i) => `${i + 1}. ${nameOf(m, r.franchiseId)}  ${r.w}-${r.l}${r.t ? `-${r.t}` : ""}`);
    } else {
      const s = await seasonStandings(db, m.league.id, `${m.league.seasonYear}-01-01`, `${m.league.seasonYear}-12-31`);
      if (s.kind === "points") lines = s.standings.map((r, i) => `${i + 1}. ${nameOf(m, r.franchiseId)}  ${Number(r.points).toFixed(1)}`);
      else return { content: "Roto standings are a wide table; open them on the site.", components: [row(linkButton("Standings", leagueUrl(site, m.league, "league")))] };
    }
  } else {
    return { content: "Standings for this format live on the site.", components: [row(linkButton("Standings", leagueUrl(site, m.league, "league")))] };
  }
  // Plain lines, not a code block: Discord's monospace font draws slashed zeros.
  const myTeam = m.mine;
  const mineIdx = myTeam ? lines.findIndex((l) => l.includes(` ${md(myTeam.name)}  `)) : -1;
  const pretty = lines.slice(0, 30).map((l, i) => { const t = l.trim().replace(/\s{2,}/g, "  "); return i === mineIdx ? `**${t}**` : t; });
  return { embeds: [{ title: "Standings", color: NAVY, description: clip(pretty.join("\n"), 3800) + (mineIdx >= 0 ? `\n\nYou are ${mineIdx + 1} of ${lines.length}.` : ""), footer: { text: m.league.name } }], components: [row(linkButton("Full standings", leagueUrl(site, m.league, "league")))] };
}

async function matchupView(ctx: ActionContext, m: Membership): Promise<MessagePayload> {
  const { db, site } = ctx;
  if ((m.league.kind ?? "dynasty") !== "dynasty") return { content: "Matchups are for dynasty leagues. Try /standings.", components: [row(linkButton("Open the league", leagueUrl(site, m.league)))] };
  if (!seated(m)) return { content: "You do not run a team in this league." };
  const week = await currentWeek(db, m.league.id, etDate(Date.now()));
  if (!week) return { content: "No matchup this week." };
  const rows: WeekRow[] = await previewWeek(db, m.league.id, week);
  const mineRows = rows.filter((r) => [r.matchup.franchiseA, r.matchup.franchiseB].includes(m.mine.id));
  const mine = mineRows[0];
  if (!mine) return { content: `You have a bye in week ${week}.` };
  if (mineRows.length > 1) return manyOpponentsView(ctx, m, week, mineRows);
  const isA = mine.matchup.franchiseA === m.mine.id;
  const oppId = isA ? mine.matchup.franchiseB : mine.matchup.franchiseA;
  const res = mine.result ?? {};
  let score = "";
  if (res.kind === "h2h_points") score = `${Number(isA ? res.a : res.b).toFixed(1)} to ${Number(isA ? res.b : res.a).toFixed(1)}`;
  else if (res.kind === "h2h_categories") { const w = isA ? res.wins : res.losses, l = isA ? res.losses : res.wins; score = `${w}-${l}${res.ties ? `-${res.ties}` : ""} in categories`; }
  return { embeds: [{ title: `Week ${week}: ${md(m.mine.name)} vs ${nameOf(m, oppId)}`, color: mine.live ? GREEN : NAVY, description: `${score || "No score yet."}${mine.live ? "\nLive." : "\nFinal."}`, footer: { text: m.league.name } }], components: [row(linkButton("Open matchup", leagueUrl(site, m.league, "matchups")))] };
}

/** One game of a week as previewWeek gives it: the pairing, its score so far or its final, and whether it is still on. */
interface WeekRow { matchup: { franchiseA: string; franchiseB: string | null }; result: WeekScore | null; live: boolean }
interface WeekScore { kind?: string; a?: number; b?: number; wins?: number; losses?: number; ties?: number }

/** A week with several opponents: up to 8 games with their scores and the week's record (an embed description holds 4096 characters, 8 short lines is far under). */
function manyOpponentsView(ctx: ActionContext, m: Seated, week: number, mineRows: WeekRow[]): MessagePayload {
  const shown = mineRows.slice(0, 8);
  const lines = shown.map((r) => {
    const isA = r.matchup.franchiseA === m.mine.id;
    const oppId = isA ? r.matchup.franchiseB : r.matchup.franchiseA;
    const res = r.result ?? {};
    let score = "no score yet";
    if (res.kind === "h2h_points") score = `${Number(isA ? res.a : res.b).toFixed(1)} to ${Number(isA ? res.b : res.a).toFixed(1)}`;
    else if (res.kind === "h2h_categories") { const w = isA ? res.wins : res.losses, l = isA ? res.losses : res.wins; score = `${w}-${l}${res.ties ? `-${res.ties}` : ""}`; }
    return `${nameOf(m, oppId)}: ${score}`;
  });
  if (mineRows.length > shown.length) lines.push(`and ${mineRows.length - shown.length} more`);
  const rec = periodRecord(mineRows.map((r) => ({ franchiseA: r.matchup.franchiseA, franchiseB: r.matchup.franchiseB, result: r.result })), m.mine.id, false);
  const live = mineRows.some((r) => r.live);
  return { embeds: [{ title: `Week ${week}: ${md(m.mine.name)}, ${mineRows.length} opponents`, color: live ? GREEN : NAVY, description: `${lines.join("\n")}\n\nWeek record ${rec.w}-${rec.l}${rec.t ? `-${rec.t}` : ""}.${live ? " Live." : ""}`, footer: { text: m.league.name } }], components: [row(linkButton("Open matchup", leagueUrl(ctx.site, m.league, "matchups")))] };
}

/** Open offers that involve the member, each with Accept and Decline. */
async function tradesView(ctx: ActionContext, m: Membership): Promise<MessagePayload> {
  const { db, site } = ctx;
  if (!seated(m)) return { content: "You do not run a team in this league." };
  const open: TradeRow[] = await db.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, m.league.id), eq(hostedTrades.status, "offered"))).orderBy(desc(hostedTrades.createdAt)).limit(20);
  const involved = open.filter((t) => t.proposerFranchiseId === m.mine.id || assetsOf(t.payload).some((a) => a.from === m.mine.id || a.to === m.mine.id));
  if (!involved.length) return { content: "No open trades involve you.", components: [row(linkButton("Trade desk", leagueUrl(site, m.league, "league")))] };
  const embeds: MessageEmbed[] = [];
  const components: Row[] = [];
  for (const t of involved.slice(0, 4)) {
    const page = await tradePage(db, m.league, t.id, { franchiseId: m.mine.id, isCommissioner: m.isCommissioner }).catch(() => null);
    const summary = await tradeSummary(db, m, assetsOf(t.payload));
    const waiting = page?.trade?.acceptances?.includes(m.mine.id) ? "You accepted; waiting on the other side." : t.proposerFranchiseId === m.mine.id ? "Your offer, waiting on them." : "Waiting on you.";
    embeds.push({ title: `Trade with ${page?.teams?.filter((x) => x.id !== m.mine.id).map((x) => md(x.name)).join(", ") || "another team"}`, color: ORANGE, description: `${summary}\n\n${waiting}${t.expiresAt ? ` Expires ${fmtTime(t.expiresAt)}.` : ""}` });
    const can: Partial<NonNullable<typeof page>["can"]> = page?.can ?? {};
    const buttons: Button[] = [];
    // Accepting needs drops (the trade page's dropsNeeded): those are chosen on the site.
    if (can.accept && Number(page?.dropsNeeded ?? 0) > 0) buttons.push(linkButton(`Accept on ${siteName()}`, tradeLink(site, m.league, t.id)));
    else if (can.accept) buttons.push(button("Accept", packCustomId({ kind: "trade", action: "accept", id: t.id }), ButtonStyle.SUCCESS));
    if (can.decline) buttons.push(button("Decline", packCustomId({ kind: "trade", action: "decline", id: t.id }), ButtonStyle.DANGER));
    if (can.withdraw) buttons.push(button("Withdraw", packCustomId({ kind: "trade", action: "withdraw", id: t.id }), ButtonStyle.SECONDARY));
    buttons.push(linkButton("View", `${site}${page?.url ?? `/leagues/fun/${m.league.id}?tab=league&trade=${t.id}`}`));
    components.push(row(...buttons));
  }
  return { embeds, components };
}

async function tradeSummary(db: HostedDb, m: Membership, assets: TradeAsset[]): Promise<string> {
  const ids = assets.filter((a) => a.kind === "player" && a.playerId).map((a) => a.playerId!);
  const rows: { id: string; name: string }[] = ids.length ? await db.select({ id: players.id, name: players.name }).from(players).where(inArray(players.id, ids)) : [];
  const names = new Map<string, string>(rows.map((r) => [r.id, r.name]));
  // Picks carry only an id, so their season and round come from the picks table (pieceLabels).
  const piece = await pieceLabels(db, assets);
  const label = (a: TradeAsset) => a.kind === "player" ? (names.get(a.playerId ?? "") ?? "a player") : piece(a);
  const sent = assets.filter((a) => a.kind !== "drop");
  const from = new Set<string>(sent.map((a) => a.from));
  return Array.from(from).map((fid) => `**${nameOf(m, fid)}** sends ${sent.filter((a) => a.from === fid).map(label).join(", ") || "nothing"}`).join("\n");
}

// ── Daily picks ──────────────────────────────────────────────────────────────

// ── Components ───────────────────────────────────────────────────────────────

export async function runComponent(ctx: ActionContext, cid: CustomId): Promise<ComponentResult> {
  const { db, link, interaction } = ctx;
  if (cid.kind === "league" && cid.action === "choose") {
    const leagueId = interaction.data?.values?.[0];
    const m = leagueId ? await membership(db, leagueId, link.userId) : null;
    if (!m) return { edit: { content: "That league is not yours any more.", components: [] } };
    return { edit: { ...(await runCommandFor(ctx, m, cid.id)), content: undefined } };
  }
  if (cid.kind === "trade") return tradeAction(ctx, cid);
  if (cid.kind === "draft") return draftAction(ctx, cid);
  if (cid.kind === "block") return blockAction(ctx, cid);
  if (cid.kind === "tradeb") return tradeBuilderAction(ctx, cid);
  if (cid.kind === "tradewon") return tradeWonAction(ctx, cid);
  if (cid.kind === "claim") return claimAction(ctx, cid);
  if (cid.kind === "wv") return waiverClaimAction(ctx, cid);
  if (cid.kind === "commish") return commishAction(ctx, cid);
  if (cid.kind === "poll") return pollAction(ctx, cid);
  return { note: `That button is from an older card. Open the league on ${siteName()} instead.` };
}

/** Claim an open team from its card: `claim:take:<franchiseId>:<leagueId>`. The engine enforces one team per member. */
async function claimAction(ctx: ActionContext, cid: CustomId): Promise<ComponentResult> {
  const { db, link, interaction } = ctx;
  const leagueId = String(cid.extra ?? "");
  if (cid.action !== "take" || !leagueId) return { note: "That claim card is out of date." };
  const { claimOrphan } = await import("../hosted/orphans");
  try {
    const r = await claimOrphan(db, leagueId, cid.id, { id: link.userId }, null, "discord");
    const line = `${md(r.name)} is now run by ${md(ctx.discordUser.global_name ?? ctx.discordUser.username)}.`;
    return { edit: { embeds: [{ title: "Team claimed", description: line, color: 0x1f6f5c }], components: [] }, note: `You run ${md(r.name)} now. Open the league on ${siteName()} to set your lineup.` };
  } catch (e) {
    const code = fieldAt(e, "code") ?? "", message = fieldAt(e, "message");
    if (code === "already_in_league") return { note: "You already run a team in this league." };
    if (code === "bad_state") return { edit: { components: disableAll(interaction.message?.components) }, note: (message as string | undefined)?.includes("not open") ? "Someone already took that team." : String(message ?? "That team cannot be claimed right now.") };
    return { note: String(message ?? "That claim did not go through.") };
  }
}

/** Vote on a board poll from its card: `poll:vote:<postId>:<optionIdx>`. Multi polls toggle; single polls replace. */
async function pollAction(ctx: ActionContext, cid: CustomId): Promise<ComponentResult> {
  const { db, link, interaction } = ctx;
  const idx = Number(cid.extra);
  if (cid.action !== "vote" || !Number.isInteger(idx)) return { note: "That poll card is out of date." };
  const { hostedBoardPosts } = await import("../../shared/models/hostedBoard");
  const [p]: { leagueId: string }[] = await db.select({ leagueId: hostedBoardPosts.leagueId }).from(hostedBoardPosts).where(eq(hostedBoardPosts.id, cid.id));
  if (!p) return { note: "That poll is gone." };
  const m = await membership(db, p.leagueId, link.userId);
  if (!m) return { note: "You are not in that league." };
  const { vote } = await import("../hosted/board");
  try {
    // vote() throws for a thread with no poll, so the view it returns is never null.
    const v = (await vote(db, p.leagueId, cid.id, link.userId, idx))!;
    const opts: string[] = v.options ?? [];
    const tally = v.tally ?? { counts: [], total: 0, voters: 0, mine: [] };
    const mine: number[] = tally.mine ?? [];
    const lines = opts.map((o: string, i: number) => `${mine.includes(i) ? "☑" : "☐"} ${o}  ${tally.counts?.[i] ?? 0}`);
    const embeds = (interaction.message?.embeds ?? []).map((e: MessageEmbed, i: number) => (i === 0 ? { ...e, fields: [{ name: `Votes (${tally.voters ?? 0} voting)`, value: lines.join("\n").slice(0, 1024) || "No votes yet" }] } : e));
    return { edit: { embeds }, note: mine.includes(idx) ? `Vote recorded: ${opts[idx] ?? "option " + (idx + 1)}.` : `Vote removed: ${opts[idx] ?? "option " + (idx + 1)}.` };
  } catch (e) {
    const code = fieldAt(e, "code") ?? "";
    if (code === "closed") return { edit: { components: disableAll(interaction.message?.components) }, note: "That poll has closed." };
    return { note: String(fieldAt(e, "message") ?? "That vote did not go through.") };
  }
}

/**
 * What a Discord Accept says once it saved, from acceptTrade's result: done, waiting on another team, under the league's
 * review, or (no review) held for the day boundary or next week's lineups. A held trade used to read "It now goes to the
 * review window" in a league with no review at all.
 */
export function acceptedLine(r: { status: string; review?: string; heldFor?: string | null; waitingOn?: string[] }, teamName: (franchiseId: string) => string): string {
  if (r.status === "executed") return "Accepted. The trade took effect and rosters are updated.";
  if (r.status !== "accepted") return `Accepted. Waiting on ${r.waitingOn?.map(teamName).join(", ") || "the other side"}.`;
  if (r.review === "vote") return "Accepted. It now goes to a league vote.";
  if (r.review === "commissioner") return "Accepted. It now goes to the commissioner.";
  if (r.review === "window") return "Accepted. It now goes to the review window.";
  if (r.heldFor === "week") return "Accepted. It takes effect when next week's lineups open.";
  return `Accepted. It takes effect at ${TRADE_GOES_THROUGH_AT}. ${TRADE_DAY_NOTE}`;
}

async function tradeAction(ctx: ActionContext, cid: CustomId): Promise<ComponentResult> {
  const { db, link, interaction } = ctx;
  const [t]: Pick<TradeRow, "id" | "leagueId" | "status" | "proposerFranchiseId" | "payload">[] = await db.select({ id: hostedTrades.id, leagueId: hostedTrades.leagueId, status: hostedTrades.status, proposerFranchiseId: hostedTrades.proposerFranchiseId, payload: hostedTrades.payload }).from(hostedTrades).where(eq(hostedTrades.id, cid.id));
  if (!t) return { note: "That trade is gone." };
  const m0 = await membership(db, t.leagueId, link.userId);
  if (!m0 || !seated(m0)) return { note: "You do not run a team in that league." };
  // A manager with several teams answers for the one that is party to this deal (votes stay with the acting team).
  const parties = new Set<string>([t.proposerFranchiseId, ...assetsOf(t.payload).flatMap((a) => [a.from, a.to])].filter(Boolean));
  const m = cid.action === "approve" || cid.action === "veto" ? m0 : actingAs(m0, m0.owned.find((f) => parties.has(f.id))?.id);
  const now = Date.now();
  let line: string;
  if (cid.action === "accept") {
    // A deal that puts this team over its roster limit needs drops, and Discord has no drop picker:
    // send the manager to the trade page to choose them and accept there, instead of a refusal.
    const need = await acceptDropsNeeded(db, m.league, assetsOf(t.payload), m.mine.id, now).catch(() => 0);
    if (need > 0) {
      const text = `Taking this deal puts ${md(m.mine.name)} over the roster limit, so ${need === 1 ? "one player has" : `${need} players have`} to go. Choose who to drop on ${siteName()} and accept there.`;
      return { follow: { content: text, components: [row(linkButton(`Choose drops on ${siteName()}`, tradeLink(ctx.site, m.league, t.id)))] } };
    }
    const r = await acceptTrade(db, t.id, m.mine.id, now);
    // Grand Prize (spec 2.3): the linked member is the actor; the recorder counts it only for the team's own manager.
    outsideContest().noteMove({ leagueId: m.league.id, franchiseId: m.mine.id, actorUserId: link.userId, kind: "trade", atMs: now });
    line = acceptedLine(r, (id) => nameOf(m, id));
  } else if (cid.action === "decline") { await declineTrade(db, t.id, m.mine.id, null, now); line = "Declined."; }
  else if (cid.action === "withdraw") { const { withdrawTrade } = await import("../hosted/transactionEngine"); await withdrawTrade(db, t.id, m.mine.id, now); line = "Withdrawn."; }
  else if (cid.action === "counter") {
    const [full]: Pick<TradeRow, "payload" | "status">[] = await db.select({ payload: hostedTrades.payload, status: hostedTrades.status }).from(hostedTrades).where(eq(hostedTrades.id, t.id));
    if (!full || full.status !== "offered") return { note: "That offer is no longer open." };
    const assets = assetsOf(full.payload);
    const partner = assets.map((a) => (a.from === m.mine!.id ? a.to : a.from)).find((id) => id && id !== m.mine!.id) ?? null;
    if (!partner) return { note: "Could not tell who the other side is." };
    const st = newBuilder(link.userId, m.league.id, m.mine.id, partner, t.id);
    st.send = assets.filter((a) => a.kind === "player" && a.from === m.mine!.id && a.playerId).map((a) => a.playerId!);
    st.get = assets.filter((a) => a.kind === "player" && a.from === partner && a.playerId).map((a) => a.playerId!);
    st.extras = counterExtras(assets, m.mine.id, partner);
    return { edit: await builderPayload(ctx, m, st, "Countering. Change what each side sends, then press Send counter.") };
  }
  else if (cid.action === "approve" || cid.action === "veto") {
    const r = await voteOnTrade(db, t.id, m.mine.id, cid.action, now, m.league.id, link.userId);
    line = cid.action === "approve" ? (r.status === "executed" ? "Approved. The trade took effect." : "Vote recorded: approve.") : (r.status === "vetoed" ? "Vetoed. The trade is dead." : "Vote recorded: veto.");
    // A vote from the public card in #trades: the engine edits that card with the tally, so leave it be.
    if (interaction.guild_id) return { note: line };
  }
  else return { note: "Unknown trade action." };
  const embeds = (interaction.message?.embeds ?? []).map((e: MessageEmbed) => ({ ...e, description: `${e.description ?? ""}\n\n**${line}**`.slice(0, 4000) }));
  return { edit: { embeds, components: disableAll(interaction.message?.components) }, note: line };
}

/** Quick name search for /player: exact, then prefix, then contains. */
async function playerView(ctx: ActionContext, m: Membership, q: string): Promise<MessagePayload> {
  const { db, site } = ctx;
  const name = q.trim();
  if (name.length < 2) return { content: "Give me at least two letters of a name." };
  const rows: Pick<DbPlayer, "id" | "name" | "team">[] = await db.select({ id: players.id, name: players.name, team: players.team }).from(players).where(ilike(players.name, `%${name.replace(/[%_]/g, "")}%`)).limit(8);
  if (!rows.length) return { content: `No player named "${md(name)}".` };
  const exact = rows.find((r) => r.name.toLowerCase() === name.toLowerCase()) ?? rows.find((r) => r.name.toLowerCase().startsWith(name.toLowerCase())) ?? rows[0];
  if (rows.length > 1 && !rows.some((r) => r.name.toLowerCase() === name.toLowerCase()) && rows.filter((r) => r.name.toLowerCase().startsWith(name.toLowerCase())).length !== 1) {
    return { content: `Which one? ${rows.map((r) => `${r.name} (${r.team})`).join(", ")}` };
  }
  const card = await playerCard(db, m.league, exact.id, m.mine?.id ?? null, Date.now(), settingsViewerOf(m));
  if (!card) return { content: `No card for ${exact.name}.` };
  const line = (l: CardLine | null) => (l ? Object.entries(l.cats ?? {}).filter(([, v]) => v != null).slice(0, 8).map(([k, v]) => `${k} ${typeof v === "number" ? (Number.isInteger(v) ? v : (v as number).toFixed(3).replace(/^0/, "")) : v}`).join(", ") + (card.pointsLeague ? ` (${Number(l.points).toFixed(1)} pts)` : "") : "no line");
  const desc = [
    `${card.player.team}, ${card.player.positions.join("/")}${card.player.injuryStatus ? `, ${card.player.injuryStatus}` : ""}`,
    (card.owners?.length ?? 0) > 1 ? `Owned by ${card.owners.map((o) => `**${o.franchiseName}**`).join(", ")}${card.canAdd ? " (a copy is still free)" : ""}` : card.owner ? `Owned by **${card.owner.franchiseName}**${card.owner.slot ? ` (${card.owner.slot})` : ""}${card.canAdd ? " (a copy is still free)" : ""}` : "Free agent in this league",
    card.values?.dollars != null ? `Value $${Number(card.values.dollars).toFixed(1)}${card.values.rank ? `, rank ${card.values.rank}` : ""}` : null,
    card.rosteredPct != null ? `Rostered in ${Math.round(card.rosteredPct)}% of leagues on ${siteName()}` : null,
    "",
    `Season: ${line(card.season)}`,
    `Last 14: ${line(card.last14)}`,
    `Last 7: ${line(card.last7)}`,
  ].filter((s) => s !== null).join("\n");
  return { embeds: [{ title: card.player.name, color: PURPLE, description: clip(desc, 3900), footer: { text: m.league.name } }], components: [row(linkButton("Player page", `${leagueUrl(site, m.league, "players")}&player=${exact.id}`))] };
}

// ── Draft: /draft, /pick and the Pick button ───────────────────

async function leagueDraft(db: HostedDb, leagueId: string): Promise<HostedDraft | null> {
  const rows: HostedDraft[] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.leagueId, leagueId)).orderBy(desc(hostedDrafts.createdAt));
  return rows.find((d) => d.status === "active" || d.status === "paused") ?? rows.find((d) => d.status === "scheduled") ?? null;
}

async function draftView(ctx: ActionContext, m: Membership): Promise<MessagePayload> {
  const { db } = ctx;
  const d = await leagueDraft(db, m.league.id);
  if (!d) return { content: `${md(m.league.name)} has no draft set up.`, components: [row(linkButton("Open the league", leagueUrl(ctx.site, m.league, "league")))] };
  const open = row(linkButton("Open the draft room", draftRoomUrl(d.id)));
  // Offline draft: held elsewhere, no clock; the commissioner enters the results on FanRanked.
  if (d.mode === "offline") return { embeds: [{ title: `${md(m.league.name)} draft`, color: PURPLE, description: d.status === "complete" ? "Offline draft complete." : "Offline draft, results entered by the commissioner. Picks post in #draft as they go in." }], components: [open] };
  if (d.status === "scheduled") return { embeds: [{ title: `${md(m.league.name)} draft`, color: PURPLE, description: d.scheduledAt ? `Scheduled for <t:${Math.floor(new Date(d.scheduledAt).getTime() / 1000)}:F> (${relTime(d.scheduledAt)}). ${d.mode === "slow" ? "Slow draft." : "Live draft."}` : "Set up but not scheduled yet." }], components: [open] };
  const cur = Number(d.currentPickNo ?? 0);
  const total = totalPicksOf(d);
  const owner = async (n: number) => (n >= 1 && n <= total ? (await ownerForPick(db, d, n)).franchiseId : null);
  const onClock = cur ? await owner(cur) : null;
  const next: string[] = [];
  for (let n = cur + 1; n <= Math.min(total, cur + 3); n++) next.push(`pick ${n} ${nameOf(m, await owner(n))}`);
  let mine: number | null = null;
  if (m.mine) for (let n = cur; n <= Math.min(total, cur + 3 * Math.max(1, (d.draftOrder as string[]).length)); n++) { if ((await owner(n)) === m.mine.id) { mine = n; break; } }
  const sel: { pickNo: number; franchiseId: string; playerId: string }[] = await db.select({ pickNo: hostedDraftSelections.pickNo, franchiseId: hostedDraftSelections.franchiseId, playerId: hostedDraftSelections.playerId }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, d.id)).orderBy(desc(hostedDraftSelections.pickNo)).limit(3);
  const ps: { id: string; name: string }[] = sel.length ? await db.select({ id: players.id, name: players.name }).from(players).where(inArray(players.id, sel.map((s) => s.playerId))) : [];
  const pn = new Map<string, string>(ps.map((p) => [p.id, p.name]));
  const lines = [
    d.status === "paused" ? "**Paused.**" : cur ? `**Pick ${cur} of ${total}: ${nameOf(m, onClock)} is on the clock**${d.currentPickDeadline ? `, due ${relTime(d.currentPickDeadline)}` : ""}.` : "Between picks.",
    m.mine ? (onClock === m.mine.id ? "That is you. Pick with /pick or the button in your DM." : mine ? `Your next pick is ${mine}${cur ? ` (${mine - cur} away)` : ""}.` : "Your next pick is more than three rounds out.") : null,
    next.length ? `Up next: ${next.join(", ")}` : null,
    sel.length ? `Last picks: ${sel.map((s) => `pick ${s.pickNo} ${nameOf(m, s.franchiseId)} took ${pn.get(s.playerId) ?? "a player"}`).join("; ")}` : null,
  ].filter(Boolean).join("\n");
  return { embeds: [{ title: `${md(m.league.name)} draft`, color: PURPLE, description: clip(lines, 3900) }], components: [open] };
}

async function findPlayerByName(db: HostedDb, q: string): Promise<{ id: string; name: string; team: string | null } | { ask: string }> {
  const name = q.trim();
  if (name.length < 2) return { ask: "Give me at least two letters of a name." };
  const rows: Pick<DbPlayer, "id" | "name" | "team">[] = await db.select({ id: players.id, name: players.name, team: players.team }).from(players).where(ilike(players.name, `%${name.replace(/[%_]/g, "")}%`)).limit(8);
  if (!rows.length) return { ask: `No player named "${name}".` };
  const lower = name.toLowerCase();
  const exact = rows.filter((r) => r.name.toLowerCase() === lower);
  const prefix = rows.filter((r) => r.name.toLowerCase().startsWith(lower));
  const pick = exact.length === 1 ? exact[0] : prefix.length === 1 ? prefix[0] : rows.length === 1 ? rows[0] : null;
  if (!pick) return { ask: `Which one? ${rows.map((r) => `${r.name} (${r.team ?? "FA"})`).join(", ")}` };
  return pick;
}

async function pickView(ctx: ActionContext, m: Membership, q: string): Promise<MessagePayload> {
  const { db } = ctx;
  if (!seated(m)) return { content: "You do not run a team in this league." };
  const d = await leagueDraft(db, m.league.id);
  if (!d || d.status !== "active" || !d.currentPickNo) return { content: d?.status === "paused" ? "The draft is paused." : "No draft is running right now." };
  const onClock = (await ownerForPick(db, d, d.currentPickNo)).franchiseId;
  if (onClock !== m.mine.id) return { content: `Not your pick: ${nameOf(m, onClock)} is on the clock at pick ${d.currentPickNo}.` };
  const p = await findPlayerByName(db, q);
  if ("ask" in p) return { content: p.ask };
  const pool = await resolveDraftPool(d.poolFilter as PoolFilter, { leagueId: d.leagueId }).catch(() => null);
  if (pool && !pool.has(p.id)) return { content: `${p.name} is not in this draft's pool.` };
  const [taken]: { id: string }[] = await db.select({ id: hostedDraftSelections.id }).from(hostedDraftSelections).where(and(eq(hostedDraftSelections.draftId, d.id), eq(hostedDraftSelections.playerId, p.id))).limit(1);
  if (taken) return { content: `${p.name} is already drafted.` };
  return {
    embeds: [{ title: `Pick ${d.currentPickNo}: ${p.name}?`, color: PURPLE, description: `${p.name}${p.team ? ` (${p.team})` : ""} for ${md(m.mine.name)}. Confirm and it counts.` }],
    components: [row(button(`Confirm ${p.name}`.slice(0, 80), packCustomId({ kind: "draft", action: "pick", id: d.id, extra: pickButtonExtra(p.id, d.currentPickNo) }), ButtonStyle.SUCCESS), button("Cancel", packCustomId({ kind: "draft", action: "cancel", id: d.id }), ButtonStyle.SECONDARY))],
  };
}

/**
 * The pick card's Confirm button carries the player and the pick it was made for, so a card left from a turn the clock
 * has passed never drafts that player at a later pick (the engine's own pickNo check, which the button used to skip).
 */
const pickButtonExtra = (playerId: string, pickNo: number) => `${playerId}:${pickNo}`;
function pickButtonOf(extra: string): { playerId: string; pickNo: number | null } {
  const at = extra.lastIndexOf(":");
  const n = at > 0 ? Number(extra.slice(at + 1)) : NaN;
  // A card posted before the pick number rode along names the player alone.
  return Number.isInteger(n) && n > 0 ? { playerId: extra.slice(0, at), pickNo: n } : { playerId: extra, pickNo: null };
}

async function draftAction(ctx: ActionContext, cid: CustomId): Promise<ComponentResult> {
  const { db, link, interaction } = ctx;
  if (cid.action === "cancel") return { edit: { content: "Pick cancelled.", embeds: [], components: [] } };
  if (cid.action !== "pick" || !cid.extra) return { note: "That draft button is out of date." };
  const button = pickButtonOf(cid.extra);
  const playerId = button.playerId;
  const [d]: HostedDraft[] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, cid.id));
  if (!d) return { note: "That draft is gone." };
  const m0 = await membership(db, d.leagueId, link.userId);
  if (!m0 || !seated(m0)) return { note: "You do not run a team in that league." };
  if (d.status !== "active" || !d.currentPickNo) return { note: d.status === "paused" ? "The draft is paused." : "The draft is not running." };
  const onClock = (await ownerForPick(db, d, d.currentPickNo)).franchiseId;
  // A manager with several teams picks for whichever of theirs is on the clock.
  const m = actingAs(m0, onClock);
  if (onClock !== m.mine.id) return { note: `Not your pick any more: ${nameOf(m, onClock)} is on the clock.` };
  if (button.pickNo != null && button.pickNo !== d.currentPickNo) return { note: `The clock moved on; that card was for pick ${button.pickNo}. Run /pick again for pick ${d.currentPickNo}.` };
  const pool = await resolveDraftPool(d.poolFilter as PoolFilter, { leagueId: d.leagueId }).catch(() => null);
  const [p]: { id: string; name: string }[] = await db.select({ id: players.id, name: players.name }).from(players).where(eq(players.id, playerId));
  // Playoff Draft pick rules: the same hitter/pitcher counts and slot fit as the draft room.
  const [lg]: Pick<HostedLeague, "kind" | "settings" | "seasonYear">[] = await db.select({ kind: hostedLeagues.kind, settings: hostedLeagues.settings, seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, d.leagueId));
  const v = await pickViolationFor(db, lg, d.id, m.mine.id, playerId, lookupPlayerFacts);
  if (v) return { note: `${v}. Pick someone else.` };
  try {
    await applyPick(db, { draftId: d.id, pickNo: d.currentPickNo, playerId, franchiseId: m.mine.id, madeBy: "user", madeByUserId: link.userId, isInPool: pool ? (id) => pool.has(id) : undefined }, Date.now());
  } catch (e) {
    const code = fieldAt(e, "code");
    return { note: code === "player_taken" ? `${p?.name ?? "That player"} was just taken. Pick someone else.` : code === "stale_pick" || code === "not_your_pick" ? "The clock moved on; that is not your pick any more." : code === "not_in_pool" ? "That player is not in the draft pool." : `${siteName()} said: ${String(fieldAt(e, "message") ?? "that pick did not go through")}` };
  }
  const line = `Picked ${p?.name ?? "the player"} at pick ${d.currentPickNo}.`;
  const embeds = (interaction.message?.embeds ?? []).map((e: MessageEmbed) => ({ ...e, description: `${e.description ?? ""}\n\n**${line}**`.slice(0, 4000) }));
  return { edit: { embeds: embeds.length ? embeds : [{ title: "Pick made", description: line, color: PURPLE }], components: disableAll(interaction.message?.components) }, note: line };
}

// ── Trade block: /block reads the roster off FanRanked into select menus ──

const isPitcher = (positions: readonly string[] | string | null | undefined) => /\b(SP|RP|P)\b/.test(String(positions ?? ""));

async function rosterOptions(db: HostedDb, leagueId: string, franchiseId: string, onBlock: Set<string>) {
  const rows: { playerId: string; slot: string }[] = await db.select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, franchiseId)));
  const ids = rows.map((r) => r.playerId);
  const ps: PlayerInfo[] = ids.length ? await db.select({ id: players.id, name: players.name, team: players.team, positions: players.positions }).from(players).where(inArray(players.id, ids)) : [];
  const info = new Map<string, PlayerInfo>(ps.map((p) => [p.id, p]));
  const opt = (r: { playerId: string }): SelectOption => { const p = info.get(r.playerId); return { value: r.playerId, label: (p?.name ?? "Unknown player").slice(0, 100), description: [p?.positions ? String(p.positions).split(",").slice(0, 2).join("/") : null, p?.team ?? null, onBlock.has(r.playerId) ? "on the block" : null].filter(Boolean).join(" · ") }; };
  const sorted = [...rows].sort((a, b) => String(info.get(a.playerId)?.name ?? "").localeCompare(String(info.get(b.playerId)?.name ?? "")));
  const groups: { label: string; options: SelectOption[] }[] = [
    { label: "Hitters", options: sorted.filter((r) => !isMinorsSlot(r.slot) && !isPitcher(info.get(r.playerId)?.positions)).map(opt) },
    { label: "Pitchers", options: sorted.filter((r) => !isMinorsSlot(r.slot) && isPitcher(info.get(r.playerId)?.positions)).map(opt) },
    { label: "Minors", options: sorted.filter((r) => isMinorsSlot(r.slot)).map(opt) },
  ].filter((g) => g.options.length > 0);
  return { groups, info };
}

/** The whole /block view: what is on the block, then a select per roster group to add, a select to remove, and the buttons. */
async function blockPayload(ctx: ActionContext, m: Seated, line?: string): Promise<MessagePayload> {
  const { db, site } = ctx;
  const [fresh]: { settings: unknown }[] = await db.select({ settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, m.league.id));
  const entry = blockOf(fresh?.settings ?? m.league.settings, m.mine.id);
  const onBlock = new Set<string>(entry.players);
  const { groups, info } = await rosterOptions(db, m.league.id, m.mine.id, onBlock);
  const named = entry.players.map((id) => info.get(id)?.name ?? "a player");
  const desc = [
    line ? `**${line}**` : null,
    named.length ? `On the block: ${named.join(", ")}.` : "Nothing on the block yet.",
    entry.wants ? `Wants: ${entry.wants}` : "Wants: not set.",
    "Pick names below to add them. Your #trade-block card and the site update as you go.",
  ].filter(Boolean).join("\n");
  // Every component in a message needs its own custom_id; the group index rides in `extra` and the handler ignores it.
  const rows: Row[] = groups.slice(0, 3).map((g, gi) => row(select(packCustomId({ kind: "block", action: "add", id: m.league.id, extra: String(gi) }), `Add ${g.label.toLowerCase()} (${g.options.length})`, g.options, { min: 1, max: 25 })));
  if (entry.players.length) rows.push(row(select(packCustomId({ kind: "block", action: "remove", id: m.league.id }), "Take off the block", entry.players.slice(0, 25).map((id) => ({ value: id, label: (info.get(id)?.name ?? "a player").slice(0, 100) })), { min: 1, max: 25 })));
  rows.push(row(button(entry.wants ? "Change what you want" : "Say what you want back", packCustomId({ kind: "block", action: "wants", id: m.league.id }), ButtonStyle.PRIMARY), button("Clear the block", packCustomId({ kind: "block", action: "clear", id: m.league.id }), ButtonStyle.SECONDARY, !entry.players.length && !entry.wants), linkButton(`Open on ${siteName()}`, leagueUrl(site, m.league, "league"))));
  return { embeds: [{ title: `${md(m.mine.name)}: trade block`, color: 0xc2410c, description: clip(desc, 3900), footer: { text: m.league.name } }], components: rows.slice(0, 5) };
}

async function blockView(ctx: ActionContext, m: Membership): Promise<MessagePayload> {
  if (!seated(m)) return { content: "You do not run a team in this league." };
  return blockPayload(ctx, m);
}

/** The Wants modal, prefilled with what the team has now; null when the member has no team there. */
export async function blockWantsModal(ctx: ActionContext, leagueId: string) {
  const m = await membership(ctx.db, leagueId, ctx.link.userId);
  if (!m || !seated(m)) return null;
  const [fresh]: { settings: unknown }[] = await ctx.db.select({ settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  const entry = blockOf(fresh?.settings ?? m.league.settings, m.mine.id);
  return textModal(packCustomId({ kind: "block", action: "wants", id: leagueId }), "What do you want back?", { id: "wants", label: "Positions, players, picks, in your words", value: entry.wants, placeholder: "A closer and a top-100 prospect, or a 2027 first", maxLength: 300 });
}

async function blockAction(ctx: ActionContext, cid: CustomId): Promise<ComponentResult> {
  const { db, link, interaction } = ctx;
  const m = await membership(db, cid.id, link.userId);
  if (!m || !seated(m)) return { note: "You do not run a team in that league." };
  const picked: string[] = (interaction.data?.values ?? []).map(String);
  let line: string;
  if (cid.action === "add") {
    if (!picked.length) return { note: "Pick at least one player." };
    const e = await changeTradeBlock(db, m.league, m.mine, link.userId, { add: picked });
    line = `${picked.length === 1 ? "1 player" : `${picked.length} players`} added. ${e.players.length} on the block.`;
  } else if (cid.action === "remove") {
    if (!picked.length) return { note: "Pick at least one player." };
    const e = await changeTradeBlock(db, m.league, m.mine, link.userId, { remove: picked });
    line = `${picked.length === 1 ? "1 player" : `${picked.length} players`} taken off. ${e.players.length} on the block.`;
  } else if (cid.action === "clear") {
    await changeTradeBlock(db, m.league, m.mine, link.userId, { clear: true });
    line = "Block cleared.";
  } else if (cid.action === "wants") {
    // The modal's submit: the same custom id, with the text in the components.
    const wants = modalValue(interaction, "wants").trim();
    await changeTradeBlock(db, m.league, m.mine, link.userId, { wants });
    line = wants ? "Wants saved." : "Wants cleared.";
  } else return { note: "That trade block button is out of date." };
  return { edit: await blockPayload(ctx, m, line) };
}

// ── Who won the trade: one vote per team, changeable, kept on the trade's payload ──

/**
 * One team's who-won vote, kept on the trade's payload; returns every vote now on it. The row is locked and read again
 * before the write (as the reminders do, TR-06), so two votes at the same moment both count and a comment or edit saved
 * meanwhile is never written back over.
 */
export async function saveWhoWonVote(db: HostedDb, tradeId: string, franchiseId: string, choice: string, nowMs: number): Promise<Record<string, string>> {
  return db.transaction(async (tx: HostedDb) => {
    const t = await lockTrade(tx, tradeId);
    const payload = spreadOf(t?.payload);
    const votes: Record<string, string> = { ...((fieldAt(payload, "won", "votes") ?? {}) as Record<string, string>), [franchiseId]: choice };
    await tx.update(hostedTrades).set({ payload: { ...payload, won: { votes, updatedAt: new Date(nowMs).toISOString() } } }).where(eq(hostedTrades.id, tradeId));
    return votes;
  });
}

async function tradeWonAction(ctx: ActionContext, cid: CustomId): Promise<ComponentResult> {
  const { db, link, interaction } = ctx;
  if (cid.action !== "vote" || !cid.extra) return { note: "That vote button is out of date." };
  const [t]: Pick<TradeRow, "id" | "leagueId" | "payload">[] = await db.select({ id: hostedTrades.id, leagueId: hostedTrades.leagueId, payload: hostedTrades.payload }).from(hostedTrades).where(eq(hostedTrades.id, cid.id));
  if (!t) return { note: "That trade is gone." };
  const m = await membership(db, t.leagueId, link.userId);
  if (!m || !seated(m)) return { note: "Only managers in this league vote." };
  const embed: MessageEmbed | undefined = (interaction.message?.embeds ?? [])[0];
  // Sides in card order; a button carries the side's franchise id, so the site can read the votes back.
  const names = (embed?.fields ?? []).filter((f) => typeof f.name === "string" && f.name.endsWith(" sends")).map((f) => String(f.name).slice(0, -" sends".length));
  const sides = names.map((team) => ({ id: m.franchises.find((f) => f.name === team)?.id, team }));
  const choice = cid.extra === "even" ? "even" : sides.find((s) => s.id === cid.extra)?.id ?? null;
  if (!choice) return { note: "That vote button is out of date." };
  const votes = await saveWhoWonVote(db, t.id, m.mine.id, choice, clockNow());
  const fields = (embed?.fields ?? []).map((f) => (f.name === WHO_WON_FIELD ? { ...f, value: whoWonTally(sides, votes) } : f));
  const line = choice === "even" ? "You called it even." : `You say ${sides.find((s) => s.id === choice)?.team ?? "that side"} won.`;
  return { edit: { embeds: [{ ...embed, fields }], components: interaction.message?.components ?? [] }, note: line };
}

// ── /trade: a builder that runs on select menus ────────────────
// State lives in memory for half an hour per manager and league: which partner, which of my players
// go, which of theirs come back, and whether this is a counter. Players only in this first cut;
// picks, FAAB and cash still start on the site.

/** `extras`: a counter keeps the offer's picks, FAAB, cap space, cash and swap rights between the two teams; only the players change here. */
interface BuilderState { userId: string; leagueId: string; mine: string; partner: string | null; send: string[]; get: string[]; counterOf: string | null; extras: TradeAsset[]; at: number }
const builders = new Map<string, BuilderState>();
const BUILDER_TTL_MS = 30 * 60_000;
const builderKey = (userId: string, leagueId: string) => `${userId}:${leagueId}`;
function newBuilder(userId: string, leagueId: string, mine: string, partner: string | null, counterOf: string | null = null): BuilderState {
  for (const [k, v] of builders) if (Date.now() - v.at > BUILDER_TTL_MS) builders.delete(k);
  const st: BuilderState = { userId, leagueId, mine, partner, send: [], get: [], counterOf, extras: [], at: Date.now() };
  builders.set(builderKey(userId, leagueId), st);
  return st;
}
function getBuilder(userId: string, leagueId: string): BuilderState | null {
  const st = builders.get(builderKey(userId, leagueId)) ?? null;
  if (st && Date.now() - st.at > BUILDER_TTL_MS) { builders.delete(builderKey(userId, leagueId)); return null; }
  if (st) st.at = Date.now();
  return st;
}

/** Pure: the engine's assets for a builder, the players picked plus any pieces a counter carries over. Exported for tests. */
export function assetsFromBuilder(st: { mine: string; partner: string; send: string[]; get: string[]; extras?: TradeAsset[] }): TradeAsset[] {
  return [
    ...st.send.map((playerId) => ({ kind: "player" as const, from: st.mine, to: st.partner, playerId })),
    ...st.get.map((playerId) => ({ kind: "player" as const, from: st.partner, to: st.mine, playerId })),
    ...(st.extras ?? []),
  ];
}

/**
 * Pure: what a Discord counter keeps from the offer besides players: every pick, swap right, FAAB,
 * cap space and cash moving between the two teams. Drops stay out: each side names its own when it sends or accepts.
 */
export function counterExtras(assets: TradeAsset[], mine: string, partner: string): TradeAsset[] {
  const between = (a: TradeAsset) => (a.from === mine && a.to === partner) || (a.from === partner && a.to === mine);
  return assets.filter((a) => a.kind !== "player" && a.kind !== "drop" && between(a)).map((a) => ({ ...a }));
}

type PickLabelRow = Pick<typeof hostedDraftPicks.$inferSelect, "id" | "season" | "round">;

/** Names for the pieces of a deal that are not players: "2027 round 2 pick", "$10 FAAB". */
async function pieceLabels(db: HostedDb, assets: TradeAsset[]): Promise<(a: TradeAsset) => string> {
  const ids = assets.flatMap((a) => [a.pickId, a.otherPickId]).filter((x): x is string => !!x);
  const picks: PickLabelRow[] = ids.length ? await db.select({ id: hostedDraftPicks.id, season: hostedDraftPicks.season, round: hostedDraftPicks.round }).from(hostedDraftPicks).where(inArray(hostedDraftPicks.id, ids)) : [];
  const byId = new Map<string, PickLabelRow>(picks.map((p) => [p.id, p]));
  const pick = (id?: string) => { const p = byId.get(id ?? ""); return p ? `${p.season} round ${p.round} pick` : "a pick"; };
  return (a) => a.kind === "pick" ? pick(a.pickId) : a.kind === "swap" ? `swap rights (${pick(a.pickId)} for ${pick(a.otherPickId)})` : `${amountAssetText(a)}${a.season ? ` (${a.season})` : ""}`;
}

/** The trade's own page on the site. */
const tradeLink = (site: string, league: { id: string; settings: unknown }, tradeId: string) => `${leagueUrl(site, league, "league")}&trade=${tradeId}`;

async function tradeStartView(ctx: ActionContext, m: Membership): Promise<MessagePayload> {
  if (!seated(m)) return { content: "You do not run a team in this league." };
  const others = m.franchises.filter((f) => f.id !== m.mine!.id);
  if (!others.length) return { content: "No other teams to trade with yet." };
  newBuilder(ctx.link.userId, m.league.id, m.mine.id, null);
  const opts = others.slice(0, 25).map((f) => ({ label: String(f.name).slice(0, 100), value: f.id, description: f.userId ? undefined : "open seat, the commissioner answers" }));
  return { embeds: [{ title: "New trade offer", color: 0xc2410c, description: "Who are you dealing with?", footer: { text: m.league.name } }], components: [row(select(packCustomId({ kind: "tradeb", action: "partner", id: m.league.id }), "Pick a team", opts)), row(button("Cancel", packCustomId({ kind: "tradeb", action: "cancel", id: m.league.id }), ButtonStyle.SECONDARY))] };
}

/** Two menus per side (hitters, pitchers; minors ride with their position) so the whole builder fits Discord's five rows. */
async function sideMenus(db: HostedDb, leagueId: string, franchiseId: string, side: "send" | "get", chosen: string[]) {
  const rows: { playerId: string }[] = await db.select({ playerId: hostedRosters.playerId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, franchiseId)));
  const ids: string[] = rows.map((r) => r.playerId);
  const ps: PlayerInfo[] = ids.length ? await db.select({ id: players.id, name: players.name, team: players.team, positions: players.positions }).from(players).where(inArray(players.id, ids)) : [];
  const info = new Map<string, PlayerInfo>(ps.map((p) => [p.id, p]));
  const sorted = [...ids].sort((a, b) => String(info.get(a)?.name ?? "").localeCompare(String(info.get(b)?.name ?? "")));
  const opt = (id: string) => { const p = info.get(id); return { value: id, label: (p?.name ?? "Unknown player").slice(0, 100), description: [p?.positions ? String(p.positions).split(",").slice(0, 2).join("/") : null, p?.team ?? null].filter(Boolean).join(" · ") || undefined, default: chosen.includes(id) }; };
  const hitters = sorted.filter((id) => !isPitcher(info.get(id)?.positions)).map(opt);
  const pitchers = sorted.filter((id) => isPitcher(info.get(id)?.positions)).map(opt);
  const label = side === "send" ? "You send" : "You get";
  const menus: Row[] = [];
  if (hitters.length) menus.push(row(select(packCustomId({ kind: "tradeb", action: side, id: leagueId, extra: "h" }), `${label}: hitters (${hitters.length})`, hitters, { min: 0, max: 25 })));
  if (pitchers.length) menus.push(row(select(packCustomId({ kind: "tradeb", action: side, id: leagueId, extra: "p" }), `${label}: pitchers (${pitchers.length})`, pitchers, { min: 0, max: 25 })));
  return { menus, info };
}

async function builderPayload(ctx: ActionContext, m: Seated, st: BuilderState, line?: string): Promise<MessagePayload> {
  const { db, site } = ctx;
  if (!st.partner) return tradeStartView(ctx, m);
  const partnerName = nameOf(m, st.partner);
  const mineSide = await sideMenus(db, m.league.id, st.mine, "send", st.send);
  const theirSide = await sideMenus(db, m.league.id, st.partner, "get", st.get);
  const name = (id: string) => mineSide.info.get(id)?.name ?? theirSide.info.get(id)?.name ?? "a player";
  const piece = await pieceLabels(db, st.extras);
  const extrasFrom = (fid: string) => st.extras.filter((a) => a.from === fid).map(piece);
  const side = (fid: string, ids: string[]) => { const all = [...ids.map(name), ...extrasFrom(fid)]; return all.length ? all.join(", ") : "nothing yet"; };
  const desc = [
    line ? `**${line}**` : null,
    `**${md(m.mine.name)}** sends: ${side(st.mine, st.send)}`,
    `**${partnerName}** sends: ${side(st.partner, st.get)}`,
    st.extras.length ? "Pick players from each menu, then send. The picks and dollars from the offer stay in the counter; change those on the site." : "Pick from each menu, then send. Picks, FAAB and cash start on the site.",
  ].filter(Boolean).join("\n");
  const rows: Row[] = [...mineSide.menus, ...theirSide.menus].slice(0, 4);
  const ready = st.send.length + st.get.length + st.extras.length > 0;
  rows.push(row(button(st.counterOf ? "Send counter" : "Send offer", packCustomId({ kind: "tradeb", action: "offer", id: m.league.id }), ButtonStyle.SUCCESS, !ready), button("Start over", packCustomId({ kind: "tradeb", action: "reset", id: m.league.id }), ButtonStyle.SECONDARY), button("Cancel", packCustomId({ kind: "tradeb", action: "cancel", id: m.league.id }), ButtonStyle.SECONDARY), linkButton(`Open on ${siteName()}`, leagueUrl(site, m.league, "league"))));
  return { embeds: [{ title: st.counterOf ? `Counter to ${partnerName}` : `Trade with ${partnerName}`, color: 0xc2410c, description: clip(desc, 3900), footer: { text: m.league.name } }], components: rows };
}

async function tradeBuilderAction(ctx: ActionContext, cid: CustomId): Promise<ComponentResult> {
  const { db, link, interaction } = ctx;
  const m0 = await membership(db, cid.id, link.userId);
  if (!m0 || !seated(m0)) return { note: "You do not run a team in that league." };
  if (cid.action === "cancel") { builders.delete(builderKey(link.userId, m0.league.id)); return { edit: { content: "Offer cancelled.", embeds: [], components: [] } }; }
  let st = getBuilder(link.userId, m0.league.id);
  if (!st) st = newBuilder(link.userId, m0.league.id, m0.mine.id, null);
  // The builder remembers the team it started for (a manager with several teams).
  const m = actingAs(m0, st.mine);
  const values: string[] = (interaction.data?.values ?? []).map(String);
  if (cid.action === "partner") {
    st.partner = values[0] ?? null; st.send = []; st.get = []; st.counterOf = null; st.extras = [];
    return { edit: await builderPayload(ctx, m, st) };
  }
  if (cid.action === "reset") { st.send = []; st.get = []; st.extras = []; return { edit: await builderPayload(ctx, m, st, "Cleared.") }; }
  if (!st.partner) return { edit: await tradeStartView(ctx, m) };
  if (cid.action === "send" || cid.action === "get") {
    // A menu covers one group of one roster; replace that group's picks and keep the other group's.
    const info = (await sideMenus(db, m.league.id, cid.action === "send" ? st.mine : st.partner, cid.action, [])).info;
    const inGroup = (id: string) => (cid.extra === "p") === isPitcher(info.get(id)?.positions);
    const cur = cid.action === "send" ? st.send : st.get;
    const next = [...cur.filter((id) => !inGroup(id)), ...values];
    if (cid.action === "send") st.send = next; else st.get = next;
    return { edit: await builderPayload(ctx, m, st) };
  }
  if (cid.action === "offer") {
    const assets = assetsFromBuilder({ mine: st.mine, partner: st.partner, send: st.send, get: st.get, extras: st.extras });
    if (!assets.length) return { note: "Pick at least one player." };
    const now = Date.now();
    try {
      if (st.counterOf) await counterTrade(db, st.counterOf, m.mine.id, assets, "Countered from Discord", now);
      else await proposeTrade(db, { leagueId: m.league.id, proposerFranchiseId: m.mine.id, assets, note: "Offered from Discord", expiresAtMs: offerExpiresAtMs(m.league.settings, now) });
      outsideContest().noteMove({ leagueId: m.league.id, franchiseId: m.mine.id, actorUserId: link.userId, kind: "trade", atMs: now });
    } catch (e) {
      // Over the roster limit: drops are picked on the site, so hand the manager a link instead of a dead end.
      if (fieldAt(e, "code") === "full") return { follow: { content: `${siteName()} said: ${String(fieldAt(e, "message"))}`, components: [row(linkButton(`Add drops on ${siteName()}`, st.counterOf ? tradeLink(ctx.site, m.league, st.counterOf) : leagueUrl(ctx.site, m.league, "league")))] } };
      return { note: `${siteName()} said: ${String(fieldAt(e, "message") ?? "that offer did not go through")}` };
    }
    builders.delete(builderKey(link.userId, m.league.id));
    const partnerName = nameOf(m, st.partner);
    const line = st.counterOf ? `Counter sent to ${partnerName}. They get it as a DM with Accept and Decline.` : `Offer sent to ${partnerName}. They get it as a DM with Accept, Decline and Counter.`;
    return { edit: { embeds: [{ title: st.counterOf ? "Counter sent" : "Offer sent", color: 0xc2410c, description: line, footer: { text: m.league.name } }], components: [row(linkButton("Open trades", leagueUrl(ctx.site, m.league, "league")))] }, note: line };
  }
  return { note: "That trade button is out of date." };
}

// ── Modals: every button that opens a text box answers here, before the handler defers ──

/** The modal a button opens: `{ modal }` to show one, `{ refuse }` when the member may not, null when the button is not a modal button. */
export async function modalFor(ctx: ActionContext, cid: CustomId): Promise<{ modal: ReturnType<typeof textModal> } | { refuse: string } | null> {
  if (cid.kind === "block" && cid.action === "wants") {
    const modal = await blockWantsModal(ctx, cid.id);
    return modal ? { modal } : { refuse: "You do not run a team in that league." };
  }
  if (cid.kind === "wv" && cid.action === "bid") {
    const st = getClaim(ctx.link.userId, cid.id);
    if (!st) return { refuse: "That claim timed out. Run /claim again." };
    return { modal: textModal(packCustomId({ kind: "wv", action: "bid", id: cid.id }), `Bid on ${st.playerName}`.slice(0, 45), { id: "bid", label: "Dollars, a whole number", value: st.bid != null ? String(st.bid) : undefined, placeholder: "12", maxLength: 6, required: true }) };
  }
  if (cid.kind === "commish" && cid.action === "note") {
    const m = await membership(ctx.db, cid.id, ctx.link.userId);
    if (!m?.isCommissioner) return { refuse: "Commissioner only." };
    const [fresh]: { settings: unknown }[] = await ctx.db.select({ settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, cid.id));
    return { modal: textModal(packCustomId({ kind: "commish", action: "note", id: cid.id }), "Pin a note", { id: "note", label: "Every manager sees it on the League tab", value: (fieldAt(fresh?.settings, "note", "body") as string | null | undefined) ?? undefined, placeholder: "Trade deadline is Friday. Lineups lock Saturday at noon.", maxLength: NOTE_MAX, required: false }) };
  }
  return null;
}

// ── /claim: a free agent by name, who to drop, a FAAB bid, then the same move path as the site ──

interface ClaimState { userId: string; leagueId: string; /** The team the claim is for. */ franchiseId: string; playerId: string; playerName: string; playerLine: string; drop: string | null; bid: number | null; at: number }
const claimStates = new Map<string, ClaimState>();
const CLAIM_TTL_MS = 30 * 60_000;
function getClaim(userId: string, leagueId: string): ClaimState | null {
  const st = claimStates.get(builderKey(userId, leagueId));
  if (!st) return null;
  if (Date.now() - st.at > CLAIM_TTL_MS) { claimStates.delete(builderKey(userId, leagueId)); return null; }
  st.at = Date.now();
  return st;
}

/** The lines under a claim card, pure so the wording can be tested. */
export function claimLines(c: { playerLine: string; timing: "claim" | "now" | "deferred"; runsAt: string | number | Date | null; mode: string; faab: number | null; /** What `faab` is: FAAB left, or a contract league's cap room. */ limit?: BidLimit; minBid: number; bid: number | null; dropName: string | null }): string[] {
  const when = c.runsAt ? `<t:${Math.floor(new Date(c.runsAt).getTime() / 1000)}:f>` : null;
  return [
    `**${c.playerLine}**`,
    c.timing === "claim" ? (when ? `A claim. It runs ${when}.` : "A claim. It runs at the next waiver run.") : c.timing === "deferred" ? "Runs when the roster unlocks." : "Added at once.",
    c.mode === "faab" ? `Bid: ${c.bid != null ? `$${c.bid}` : "not set"}. You have ${bidLeftShort(c.faab ?? 0, c.limit)}${c.minBid > 0 ? `, bids start at $${c.minBid}` : ""}.` : c.mode === "continual" ? null : "Waiver order decides ties; no bid.",
    `Drop: ${c.dropName ?? "nobody"}.`,
  ].filter((x): x is string => !!x);
}

/** One line for the move's result, shared by the card and the follow-up. */
export function claimResultLine(r: { claimed?: boolean; queued?: boolean; processAt?: string | null; added?: string | null; dropped?: string | null; deadCap?: number; body?: unknown }, playerName: string, dropName: string | null): string {
  const at = r.processAt ?? (fieldAt(r.body, "processAt") as string | null | undefined) ?? null;
  const when = at ? ` It runs <t:${Math.floor(new Date(at).getTime() / 1000)}:f>.` : "";
  if (r.queued) return `${playerName} is queued${dropName ? `, dropping ${dropName}` : ""}.${when}`;
  if (r.claimed) return `Claim in for ${playerName}${dropName ? `, dropping ${dropName}` : ""}.${when || " It runs at the next waiver run."}`;
  return `${playerName} added${dropName ? `, ${dropName} dropped` : ""}.${r.deadCap ? ` Dead cap: $${r.deadCap}.` : ""}`;
}

async function claimStartView(ctx: ActionContext, m: Membership, q: string): Promise<MessagePayload> {
  const { db, site } = ctx;
  if (!seated(m)) return { content: "You do not run a team in this league." };
  if (!isDynasty(m.league)) return { content: "Claims from Discord run in dynasty leagues. Use the site for this one.", components: [row(linkButton("Open the league", leagueUrl(site, m.league, "team")))] };
  const p = await findPlayerByName(db, q);
  if ("ask" in p) return { content: p.ask };
  // Copies of each player: he is claimable while a copy is free and this team does not have him.
  const holders: { franchiseId: string }[] = await db.select({ franchiseId: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, m.league.id), eq(hostedRosters.playerId, p.id)));
  const heldBy = holders.map((r) => String(r.franchiseId));
  const hold = holdState(heldBy, m.mine.id, resolveCopies(m.league.settings));
  if (hold === "mine") return { content: `${p.name} is on your roster.` };
  if (hold === "full") return { content: heldBy.length > 1 ? `Every copy of ${p.name} is taken (${heldBy.map((f) => nameOf(m, f)).join(", ")}).` : `${p.name} is on ${nameOf(m, heldBy[0])}'s roster.` };
  const [full]: { positions: string[] }[] = await db.select({ positions: players.positions }).from(players).where(eq(players.id, p.id));
  const tags = [full?.positions ? String(full.positions).split(",").slice(0, 2).join("/") : null, p.team].filter(Boolean);
  const playerLine = `Claim ${p.name}${tags.length ? ` (${tags.join(", ")})` : ""}`;
  const st: ClaimState = { userId: ctx.link.userId, leagueId: m.league.id, franchiseId: m.mine.id, playerId: p.id, playerName: p.name, playerLine, drop: null, bid: null, at: Date.now() };
  claimStates.set(builderKey(ctx.link.userId, m.league.id), st);
  return claimPayload(ctx, m, st);
}

async function claimPayload(ctx: ActionContext, m: Seated, st: ClaimState, line?: string): Promise<MessagePayload> {
  const { db } = ctx;
  // The move's own timing read (a locked week, claims already waiting on him, open pickups), so the card says what it does.
  const { ws, held: onWaivers, pendingPool, timing, claimAt } = await moveTimingRead(db, m.league, m.mine.id, { add: st.playerId, byCommissioner: false });
  const runsAt = claimAt != null ? claimDecidesAt(ws, { processAfterMs: claimAt }) : null;
  // The system that decides this claim: the waiver mode, or the free agent system for a free agent. A move that is not a
  // claim carries no bid, so the card asks for none.
  const mode = moveBidSystem(ws, timing, pendingPool ?? claimPoolFor(onWaivers.get(st.playerId), clockNow()));
  // What is left to bid: FAAB, or a contract league's cap room.
  const faab = mode === "faab" ? await bidLeft(db, m.league, m.mine.id) : null;
  const { groups, info } = await rosterOptions(db, m.league.id, m.mine.id, new Set());
  const dropName = st.drop ? (info.get(st.drop)?.name ?? "a player") : null;
  // Waiver Dates: his status is the commissioner's, said as every screen says it.
  const setBy = waiverSetIds(m.league.settings, onWaivers, clockNow()).has(st.playerId) ? `${WAIVERS_SET_LINE}.` : null;
  const desc = [line ? `**${line}**` : null, setBy, ...claimLines({ playerLine: st.playerLine, timing, runsAt, mode, faab, limit: bidLimitOf(m.league.settings), minBid: ws.minBid ?? 0, bid: st.bid, dropName }), "Pick a drop if your roster is full, then submit."].filter(Boolean).join("\n");
  const rows: Row[] = groups.slice(0, 3).map((g, gi) => row(select(packCustomId({ kind: "wv", action: "drop", id: m.league.id, extra: String(gi) }), `Drop ${g.label.toLowerCase()} (${g.options.length})`, g.options.map((o) => ({ ...o, default: o.value === st.drop })), { min: 0, max: 1 })));
  const buttons: Button[] = [];
  if (mode === "faab") buttons.push(button(st.bid != null ? "Change bid" : "Set bid", packCustomId({ kind: "wv", action: "bid", id: m.league.id }), ButtonStyle.PRIMARY));
  buttons.push(button(timing === "claim" ? "Submit claim" : "Add now", packCustomId({ kind: "wv", action: "go", id: m.league.id }), ButtonStyle.SUCCESS, mode === "faab" && st.bid == null));
  buttons.push(button("Cancel", packCustomId({ kind: "wv", action: "cancel", id: m.league.id }), ButtonStyle.SECONDARY));
  rows.push(row(...buttons));
  return { embeds: [{ title: `${md(m.mine.name)}: waiver claim`, color: GREEN, description: clip(desc, 3900), footer: { text: m.league.name } }], components: rows.slice(0, 5) };
}

async function waiverClaimAction(ctx: ActionContext, cid: CustomId): Promise<ComponentResult> {
  const { db, link, interaction } = ctx;
  const m0 = await membership(db, cid.id, link.userId);
  if (!m0 || !seated(m0)) return { note: "You do not run a team in that league." };
  if (cid.action === "cancel") { claimStates.delete(builderKey(link.userId, m0.league.id)); return { edit: { content: "Claim cancelled.", embeds: [], components: [] } }; }
  const st = getClaim(link.userId, m0.league.id);
  if (!st) return { edit: { content: "That claim timed out. Run /claim again.", embeds: [], components: [] } };
  // The claim stays with the team it was started for (a manager with several teams).
  const m = actingAs(m0, st.franchiseId);
  const values: string[] = (interaction.data?.values ?? []).map(String);
  if (cid.action === "drop") {
    // One menu per roster group: a pick replaces the drop; an emptied menu clears it only when the current drop was in that group.
    const { groups } = await rosterOptions(db, m.league.id, m.mine.id, new Set());
    const inGroup = !!groups[Number(cid.extra ?? -1)]?.options.some((o) => o.value === st.drop);
    st.drop = values[0] ?? (inGroup ? null : st.drop);
    return { edit: await claimPayload(ctx, m, st) };
  }
  if (cid.action === "bid") {
    const raw = modalValue(interaction, "bid").trim().replace(/^\$/, "");
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isFinite(n)) return { note: "A bid is a whole number of dollars." };
    st.bid = n;
    return { edit: await claimPayload(ctx, m, st) };
  }
  if (cid.action === "go") {
    const { info } = await rosterOptions(db, m.league.id, m.mine.id, new Set());
    const dropName = st.drop ? (info.get(st.drop)?.name ?? "a player") : null;
    try {
      const out = await dynastyRosterMove(db, m.league, { id: m.mine.id, name: m.mine.name }, link.userId, { add: st.playerId, drop: st.drop, bid: st.bid }, { byCommissioner: false });
      if (st.playerId) outsideContest().noteMove({ leagueId: m.league.id, franchiseId: m.mine.id, actorUserId: link.userId, kind: "claimed" in out ? "claim" : "add", playerId: String(st.playerId), atMs: clockNow() });
      claimStates.delete(builderKey(link.userId, m.league.id));
      const line = claimResultLine(out, st.playerName, dropName);
      return { edit: { embeds: [{ title: "claimed" in out ? "Claim in" : "queued" in out ? "Move queued" : "Done", color: GREEN, description: line, footer: { text: m.league.name } }], components: [row(linkButton("Open my team", leagueUrl(ctx.site, m.league, "team")))] }, note: line };
    } catch (e) {
      return { note: `${siteName()} said: ${String(fieldAt(e, "message") ?? "that move did not go through")}` };
    }
  }
  return { note: "That claim button is out of date." };
}

// ── /commish: trades waiting on the commissioner, the draft clock, open a seat, pin a note ──

async function commishView(ctx: ActionContext, m: Membership, sub: string): Promise<MessagePayload> {
  if (!m.isCommissioner) return { content: "Commissioner only." };
  if (sub === "trades") return commishTradesPayload(ctx, m);
  if (sub === "draft") return commishDraftPayload(ctx, m);
  if (sub === "open") return commishOpenPayload(ctx, m);
  if (sub === "note") return commishNotePayload(ctx, m);
  return { content: "Try /commish trades, /commish draft, /commish open or /commish note." };
}

async function commishTradesPayload(ctx: ActionContext, m: Membership, line?: string): Promise<MessagePayload> {
  const { db, site } = ctx;
  const waiting: TradeRow[] = await db.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, m.league.id), eq(hostedTrades.status, "accepted"))).orderBy(desc(hostedTrades.updatedAt)).limit(20);
  if (!waiting.length) return { embeds: [{ title: "Trades waiting on you", color: ORANGE, description: `${line ? `**${line}**\n` : ""}None right now.`, footer: { text: m.league.name } }], components: [row(linkButton("Trade desk", leagueUrl(site, m.league, "league")))] };
  const policy = resolveReviewPolicy(m.league.settings);
  const embeds: MessageEmbed[] = [];
  const components: Row[] = [];
  if (line) embeds.push({ color: ORANGE, description: `**${line}**` });
  for (const t of waiting.slice(0, 4)) {
    const summary = await tradeSummary(db, m, assetsOf(t.payload));
    const review = policy.mode === "vote" ? "Up for a league vote; you can still step in." : "Both sides accepted; waiting on you.";
    embeds.push({ title: `Trade ${waiting.indexOf(t) + 1} of ${waiting.length}`, color: ORANGE, description: `${summary}\n\n${review}` });
    components.push(row(
      button("Approve", packCustomId({ kind: "commish", action: "approve", id: t.id, extra: m.league.id }), ButtonStyle.SUCCESS),
      button("Veto", packCustomId({ kind: "commish", action: "veto", id: t.id, extra: m.league.id }), ButtonStyle.DANGER),
      linkButton("View", `${site}/leagues/fun/${leagueNumberOf(m.league) ?? m.league.id}?tab=league&trade=${t.id}`),
    ));
  }
  return { embeds, components: components.slice(0, 5) };
}

async function commishDraftPayload(ctx: ActionContext, m: Membership, line?: string): Promise<MessagePayload> {
  const d = await leagueDraft(ctx.db, m.league.id);
  const view = await draftView(ctx, m);
  if (!d) return view;
  const embeds = (view.embeds ?? []).map((e: MessageEmbed, i: number) => (i === 0 && line ? { ...e, description: `**${line}**\n${e.description ?? ""}` } : e));
  const buttons: Button[] = [];
  if (d.status === "active") buttons.push(button("Pause", packCustomId({ kind: "commish", action: "pause", id: m.league.id }), ButtonStyle.SECONDARY));
  if (d.status === "paused") buttons.push(button("Resume", packCustomId({ kind: "commish", action: "resume", id: m.league.id }), ButtonStyle.SUCCESS));
  if (d.status === "active" || d.status === "paused") buttons.push(button("Undo last pick", packCustomId({ kind: "commish", action: "undo", id: m.league.id }), ButtonStyle.DANGER));
  buttons.push(linkButton("Open the draft room", draftRoomUrl(d.id)));
  return { embeds: embeds.length ? embeds : [{ title: `${md(m.league.name)} draft`, color: PURPLE, description: view.content ?? "" }], components: [row(...buttons)] };
}

async function commishOpenPayload(ctx: ActionContext, m: Membership, line?: string): Promise<MessagePayload> {
  const seated = m.franchises.filter((f) => f.userId && f.userId !== m.league.commissionerUserId);
  const desc = [line ? `**${line}**` : null, seated.length ? "Pick the team to hand back to the league. Its manager loses the seat; the league gets a claim card." : "Every seat is either open or the commissioner's own."].filter(Boolean).join("\n");
  const components = seated.length ? [row(select(packCustomId({ kind: "commish", action: "open", id: m.league.id }), "Open this seat", seated.slice(0, 25).map((f) => ({ label: String(f.name).slice(0, 100), value: f.id }))))] : [];
  return { embeds: [{ title: "Open a seat", color: ORANGE, description: desc, footer: { text: m.league.name } }], components };
}

async function commishNotePayload(ctx: ActionContext, m: Membership, line?: string): Promise<MessagePayload> {
  const [fresh]: { settings: unknown }[] = await ctx.db.select({ settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, m.league.id));
  const noteBody = fieldAt(fresh?.settings, "note", "body");
  const desc = [line ? `**${line}**` : null, noteBody ? `Pinned now: ${noteBody}` : "No note pinned.", "The note sits at the top of the League tab for every manager."].filter(Boolean).join("\n");
  return { embeds: [{ title: "League note", color: NAVY, description: clip(desc, 3900), footer: { text: m.league.name } }], components: [row(
    button(noteBody ? "Change the note" : "Write a note", packCustomId({ kind: "commish", action: "note", id: m.league.id }), ButtonStyle.PRIMARY),
    button("Clear the note", packCustomId({ kind: "commish", action: "clearnote", id: m.league.id }), ButtonStyle.SECONDARY, !noteBody),
  )] };
}

async function commishAction(ctx: ActionContext, cid: CustomId): Promise<ComponentResult> {
  const { db, link, interaction } = ctx;
  const leagueId = cid.action === "approve" || cid.action === "veto" ? String(cid.extra ?? "") : cid.id;
  const m = leagueId ? await membership(db, leagueId, link.userId) : null;
  if (!m?.isCommissioner) return { note: "Commissioner only." };
  const actor = ctx.discordUser.global_name ?? ctx.discordUser.username;
  try {
    if (cid.action === "approve" || cid.action === "veto") {
      await commissionerResolveTrade(db, cid.id, cid.action, link.userId, clockNow(), m.league.id, cid.action === "veto" ? "Vetoed from Discord" : null);
      return { edit: await commishTradesPayload(ctx, m, cid.action === "veto" ? "Trade vetoed." : "Trade approved and executed.") };
    }
    if (cid.action === "pause" || cid.action === "resume" || cid.action === "undo") {
      const d = await leagueDraft(db, m.league.id);
      if (!d) return { note: "No draft to run." };
      if (cid.action === "pause") await pauseDraft(db, d.id, link.userId, clockNow());
      else if (cid.action === "resume") await resumeDraft(db, d.id, link.userId, clockNow());
      else await undoAny(db, d.id, link.userId, clockNow());
      return { edit: await commishDraftPayload(ctx, m, cid.action === "pause" ? "Draft paused." : cid.action === "resume" ? "Draft resumed." : "Last pick undone.") };
    }
    if (cid.action === "open") {
      const fid = String(interaction.data?.values?.[0] ?? "");
      if (!fid) return { note: "Pick a team." };
      await openTeam(db, m.league.id, fid, link.userId, `Opened from Discord by ${actor}`);
      const fresh = await membership(db, m.league.id, link.userId);
      return { edit: await commishOpenPayload(ctx, fresh ?? m, `${nameOf(m, fid)} is open.`) };
    }
    if (cid.action === "note") {
      const body = modalValue(interaction, "note").trim();
      await setNote(db, m.league, link.userId, body, actor);
      return { edit: await commishNotePayload(ctx, m, body ? "Note pinned." : "Note cleared.") };
    }
    if (cid.action === "clearnote") {
      await setNote(db, m.league, link.userId, "", actor);
      return { edit: await commishNotePayload(ctx, m, "Note cleared.") };
    }
  } catch (e) {
    return { note: `${siteName()} said: ${String(fieldAt(e, "message") ?? "that did not go through")}` };
  }
  return { note: "That commissioner button is out of date." };
}
