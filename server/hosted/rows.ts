/**
 * The row reads every hosted-league module repeats: one league, one draft, a league's teams and its rosters. One home
 * for each, so a caller names the row it wants and not the query.
 *
 * Each returns the query itself, so it runs in whichever handle it is given: pass the transaction inside one. The
 * `lock` reads hold the row until that transaction ends. None of them remembers anything; a request's shared league
 * rows are membership.ts.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { hostedDrafts, hostedFranchises, hostedLeagues, hostedRosters, players } from "@shared/schema";
import type { LeagueCalendar } from "@shared/hosted/calendar";
import { fieldAt } from "@shared/hosted/jsonRead";
import type { SavedRules } from "@shared/hosted/rules";
import type { HostedDb } from "./core/db";
import { err } from "./core/errors";

type LeagueRow = typeof hostedLeagues.$inferSelect;
type DraftRow = typeof hostedDrafts.$inferSelect;

// ── One league ───────────────────────────────────────────────────────────────

/** The league, or undefined when there is no such league. */
export async function leagueById(db: HostedDb, leagueId: string): Promise<LeagueRow | undefined> {
  const [league] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  return league;
}

/** The league, or the engine's `not_found`. */
export async function requireLeague(db: HostedDb, leagueId: string): Promise<LeagueRow> {
  const league = await leagueById(db, leagueId);
  if (!league) throw err("not_found", "league not found");
  return league;
}

/** The league with its row locked for this transaction. */
export async function lockLeague(tx: HostedDb, leagueId: string): Promise<LeagueRow | undefined> {
  const [league] = await tx.select().from(hostedLeagues).where(eq(hostedLeagues.id, leagueId)).for("update");
  return league;
}

/** The league with its row locked for this transaction, or the engine's `not_found`. */
export async function requireLockedLeague(tx: HostedDb, leagueId: string): Promise<LeagueRow> {
  const league = await lockLeague(tx, leagueId);
  if (!league) throw err("not_found", "league not found");
  return league;
}

/** Only the league's settings, for a read that needs no other column. */
export async function leagueSettingsOf(db: HostedDb, leagueId: string): Promise<Pick<LeagueRow, "settings"> | undefined> {
  const [league] = await db.select({ settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  return league;
}

/** Only the league's settings, with its row locked for this transaction: the read before a settings write. */
export async function lockLeagueSettings(tx: HostedDb, leagueId: string): Promise<Pick<LeagueRow, "settings"> | undefined> {
  const [league] = await tx.select({ settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId)).for("update");
  return league;
}

// ── What a league saved ──────────────────────────────────────────────────────

/** settings.rules as saved: resolveRules fills in the rest. */
export const savedRulesOf = (settings: unknown) => fieldAt(settings, "rules") as SavedRules | null | undefined;

/** settings.calendar as saved: resolveCalendar fills in the rest. */
export const savedCalendarOf = (settings: unknown) => fieldAt(settings, "calendar") as LeagueCalendar | null | undefined;

// ── One draft ────────────────────────────────────────────────────────────────

/** The draft, or undefined when there is no such draft. Takes no lock (draftEngine.ts lockDraftRow does). */
export async function draftById(db: HostedDb, draftId: string): Promise<DraftRow | undefined> {
  const [draft] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draftId));
  return draft;
}

// ── A league's teams ─────────────────────────────────────────────────────────

/** Every team's whole row, in no set order. */
export const teamRowsOf = (db: HostedDb, leagueId: string) =>
  db.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId));

/** Every team's whole row, in draft slot order. */
export const teamRowsInOrder = (db: HostedDb, leagueId: string) =>
  db.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)).orderBy(asc(hostedFranchises.draftPosition));

/** Every team's id and name, in no set order. */
export const teamNamesOf = (db: HostedDb, leagueId: string) =>
  db.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId));

/** Every team's name by its id. */
export async function teamNameMap(db: HostedDb, leagueId: string): Promise<Map<string, string>> {
  const rows = await teamNamesOf(db, leagueId);
  return new Map(rows.map((f) => [String(f.id), String(f.name)]));
}

/** Every team's id, name and manager's account, in no set order. */
export const teamManagersOf = (db: HostedDb, leagueId: string) =>
  db.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId));

/** Every team's id, in no set order. */
export const teamIdsOf = (db: HostedDb, leagueId: string) =>
  db.select({ id: hostedFranchises.id }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId));

// ── Rosters ──────────────────────────────────────────────────────────────────

/** Every roster row of the league, whole. */
export const rosterRowsOf = (db: HostedDb, leagueId: string) =>
  db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId));

/** Who holds whom in the league, and the slot he sits in. */
export const rosteredSlotsOf = (db: HostedDb, leagueId: string) =>
  db.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId));

/** Who holds whom in the league. */
export const rosteredOwnersOf = (db: HostedDb, leagueId: string) =>
  db.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId }).from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId));

/** One team's players and the slot each sits in. */
export const teamSlotsOf = (db: HostedDb, leagueId: string, franchiseId: string) =>
  db.select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, franchiseId)));

/** One team's player ids. */
export const teamPlayerIdsOf = (db: HostedDb, leagueId: string, franchiseId: string) =>
  db.select({ playerId: hostedRosters.playerId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, franchiseId)));

// ── Players ──────────────────────────────────────────────────────────────────

/** These players' ids and names. The caller checks `ids` is not empty, and that the players table is there. */
export const playerNameRows = (db: HostedDb, ids: string[]) =>
  db.select({ id: players.id, name: players.name }).from(players).where(inArray(players.id, ids));

// ── Raw SQL ──────────────────────────────────────────────────────────────────

/** The rows of a `db.execute(sql...)`: node-postgres answers `{ rows }`, and a test database may answer the list itself. */
export const rowsOf = (r: any): any[] => r?.rows ?? r ?? [];
