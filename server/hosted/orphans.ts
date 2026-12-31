/**
 * Orphan teams, the marketplace list and public league pages (dynasty build
 * plan 7.5). A commissioner opens a team (its owner is cleared and the team
 * goes on the league's orphan list in settings), a signed-in visitor takes
 * it over, and leagues that opt into the marketplace or are public show a
 * page with a summary, standings, open teams with a roster pitch and how to
 * join. No migration: orphans and the marketplace live in league settings.
 */
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit, hostedDrafts } from "../../shared/models/hostedLeagues";
import { runByFanRanked, isSitePool } from "../../shared/hosted/siteHosted";
import { clampTeamName, NAME_MIN } from "../../shared/hosted/names";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { players } from "../../shared/models/players";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { assertChatClean } from "./chatSafetyError";
import { postSystemMessage, enqueueLeagueJoined } from "./fun/onboarding";
import { afterSeatLeft } from "./fun/gaps";
import { notifySeatOpened } from "./notifyEvents";
import { postOpenTeamCard, settleOpenTeamCard, discordInBackground } from "./discord";
import { resolveLeagueId, leagueNumberOf } from "./fun/leagueNumber";
import { rankedFranchiseIds } from "./draftOrder";
import { defaultRanks, type RankLookup } from "./tradeValues";
import { dynastyTradeRank } from "@shared/rankValue";
import { resolveConstitution } from "@shared/hosted/constitution";
import { openSeatsOf, removedFromLeague, takeSeat, vacateSeat } from "./openSeats";
import { managedTeamsWhere } from "./teamManagers";
import { patchLeagueSettings } from "./leagueSettings";
import { OPEN_ENTRY_CAP, OPEN_STATES, listableLeagues } from "./openLeagues";
import { resolveMarketplace, orphanMap, leagueFacts, leagueSummary, rosterPitch, type OrphanEntry } from "@shared/hosted/marketplace";
import { sandboxOf } from "./sandbox";
import { isTestLeague } from "../../shared/hosted/testDraft";
import { multiTeamOn } from "./actingFranchise";
import { hostedCapConfig } from "@shared/hosted/contracts";
import { hostedFormatOf, hostedFormatLabel, hostedFormatLabelOf } from "@shared/hosted/leagueType";
import { roomFactsFor } from "./publicRooms";
import { joinableTeams, REMOVED_BY_COMMISSIONER_MESSAGE, seatAnswer } from "@shared/hosted/join";
import { commissionerUserIds } from "@shared/hosted/commissioners";
import { addOnGame, poolEntries } from "./addOnGames";
import { isOneDraftKind } from "../../shared/hosted/funRules";
import { ofSport } from "./leagueScope";
import { outsideContest } from "./outsideContest";
import { requireLeague } from "./rows";

async function loadLeague(db: HostedDb, leagueId: string) {
  const league = await requireLeague(db, leagueId);
  return league;
}
async function loadFranchise(db: HostedDb, leagueId: string, franchiseId: string) {
  const [f] = await db.select().from(hostedFranchises).where(and(eq(hostedFranchises.id, franchiseId), eq(hostedFranchises.leagueId, leagueId)));
  if (!f) throw err("not_found", "team not found");
  return f;
}
/** Replaces the open-team list under the league row lock, so a write made since the league was read (a public room filling on this claim, D3) stays. */
async function setOrphans(db: HostedDb, league: any, orphans: Record<string, OrphanEntry>) {
  await patchLeagueSettings(db, league.id, (s) => {
    const { orphans: _o, ...rest } = s;
    return Object.keys(orphans).length ? { ...rest, orphans } : rest;
  });
}

/**
 * Commissioner: clear the owner and list the team as open. The note goes to league chat, the open-team card and the
 * manager who held the seat, so the league chat's word filter refuses it first (422 chat_refused), before anything is read.
 */
export async function openTeam(db: HostedDb, leagueId: string, franchiseId: string, actorUserId: string, note = "") {
  assertChatClean(String(note ?? "").slice(0, 300));
  const league = await loadLeague(db, leagueId);
  const f = await loadFranchise(db, leagueId, franchiseId);
  // The commissioner's own team never opens, as Open the Team and Remove refuse it.
  if (f.userId && f.userId === league.commissionerUserId) throw err("bad_request", "The commissioner's team cannot be opened. Hand the league to someone else first.");
  const orphans = orphanMap(league.settings);
  if (orphans[franchiseId]) throw err("bad_state", `${f.name} is already open`);
  const previousOwner = f.userId ?? null;
  // A team nobody has managed yet has no manager to remove, so its claim link stays as it is.
  if (previousOwner) await vacateSeat(db, franchiseId);
  orphans[franchiseId] = { openedAt: new Date(clockNow()).toISOString(), note: String(note ?? "").slice(0, 300) };
  await setOrphans(db, league, orphans);
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "team_opened", payload: { franchiseId, name: f.name, previousOwner, note: orphans[franchiseId].note } });
  await postSystemMessage(db, leagueId, `${f.name} is open for a new manager.${orphans[franchiseId].note ? ` ${orphans[franchiseId].note}` : ""}`, { discord: false });
  discordInBackground(postOpenTeamCard(db, leagueId, { franchiseId, name: f.name, note: orphans[franchiseId].note }));
  if (previousOwner !== actorUserId) await notifySeatOpened(db, leagueId, previousOwner, { teamName: f.name, note: orphans[franchiseId].note }); // COMM-8
  // The old manager's co-commissioner role and Discord roles go with their last team here.
  await afterSeatLeft(db, leagueId, previousOwner, { id: f.id, name: f.name }, actorUserId);
  return { ok: true, franchiseId, previousOwner };
}

/** Commissioner: take the team off the open list without assigning it. */
export async function closeTeam(db: HostedDb, leagueId: string, franchiseId: string, actorUserId: string) {
  const league = await loadLeague(db, leagueId);
  const orphans = orphanMap(league.settings);
  if (!orphans[franchiseId]) throw err("bad_state", "that team is not open");
  delete orphans[franchiseId];
  await setOrphans(db, league, orphans);
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "team_closed", payload: { franchiseId } });
  discordInBackground(settleOpenTeamCard(db, leagueId, franchiseId, "The commissioner closed this opening.", "Opening closed").then((edited) => ({ sent: edited })));
  return { ok: true };
}

/**
 * Where a Take Over comes from: the public league page (the website's and the app's), or the open-team card the league
 * posts to its own Discord server (server/discord/actions.ts), which the commissioner chose to post to.
 */
export type TakeOverDoor = "page" | "discord";

/**
 * A signed-in visitor takes over an open team; one team per person per league unless the league allows several
 * (membership.multiTeam). From the page, only in a league with a public page (hasPublicPage: public, or listed as
 * Looking for Managers; plan 7.5, "private unlisted leagues have no public page") or for someone already in the league
 *. Never for a person
 * the commissioner removed and has not let back in (openSeats.ts removedFromLeague), by either door.
 */
export async function claimOrphan(db: HostedDb, leagueId: string, franchiseId: string, user: { id: string }, teamName?: string | null, door: TakeOverDoor = "page") {
  const league = await loadLeague(db, leagueId);
  // A team they own or co-manage here (teamManagers.ts managedTeamsWhere) is the team they run.
  const mine = await db.select({ id: hostedFranchises.id }).from(hostedFranchises).where(and(eq(hostedFranchises.leagueId, leagueId), await managedTeamsWhere(db, user.id)));
  const inLeague = mine.length > 0 || commissionerUserIds(league).includes(user.id);
  // A private league's open teams are not on offer to strangers: the same answer as a league with no public page.
  if (door === "page" && !inLeague && !hasPublicPage(league)) throw err("not_found", "league not found");
  const f = await loadFranchise(db, leagueId, franchiseId);
  const orphans = orphanMap(league.settings);
  if (!orphans[franchiseId] || f.userId) throw err("bad_state", "that team is not open");
  // The one seat rule (shared/hosted/join.ts seatAnswer): open while the league is, and in a dynasty offseason (JOIN-10).
  const seat = seatAnswer("takeover", { kind: league.kind, state: league.state });
  if (!seat.ok) throw err("bad_state", seat.message);
  if (mine.length && !multiTeamOn(league.settings)) throw err("already_in_league", "you already run a team in this league");
  if (await removedFromLeague(db, leagueId, user.id)) throw err("bad_franchise", REMOVED_BY_COMMISSIONER_MESSAGE);
  // The claimer's own name when it meets the one team-name rule (W024: NAME_MIN, TEAM_NAME_MAX); otherwise the seat keeps its name.
  const typed = clampTeamName(teamName);
  const name = typed.length >= NAME_MIN ? typed : f.name;
  // Someone who claimed it a moment earlier holds it now: the same answer as reading it after them.
  // One team per person, checked again under the seat's lock: two take-overs at once never seat them twice.
  const onlyTeam = multiTeamOn(league.settings) ? {} : { onlyTeam: () => err("already_in_league", "you already run a team in this league") };
  if (!(await takeSeat(db, { franchiseId, userId: user.id, name, ...onlyTeam }))) throw err("bad_state", "that team is not open");
  delete orphans[franchiseId];
  await setOrphans(db, league, orphans);
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId: user.id, action: "team_claimed", payload: { franchiseId, name, was: f.name }, createdAt: new Date(clockNow()) });
  await enqueueLeagueJoined(db, league, { id: franchiseId, name, userId: user.id }).catch(() => null);
  discordInBackground(settleOpenTeamCard(db, leagueId, franchiseId, `${name} has a new manager.`).then((edited) => ({ sent: edited })));
  return { ok: true, leagueId, franchiseId, name };
}

/**
 * A team that got its manager by the invite link or its claim link comes off the open list.
 * `league` is the league as the caller read it; nothing is written unless the team is listed. True when it was.
 */
export async function openingFilled(db: HostedDb, league: { id: string; settings?: any }, franchiseId: string, teamName: string): Promise<boolean> {
  if (!orphanMap(league.settings)[franchiseId]) return false;
  await patchLeagueSettings(db, league.id, (s) => {
    const { [franchiseId]: _filled, ...rest } = orphanMap(s);
    const { orphans: _o, ...settings } = s;
    return Object.keys(rest).length ? { ...settings, orphans: rest } : settings;
  });
  discordInBackground(settleOpenTeamCard(db, league.id, franchiseId, `${teamName} has a new manager.`).then((edited) => ({ sent: edited })));
  return true;
}

/** Open teams with a roster pitch; ranks injectable for tests. */
export async function listOrphans(db: HostedDb, league: any, ranks?: RankLookup) {
  const orphans = orphanMap(league.settings);
  const ids = Object.keys(orphans);
  if (!ids.length) return [] as any[];
  const franchises = await db.select().from(hostedFranchises).where(inArray(hostedFranchises.id, ids));
  const rows = await db.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot, name: players.name, positions: players.positions })
    .from(hostedRosters).leftJoin(players, eq(players.id, hostedRosters.playerId)).where(and(eq(hostedRosters.leagueId, league.id), inArray(hostedRosters.franchiseId, ids)));
  const r = ranks ?? (await defaultRanks().catch(() => ({ staff: new Map<string, number>(), dynasty: new Map<string, number>() })));
  const capOn = !!hostedCapConfig(league.settings);
  const contracts = capOn ? await db.select({ franchiseId: hostedContracts.franchiseId, salary: hostedContracts.salary }).from(hostedContracts).where(and(eq(hostedContracts.leagueId, league.id), inArray(hostedContracts.franchiseId, ids))) : [];
  return franchises.map((f) => {
    const roster = rows.filter((x) => x.franchiseId === f.id);
    const pitch = rosterPitch(roster.map((x) => ({ name: x.name ?? x.playerId, positions: x.positions, rank: dynastyTradeRank(r.staff.get(x.playerId) ?? null, r.dynasty.get(x.playerId) ?? null) })));
    const payroll = contracts.filter((c) => c.franchiseId === f.id).reduce((a: number, c: any) => a + Number(c.salary ?? 0), 0);
    return { id: f.id, name: f.name, openedAt: orphans[f.id].openedAt, note: orphans[f.id].note, rosterSize: roster.length, pitch, payroll: capOn ? Math.round(payroll * 100) / 100 : null };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export function isShowable(league: any): boolean {
  return league.visibility === "public" || resolveMarketplace(league.settings).listed;
}

/** Does the league have a public page (/leagues/public/:id)? A showable league that is not a sandbox copy or a test league. */
export function hasPublicPage(league: any): boolean {
  return isShowable(league) && !sandboxOf(league.settings) && !isTestLeague(league.settings);
}

/**
 * The invite a public page may show: a public league, or one listed as Looking for Managers
 * (the marketplace switch, which also puts it on the Host page with a Join button), and never when the
 * commissioner made the league claim-link only (membership.openJoin false). Pure.
 */
export function publicInviteOf(league: any): string | null {
  if (league?.settings?.membership?.openJoin === false) return null;
  return isShowable(league) ? league.inviteCode ?? null : null;
}

/** The public page: summary, standings, open teams and how to join. */
export async function publicLeague(db: HostedDb, idOrNumber: string, ranks?: RankLookup) {
  const leagueId = await resolveLeagueId(db, idOrNumber);
  const league = await loadLeague(db, leagueId);
  if (!hasPublicPage(league)) throw err("not_found", "league not found");
  const franchises = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)).orderBy(hostedFranchises.draftPosition);
  const names = new Map<string, string>(franchises.map((f) => [String(f.id), String(f.name)] as [string, string]));
  let standings: { rank: number; team: string }[] = [];
  try { const { ranked, source } = await rankedFranchiseIds(db, leagueId, { league, shared: true }); if (source === "standings") standings = ranked.map((id, i) => ({ rank: i + 1, team: names.get(id) ?? "team" })); } catch { standings = []; }
  const owned = franchises.filter((f) => f.userId).length;
  const cap = league.teamCount ?? franchises.length;
  const openIds = new Set(joinableTeams(league.settings, franchises).map((f) => f.id));
  const m = resolveMarketplace(league.settings);
  const c = resolveConstitution(league.settings);
  return {
    league: { id: league.id, number: leagueNumberOf(league), name: league.name, kind: league.kind, format: hostedFormatOf(league), formatName: hostedFormatLabelOf(league), seasonYear: league.seasonYear, state: league.state, teamCount: cap, visibility: league.visibility },
    summary: leagueSummary(league.settings, league.kind ?? "dynasty", cap),
    blurb: m.blurb, contact: m.contact,
    // One open-seat rule for this page, the marketplace and the Host page (openSeats.ts, Sep 27 2026).
    members: owned, openSeats: openSeatsOf(league, franchises).open,
    inviteCode: publicInviteOf(league),
    standings,
    // A public room's house teams (E7) have no manager but are not open: the same seat rule as openSeats above.
    teams: franchises.map((f) => ({ id: f.id, name: f.name, open: openIds.has(f.id) })),
    orphans: await listOrphans(db, league, ranks),
    constitution: c.current ? c.current.body.slice(0, 600) : null,
  };
}

/**
 * Leagues to Join: a Playoff Draft or Long Ball league
 * leaves the directory once its draft has started (active or paused), finished, or the league has moved into its
 * season. Dynasty leagues stay, since their open teams can be taken over mid-season; pools have no draft. Pure.
 */
export function draftStillToRun(league: { kind?: string | null; state?: string | null }, draftStatuses: string[]): boolean {
  if (!isOneDraftKind(league.kind)) return true;
  if (league.state === "in_season" || league.state === "offseason") return false;
  return !draftStatuses.some((s) => s === "active" || s === "paused" || s === "complete");
}

/**
 * A one-draft league whose draft start has come and gone without the draft running. Its next draft is still scheduled, for a time already
 * past. Such a room leaves every public list; its members still see it on their own leagues page. Pure.
 */
export function draftTimePassed(league: { kind?: string | null }, drafts: { status: string | null; scheduledAt: Date | string | null }[], nowMs: number): boolean {
  if (!isOneDraftKind(league.kind)) return false;
  const open = drafts.filter((d) => d.status !== "complete");
  if (!open.length || open.some((d) => d.status !== "scheduled")) return false;
  const times = open.map((d) => (d.scheduledAt ? new Date(d.scheduledAt).getTime() : NaN)).filter((t) => Number.isFinite(t));
  return times.length > 0 && Math.max(...times) <= nowMs;
}

/**
 * Every league a manager could join today: public or listed, with open seats or open teams. `viewer`: whether the
 * person is an admin, for the Grand Prize chip.
 */
export async function marketplaceList(db: HostedDb, nowMs: number = Date.now(), viewer: { isAdmin: boolean } = { isAdmin: false }) {
  const rows = await db.select().from(hostedLeagues)
    .where(and(inArray(hostedLeagues.state, [...OPEN_STATES]), or(eq(hostedLeagues.visibility, "public"), sql`coalesce(${hostedLeagues.settings} -> 'marketplace' ->> 'listed', 'false') = 'true'`), ofSport("baseball")))
    .orderBy(desc(hostedLeagues.createdAt));
  // The same exclusions as /api/hosted/public and /api/hosted/open-leagues (WP10 10.18).
  const real = listableLeagues(rows as any[]);
  if (!real.length) return [] as any[];
  const fr = await db.select({ id: hostedFranchises.id, leagueId: hostedFranchises.leagueId, userId: hostedFranchises.userId, name: hostedFranchises.name }).from(hostedFranchises).where(inArray(hostedFranchises.leagueId, real.map((r) => r.id))).orderBy(hostedFranchises.draftPosition);
  // Find a League directory: each league's next draft, how it runs, and who hosts it.
  const drafts = await db.select({ leagueId: hostedDrafts.leagueId, scheduledAt: hostedDrafts.scheduledAt, status: hostedDrafts.status, mode: hostedDrafts.mode, pickClockSeconds: hostedDrafts.pickClockSeconds, rounds: hostedDrafts.rounds })
    .from(hostedDrafts).where(inArray(hostedDrafts.leagueId, real.map((r) => r.id))).catch(() => []);
  const nextDraft = (leagueId: string) => drafts
    .filter((d) => d.leagueId === leagueId && d.status !== "complete")
    .sort((a, b) => new Date(a.scheduledAt ?? 8.64e15).getTime() - new Date(b.scheduledAt ?? 8.64e15).getTime())[0] ?? null;
  const joinable = real.filter((l) => draftStillToRun(l, drafts.filter((d) => d.leagueId === l.id).map((d) => String(d.status)))
    && !draftTimePassed(l, drafts.filter((d) => d.leagueId === l.id), nowMs));
  // A Best Ball 40 room (E1): its newest startup draft, done or not, says where it stands for the lobby card and listings.
  const rooms = await roomFactsFor(db, joinable);
  // The site pool's entry close, so Join a League stops offering it once entries close. A Box Pool's entry lock too, so Open Now
  // and Join a League drop it once its entries lock.
  const entries = new Map<string, Awaited<ReturnType<typeof poolEntries>>>();
  for (const l of joinable) if (addOnGame(l.kind)?.entries) entries.set(l.id, await poolEntries(db, l, nowMs).catch(() => null));
  // The Grand Prize chip (spec 2.5): one facts read for every card.
  const grandPrize = await outsideContest().badges(db, joinable, nowMs, viewer);
  return joinable.map((l) => {
    const mine = fr.filter((f) => f.leagueId === l.id);
    const om = orphanMap(l.settings);
    const orphans = Object.keys(om).length;
    // A pool's cap is its member cap, not its team rows.
    const pool = l.kind === "one_and_done" || l.kind === "october_box";
    const memberCap = Number(l.settings?.membership?.maxMembers);
    const cap = pool && Number.isFinite(memberCap) && memberCap > 0 ? memberCap : (l.teamCount ?? mine.length);
    const entryOpen = pool && cap >= OPEN_ENTRY_CAP;
    const openSeats = openSeatsOf(l, mine).open;
    const m = resolveMarketplace(l.settings);
    const d = nextDraft(l.id);
    const hostedBy = runByFanRanked(l.settings) ? "fanranked" : null;
    // The card's facts line already says Run by FanRanked, so the note only adds what the facts do not.
    const note = m.blurb || (hostedBy && l.kind === "playoff_draft" ? "Every drafted player scores." : null);
    return {
      id: l.id, number: leagueNumberOf(l), name: l.name, kind: l.kind, format: hostedFormatOf(l), formatName: hostedFormatLabelOf(l), seasonYear: l.seasonYear, state: l.state, teamCount: cap, members: mine.filter((f) => f.userId).length, openSeats, entryOpen, orphans, blurb: m.blurb, listed: m.listed, visibility: l.visibility, summary: leagueSummary(l.settings, l.kind ?? "dynasty", cap).slice(0, 3),
      // The open leagues table: the setup fact by fact, and the teams with a manager, both already on the
      // league's public page. An open-entry pool can hold hundreds of teams, so it sends no names.
      // formatGroup names the format the league is saved under (formatName reads Contract for a dynasty league on contracts).
      formatGroup: hostedFormatLabel(hostedFormatOf(l)), facts: leagueFacts(l.settings, l.kind ?? "dynasty"),
      managers: entryOpen ? [] : mine.filter((f) => f.userId).map((f) => f.name),
      draftAt: d?.scheduledAt ? new Date(d.scheduledAt).toISOString() : null, draftMode: d?.mode ?? null, pickClockSeconds: d?.pickClockSeconds ?? null,
      rounds: Number(d?.rounds ?? l.settings?.game?.rounds) || null,
      // A claim-link-only league lists no invite code.
      inviteCode: l.visibility === "public" ? publicInviteOf(l) : null, hostedBy, note,
      room: rooms.get(l.id) ?? null,
      sitePool: isSitePool(l), featured: !!l.settings?.featured, promo: l.settings?.game?.promo ?? null, entries: entries.get(l.id) ?? null,
      grandPrize: grandPrize.get(l.id) ?? null,
    };
  }).sort((a, b) => b.openSeats - a.openSeats || b.members - a.members); // openSeats already counts the orphans
}
