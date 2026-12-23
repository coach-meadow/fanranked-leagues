/**
 * Handing a league to the person who will run it: the link's reads and writes. The rules and every
 * word are shared/hosted/leagueHandoff.ts.
 *
 *   makeHandoffLink    the league's commissioner, when they are a FanRanked admin, makes the one link (a new one
 *                      replaces the old, which stops working). Kept on the league row at settings.handoff.
 *   cancelHandoffLink  takes the link away.
 *   handoffTarget      the league a token opens.
 *   handoffPreview     what the page shows before anyone signs in: the league and the teams to pick from.
 *   acceptHandoff      the person with the link takes a team and the league. In one transaction under the league row
 *                      lock: the link is checked and used up, they are seated (on an open team, or on the team the
 *                      old commissioner held), and every other team the old commissioner held opens. Then the role
 *                      moves through transferCommissioner (leagueSetup.ts), with the old commissioner leaving outright.
 *
 * Seats change through openSeats.ts (takeSeat, handOverSeat, vacateSeat), the role through leagueSetup.ts.
 */
import { asc, eq, sql } from "drizzle-orm";
import { hostedFranchises, hostedLeagues } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { liveHandoffOf, handoffPath, takeoverTeams, HANDOFF_REFUSALS, type HandoffPreview, type HandoffTaken } from "../../shared/hosted/leagueHandoff";
import { clockNow } from "../lib/clock";
import { type HostedDb } from "./core/db";
import { DraftEngineError, err } from "./core/errors";
import { isDemoLeague } from "./demoLeagues";
import { leagueNumberOf } from "./fun/leagueNumber";
import { isAdminUser } from "./hostingGate";
import { claimTeamName } from "./joinLeague";
import { patchLeagueSettings } from "./leagueSettings";
import { transferCommissioner } from "./leagueSetup";
import { handOverSeat, newClaimToken, takeSeat, vacateSeat } from "./openSeats";
import { isSample } from "./leagueViewer";

type LeagueRow = typeof hostedLeagues.$inferSelect;
type FranchiseRow = typeof hostedFranchises.$inferSelect;
type Actor = { id: string; email?: string | null };

const leaguePath = (league: { id: string; settings: any }) => `/leagues/fun/${leagueNumberOf(league) ?? league.id}`;

/** Why this person cannot hand this league off, or null: its commissioner, when they are a FanRanked admin, and never a sample or demo league. */
function handOffRefusal(league: LeagueRow, actor: Actor): DraftEngineError | null {
  if (league.commissionerUserId !== actor.id) return err("bad_franchise", HANDOFF_REFUSALS.ownerOnly);
  if (!isAdminUser(actor)) return err("bad_franchise", HANDOFF_REFUSALS.adminOnly);
  if (isSample(league) || isDemoLeague(league)) return err("bad_request", HANDOFF_REFUSALS.sample);
  return null;
}
function assertMayHandOff(league: LeagueRow, actor: Actor): void {
  const refusal = handOffRefusal(league, actor);
  if (refusal) throw refusal;
}

/** Whether League Settings shows this person Hand Off League. */
export const mayHandOff = (league: LeagueRow, actor: Actor): boolean => handOffRefusal(league, actor) == null;

/** The open link, for the one who may hand the league off; null for everyone else and when there is none. */
export function handoffLinkFor(league: LeagueRow, actor: Actor): { path: string } | null {
  const h = liveHandoffOf(league);
  return h && mayHandOff(league, actor) ? { path: handoffPath(h.token) } : null;
}

/** Make the league's hand-off link. A link made earlier stops working. */
export async function makeHandoffLink(db: HostedDb, league: LeagueRow, actor: Actor): Promise<{ path: string }> {
  assertMayHandOff(league, actor);
  const token = `${newClaimToken()}${newClaimToken()}`;
  await patchLeagueSettings(db, league.id, (s) => ({ ...s, handoff: { token, by: actor.id, at: new Date(clockNow()).toISOString() } }));
  return { path: handoffPath(token) };
}

/** Take the league's hand-off link away. */
export async function cancelHandoffLink(db: HostedDb, league: LeagueRow, actor: Actor): Promise<{ ok: true }> {
  assertMayHandOff(league, actor);
  await patchLeagueSettings(db, league.id, (s) => { const { handoff: _gone, ...rest } = s; return rest; });
  return { ok: true };
}

/** The league a hand-off token opens, or null. */
export async function handoffTarget(db: HostedDb, token: string): Promise<LeagueRow | null> {
  if (!token) return null;
  const [league] = await (db as any).select().from(hostedLeagues).where(sql`${hostedLeagues.settings}->'handoff'->>'token' = ${token}`);
  return league && liveHandoffOf(league)?.token === token ? league : null;
}

const teamsOf = (db: any, leagueId: string): Promise<FranchiseRow[]> =>
  db.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)).orderBy(asc(hostedFranchises.draftPosition));

/** What the hand-off page shows: the league, the teams to pick from, and whether the reader already has a team here. */
export async function handoffPreview(db: HostedDb, league: LeagueRow, userId: string | null): Promise<HandoffPreview> {
  const d = db as any;
  const franchises = await teamsOf(d, league.id);
  const counts: { franchiseId: string; n: number }[] = await d.select({ franchiseId: hostedRosters.franchiseId, n: sql<number>`count(*)::int` }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)).groupBy(hostedRosters.franchiseId);
  const players = new Map(counts.map((c) => [c.franchiseId, Number(c.n)]));
  const sender = league.commissionerUserId;
  const mine = userId && userId !== sender ? franchises.find((f) => f.userId === userId) ?? null : null;
  return {
    league: { id: league.id, number: leagueNumberOf(league), name: league.name, teamCount: franchises.length, seasonYear: Number(league.seasonYear), path: leaguePath(league) },
    teams: takeoverTeams(franchises, sender).map((f) => ({ id: f.id, name: f.name, players: players.get(f.id) ?? 0 })),
    yours: mine ? { id: mine.id, name: mine.name } : null,
    sender: !!userId && userId === sender,
  };
}

/**
 * Use the link: `user` takes the team `body.franchiseId` names (or keeps one they already run here) and becomes the
 * commissioner; the old commissioner leaves. `body.teamName` renames the team they take; blank keeps its name.
 */
export async function acceptHandoff(db: HostedDb, token: string, user: Actor, body: { franchiseId?: unknown; teamName?: unknown }): Promise<HandoffTaken> {
  // The name is read before anything is written, so a refused name changes nothing (as a claim link does).
  const teamName = claimTeamName(body.teamName);
  const seated = await (db as any).transaction(async (tx: any) => {
    const [league]: LeagueRow[] = await tx.select().from(hostedLeagues).where(sql`${hostedLeagues.settings}->'handoff'->>'token' = ${token}`).for("update");
    // The link stands only while its maker is still the commissioner (liveHandoffOf).
    if (!league || liveHandoffOf(league)?.token !== token) throw err("not_found", HANDOFF_REFUSALS.gone);
    const sender = league.commissionerUserId;
    if (user.id === sender) throw err("bad_request", HANDOFF_REFUSALS.sender);
    const franchises = await teamsOf(tx, league.id);
    let seat = franchises.find((f) => f.userId === user.id) ?? null;
    if (!seat) {
      const pick = franchises.find((f) => f.id === String(body.franchiseId ?? "")) ?? null;
      if (!pick) throw err("bad_request", HANDOFF_REFUSALS.pick);
      if (pick.userId && pick.userId !== sender) throw err("conflict", HANDOFF_REFUSALS.taken);
      const took = pick.userId === sender ? await handOverSeat(tx, pick.id, sender, user.id) : await takeSeat(tx, { franchiseId: pick.id, userId: user.id });
      if (!took) throw err("conflict", HANDOFF_REFUSALS.race);
      seat = pick;
    }
    if (teamName) await tx.update(hostedFranchises).set({ name: teamName }).where(eq(hostedFranchises.id, seat.id));
    // Every other team the old commissioner held opens: they leave the league.
    for (const f of franchises) if (f.userId === sender && f.id !== seat.id) await vacateSeat(tx, f.id);
    // The link is used up with the seat, so a second person with a copy finds it gone.
    const { handoff: _used, ...settings } = (league.settings as any) ?? {};
    await tx.update(hostedLeagues).set({ settings, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
    return { league: { ...league, settings } as LeagueRow, sender, franchiseId: seat.id, teamName: teamName || seat.name };
  });
  await transferCommissioner(db, seated.league, seated.sender, user.id, { previousLeaves: true });
  return { ok: true, leagueId: seated.league.id, leagueNumber: leagueNumberOf(seated.league), franchiseId: seated.franchiseId, teamName: seated.teamName };
}
