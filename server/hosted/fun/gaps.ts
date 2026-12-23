/**
 * Onboarding-map gaps (spec §10 item 7 + map §9): co-commissioners,
 * unassign/remove, and the season board every fun step reads. Notifications
 * go through the outbox like everything else.
 */
import { and, eq } from "drizzle-orm";
import { clockNow } from "../../lib/clock";
import { notifySeatOpened, notifyCoCommissionerNamed } from "../notifyEvents";
import { bumpLeague } from "../leagueReadCache";
import { takeSeat, vacateSeat } from "../openSeats";
import { managedTeamsWhere } from "../teamManagers";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedLeagueAudit } from "../../../shared/models/hostedLeagues";
import { hostedDailyPicks, hostedBoxEntries } from "../../../shared/models/hostedFun";
import { type HostedDb } from "../core/db";
import { DraftEngineError } from "../core/errors";
import { etDate } from "../scoring/statSync";
import { earliestLockMs, teamGameOn } from "./daySchedule";
import { CO_COMMISSIONER_MAX, isCoCommissioner, stepDownRefusal, teamlessCoCommissioners, withoutCoCommissioner, type StepDownRefusal } from "../../../shared/hosted/commissioners";
import { SETTINGS_HELP } from "../../../shared/hosted/settingsHelp";
import { postSystemMessage } from "./onboarding";
import { managerNames } from "../managerNames";

const err = (code: string, msg: string) => new DraftEngineError(code, msg);

export interface BoardPlayer { id: string; name: string; team: string; positions: string[]; mlbamId: number | null; rank: number | null; /** players.is_prospect. */ isProspect?: boolean }
/** Season board in rank order (route/worker supplies getPlayersWithRankings). */
export type BoardLookup = () => Promise<BoardPlayer[]>;

/** A hosted_leagues row. Its settings are jsonb with no schema: each read below casts to the part it uses. */
type LeagueRow = typeof hostedLeagues.$inferSelect;

// ── Co-commissioners, unassign, remove ──────────────────────────────────────

// The rule lives in shared/hosted/commissioners.ts (WP7); the fun routes keep importing it from here.
export { isCoCommissioner };

/** Everyone who runs the league: the commissioner and the co-commissioners, each once (WP6: who hears about trades needing a decision). */
export const commissionerUserIds = (league: { commissionerUserId: string | null; settings: any }): string[] => {
  const co: string[] = Array.isArray(league.settings?.commissioners?.co) ? league.settings.commissioners.co.map(String) : [];
  return Array.from(new Set([league.commissionerUserId, ...co].filter((u): u is string => !!u)));
};

// The commissioner log for seat actions. Each one (open a team, remove a manager, assign a team, name or drop a
// co-commissioner) leaves one log row here, in the owner the website and the app both call, so each writes it once.
// The sentences are shared/hosted/auditText.ts auditLogText's; none of these actions reaches the activity feed (the
// chat line does). Handing over the league logs commissioner_transferred in leagueSetup.ts transferCommissioner.

/** A seat's team and manager by name, as the log row keeps them: the manager read before the seat changes hands. */
async function seatNames(db: HostedDb, league: { settings?: any }, f: { id: string; name?: string | null; userId?: string | null }) {
  const manager = (await managerNames(db, league.settings, [{ id: f.id, userId: f.userId ?? null }])).get(f.id) ?? null;
  return { franchiseId: f.id, franchiseName: f.name ?? null, userId: f.userId ?? null, managerName: manager };
}

async function auditSeat(db: HostedDb, leagueId: string, actorUserId: string, action: string, payload: Record<string, unknown>) {
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action, payload, createdAt: new Date(clockNow()) });
}

/** Who a seat action is logged as: the caller who did it, else the league's commissioner (admin tools). */
const seatActor = (league: { commissionerUserId?: string | null }, actorUserId?: string | null) => actorUserId || league.commissionerUserId || "system";

export async function setCoCommissioner(db: HostedDb, league: { id: string; settings: any; commissionerUserId: string }, actorUserId: string, userId: string, on: boolean) {
  if (actorUserId !== league.commissionerUserId) throw err("bad_franchise", "Only the commissioner can add co-commissioners");
  if (userId === league.commissionerUserId) throw err("bad_request", "That is the commissioner");
  const co: string[] = Array.isArray(league.settings?.commissioners?.co) ? [...league.settings.commissioners.co] : [];
  const next = on ? Array.from(new Set([...co, userId])) : co.filter((u) => u !== userId);
  if (next.length > CO_COMMISSIONER_MAX) throw err("bad_request", `Up to ${CO_COMMISSIONER_MAX} co-commissioners`);
  await db.update(hostedLeagues).set({ settings: { ...league.settings, commissioners: { co: next } }, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
  import("../../discord/guild").then((g) => g.setCommissionerRole(db, league.id, userId, on)).catch(() => undefined);
  if (on && !co.includes(userId)) await notifyCoCommissionerNamed(db, league.id, userId, actorUserId); // COMM-10
  if (on !== co.includes(userId)) {
    const [seat] = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises)
      .where(and(eq(hostedFranchises.leagueId, league.id), eq(hostedFranchises.userId, userId))).limit(1);
    const who = seat ? await seatNames(db, league, seat) : { franchiseId: null, franchiseName: null, userId, managerName: null };
    await auditSeat(db, league.id, actorUserId, "co_commissioner_named", { ...who, on });
  }
  return { co: next };
}

/**
 * Name or drop a co-commissioner by the seat they hold (the Members screen's menu, website and app): a seat with no
 * manager is refused, setCoCommissioner decides the rest, and league chat hears it.
 */
export async function nameCoCommissioner(db: HostedDb, league: { id: string; settings: any; commissionerUserId: string }, franchises: { id: string; name: string; userId: string | null }[], actorUserId: string, franchiseId: string, on: boolean) {
  const target = franchises.find((f) => f.id === franchiseId);
  if (!target?.userId) throw err("bad_request", "That seat has no manager");
  const r = await setCoCommissioner(db, league, actorUserId, target.userId, on);
  await postSystemMessage(db, league.id, `${target.name} is ${on ? "now" : "no longer"} a co-commissioner.`);
  return r;
}

/**
 * A co-commissioner steps down on their own (onboarding gap 6; the website's Members screen and the app). The refusal
 * (shared/hosted/commissioners.ts stepDownRefusal), or null once their name is off the list. As the website's has always
 * done, no chat line, log row or notice: they keep their team.
 */
export async function stepDownCoCommissioner(db: HostedDb, league: { id: string; settings: any; commissionerUserId: string | null }, userId: string): Promise<StepDownRefusal | null> {
  const refusal = stepDownRefusal(league, userId);
  if (refusal) return refusal;
  await db.update(hostedLeagues).set({ settings: withoutCoCommissioner(league.settings, userId), updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
  return null;
}

/**
 * Unassign: the seat stays (roster, picks, entry kept); the person is out. `how` names it in the commissioner log:
 * "open" (Open the Team) logs the team opened for a new manager, "remove" (Remove in a kind that keeps the seat) logs
 * the manager removed from it.
 */
export async function unassignFranchise(db: HostedDb, league: { id: string; commissionerUserId: string; settings?: any }, franchiseId: string, actorUserId?: string | null, how: "open" | "remove" = "open") {
  const [f] = await db.select().from(hostedFranchises).where(and(eq(hostedFranchises.id, franchiseId), eq(hostedFranchises.leagueId, league.id)));
  if (!f) throw err("not_found", "team not found");
  if (f.userId === league.commissionerUserId) throw err("bad_request", "The commissioner cannot be unassigned");
  const who = await seatNames(db, league, f);
  await vacateSeat(db, franchiseId);
  // A seat already open changes nothing, so it logs nothing.
  if (f.userId) await auditSeat(db, league.id, seatActor(league, actorUserId), how === "remove" ? "manager_removed" : "seat_opened", how === "remove" ? { ...who, teamRemoved: false } : who);
  // Admin routes (/api/admin, the site pool) call this outside the hosted write bump: the seat leaves the shared reads now.
  bumpLeague(league.id);
  await postSystemMessage(db, league.id, `${f.name} is now an open seat.`);
  await notifySeatOpened(db, league.id, f.userId, { teamName: f.name }); // COMM-8
  await afterSeatLeft(db, league.id, f.userId, { id: f.id, name: f.name }, seatActor(league, actorUserId));
  return { ok: true };
}

/**
 * What follows a person's seat opening, once the seat write has committed: leaving the league, the commissioner's Open
 * the Team, Remove, or Open Team from the open-team list. Someone who still runs a team here (Multiple Teams per
 * Manager, or a team they co-manage) keeps everything. Anyone else:
 * - stops being a co-commissioner;
 * - loses the league's Discord roles and the team-name nickname.
 * Never inside vacateSeat: that runs in callers' transactions, before their commit. Account deletion keeps its own path.
 */
export async function afterSeatLeft(db: HostedDb, leagueId: string, userId: string | null | undefined, team: { id: string; name: string }, actorUserId: string): Promise<void> {
  if (!userId) return;
  const stillHere = (await db.select({ id: hostedFranchises.id }).from(hostedFranchises).where(and(eq(hostedFranchises.leagueId, leagueId), await managedTeamsWhere(db, userId))).limit(1)).length > 0;
  if (stillHere) return;
  const dropped: any = await db.transaction(async (tx) => {
    const [row] = await tx.select({ settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId)).for("update");
    if (!row || !isCoCommissioner(row, userId)) return null;
    await tx.update(hostedLeagues).set({ settings: withoutCoCommissioner(row.settings, userId), updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
    return row.settings ?? {};
  });
  if (dropped) {
    bumpLeague(leagueId);
    const managerName = (await managerNames(db, dropped, [{ id: team.id, userId }])).get(team.id) ?? null;
    await auditSeat(db, leagueId, actorUserId, "co_commissioner_named", { franchiseId: team.id, franchiseName: team.name, userId, managerName, on: false }).catch(() => undefined);
  }
  import("../../discord/guild").then((g) => g.unseatMember(db, leagueId, userId)).catch(() => undefined);
}

/**
 * The commissioner drops a co-commissioner who runs no team here: the Members screen lists them apart from
 * the seats, website and app. Refused for someone who still runs a team: their own row's menu does it.
 */
export async function dropTeamlessCoCommissioner(db: HostedDb, league: { id: string; settings: any; commissionerUserId: string }, franchises: { userId: string | null }[], actorUserId: string, userId: string) {
  if (!teamlessCoCommissioners(league, franchises).includes(userId)) {
    throw err("bad_request", franchises.some((f) => f.userId === userId) ? "That co-commissioner runs a team. Use the menu on their team." : "That person is not a co-commissioner");
  }
  return setCoCommissioner(db, league, actorUserId, userId, false);
}

/** The co-commissioners who own no team here, by name, for the Members screen on the website and in the app. */
export async function teamlessCoCommissionerRows(db: HostedDb, league: { settings: any }, franchises: { userId: string | null }[]): Promise<{ userId: string; name: string }[]> {
  const ids = teamlessCoCommissioners(league, franchises);
  if (!ids.length) return [];
  const names = await managerNames(db, league.settings, ids.map((u) => ({ id: u, userId: u })));
  return ids.map((u) => ({ userId: u, name: names.get(u) ?? "Member" }));
}

/**
 * Multiple teams per manager: the commissioner seats an existing member on an open team
 * as their second (or third) team. Only where the league turned membership.multiTeam on.
 */
export async function assignFranchiseToMember(db: HostedDb, league: { id: string; settings: any; commissionerUserId?: string | null }, franchiseId: string, userId: string, actorUserId?: string | null) {
  if (league.settings?.membership?.multiTeam !== true) throw err("bad_request", `Turn on ${SETTINGS_HELP.multiTeamManagers.label} first`);
  const all = await db.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const f = all.find((x) => x.id === franchiseId);
  if (!f) throw err("not_found", "team not found");
  if (f.userId) throw err("bad_request", "That team already has a manager. Open the seat first.");
  const theirs = all.filter((x) => x.userId === userId);
  if (!userId || !theirs.length) throw err("bad_request", "Pick a manager who already runs a team in this league");
  if (!(await takeSeat(db, { franchiseId, userId }))) throw err("conflict", "That team was just taken");
  // An open team listed on the marketplace comes off the list once it has a manager.
  const [fresh] = (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id))) as (LeagueRow & { settings: { orphans?: Record<string, unknown> } | null })[];
  if (fresh?.settings?.orphans?.[franchiseId]) {
    const { [franchiseId]: _gone, ...rest } = fresh.settings.orphans;
    await db.update(hostedLeagues).set({ settings: { ...fresh.settings, orphans: rest }, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
  }
  await auditSeat(db, league.id, seatActor(league, actorUserId), "team_assigned", { ...(await seatNames(db, league, { id: f.id, name: f.name, userId })), alsoRuns: theirs[0].name ?? null });
  await postSystemMessage(db, league.id, `${theirs[0].name}'s manager now also runs ${f.name}.`);
  return { ok: true, franchiseId, userId };
}

/** Remove: pick-based kinds delete the seat and its picks/entry; draft kinds fall back to unassign. */
export async function removeFranchise(db: HostedDb, league: { id: string; kind: string; commissionerUserId: string; settings?: any }, franchiseId: string, actorUserId?: string | null) {
  const [f] = await db.select().from(hostedFranchises).where(and(eq(hostedFranchises.id, franchiseId), eq(hostedFranchises.leagueId, league.id)));
  if (!f) throw err("not_found", "team not found");
  if (f.userId === league.commissionerUserId) throw err("bad_request", "The commissioner cannot be removed");
  if (league.kind === "long_ball" || league.kind === "dynasty") return unassignFranchise(db, league, franchiseId, actorUserId, "remove");
  // Playoff Draft keeps the seat once a draft exists: its id sits in the draft order and on the board, so deleting
  // the row left a ghost seat that autopicked; it becomes an open seat instead. With no draft yet the
  // seat is deleted as before, so a never-claimed seat does not join the draft order later.
  if (league.kind === "playoff_draft") {
    const [draft] = await db.select({ id: hostedDrafts.id }).from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id)).limit(1);
    if (draft) return unassignFranchise(db, league, franchiseId, actorUserId, "remove");
  }
  const who = await seatNames(db, league, f);
  await db.transaction(async (tx) => {
    await tx.delete(hostedDailyPicks).where(eq(hostedDailyPicks.franchiseId, franchiseId));
    await tx.delete(hostedBoxEntries).where(eq(hostedBoxEntries.franchiseId, franchiseId));
    await tx.delete(hostedFranchises).where(eq(hostedFranchises.id, franchiseId));
  });
  bumpLeague(league.id);
  await auditSeat(db, league.id, seatActor(league, actorUserId), "manager_removed", { ...who, teamRemoved: true });
  await postSystemMessage(db, league.id, `${f.name} was removed from the league.`);
  await notifySeatOpened(db, league.id, f.userId, { teamName: f.name, removed: true }); // COMM-8
  await afterSeatLeft(db, league.id, f.userId, { id: f.id, name: f.name }, seatActor(league, actorUserId));
  return { ok: true, removed: true };
}

/** Board helper for routes/worker: season board -> BoardPlayer[]. */
export function toBoard(all: any[]): BoardPlayer[] {
  return all
    .map((p) => ({ id: p.id, name: p.name, team: p.team, positions: p.positions ?? [], mlbamId: p.mlbamId != null ? Number(p.mlbamId) : null, rank: p.consensusRank ?? null, isProspect: !!p.isProspect }))
    .sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999));
}

export { teamGameOn };
