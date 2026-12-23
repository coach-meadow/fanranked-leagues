/**
 * Players held by a draft still running (PD1, Nov 22 2026). Rosters fill only when a draft completes
 * (rosterEngine.populateRostersFromDraft), so until then a drafted player is on no roster. Every add path (a free agent
 * add, a waiver claim and its award, Discord's claim, a blind auction, the commissioner's Edit a Roster and a dated
 * move) reads these picks as held for the team that made them, and the free agent lists leave them out, so no other
 * team can take a player the board already gave away. Only picks in an active or paused draft of the league count,
 * and only a draft started since the league's last rollover, so a draft left paused in an earlier season holds nobody.
 * A player who is not picked in a running draft is untouched. Its own module, with no engine imports, so the roster
 * engine, the transaction modules and the read paths can all use it without an import cycle.
 *
 * The MiLB draft hold (PD2, below) sits here too: while a split league's paired MiLB draft has not finished, nobody
 * picks up a player its pool would offer.
 */
import { and, eq, inArray } from "drizzle-orm";
import { hostedDrafts, hostedDraftSelections } from "../../shared/models/hostedLeagues";
import { players } from "../../shared/models/players";
import { resolveDraftPool, type PoolFilter } from "./pool";
import { leagueSettingsOf } from "./rows";

export interface DraftHeldRow { playerId: string; franchiseId: string }

/** The league's drafts that are running (active or paused) and started since its last rollover. */
async function openDraftIds(db: any, leagueId: string): Promise<string[]> {
  const rows: { id: string; startedAt: Date | string | null; createdAt: Date | string | null }[] = await db
    .select({ id: hostedDrafts.id, startedAt: hostedDrafts.startedAt, createdAt: hostedDrafts.createdAt })
    .from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, leagueId), inArray(hostedDrafts.status, ["active", "paused"])));
  if (!rows.length) return [];
  const lg = await leagueSettingsOf(db, leagueId);
  const rolledAt = Date.parse(String((lg?.settings as any)?.history?.lastRollover?.at ?? ""));
  return rows
    .filter((d) => !Number.isFinite(rolledAt) || new Date(d.startedAt ?? d.createdAt ?? 0).getTime() > rolledAt)
    .map((d) => String(d.id));
}

/**
 * Every pick in the league's running drafts, or only the picks of one player. A spent keeper slot (forfeit:) holds nobody.
 * `madeOnly`: leave out the keepers seated in the draft's slots (madeBy "keeper"), whose roster rows predate the draft.
 */
export async function draftHeldRows(db: any, leagueId: string, playerId?: string, opts: { madeOnly?: boolean } = {}): Promise<DraftHeldRow[]> {
  const ids = await openDraftIds(db, leagueId);
  if (!ids.length) return [];
  const where = playerId
    ? and(inArray(hostedDraftSelections.draftId, ids), eq(hostedDraftSelections.playerId, playerId))
    : inArray(hostedDraftSelections.draftId, ids);
  const rows: { playerId: string; franchiseId: string; madeBy: string | null }[] = await db
    .select({ playerId: hostedDraftSelections.playerId, franchiseId: hostedDraftSelections.franchiseId, madeBy: hostedDraftSelections.madeBy })
    .from(hostedDraftSelections)
    .where(where);
  return rows
    .filter((r) => !String(r.playerId).startsWith("forfeit:") && !(opts.madeOnly && r.madeBy === "keeper"))
    .map((r) => ({ playerId: String(r.playerId), franchiseId: String(r.franchiseId) }));
}

/** The teams that picked this player in a running draft of the league. */
export async function draftHoldersOf(db: any, leagueId: string, playerId: string): Promise<string[]> {
  return Array.from(new Set((await draftHeldRows(db, leagueId, playerId)).map((r) => r.franchiseId)));
}

/** The refusal for an add of a player a running draft holds. `mine`: the team adding him is the one that picked him. */
export function draftHeldMessage(name: string | null | undefined, mine: boolean): string {
  const who = name || "That player";
  return mine
    ? `${who} was picked by this team in the draft under way and joins its roster when the draft ends.`
    : `${who} was picked in the draft under way and joins that team's roster when the draft ends.`;
}

// ── The MiLB draft hold ───────────────────────────────

/**
 * The paired MiLB draft that holds its pool, read by milbDraftHold. `status` and `scheduledAt` shape the refusal: a
 * draft with no start time sends managers to the commissioner.
 */
export interface MilbDraftHold { draftId: string; status: string; scheduledAt: Date | null; poolFilter: PoolFilter }

const OPEN_STATUSES = new Set(["scheduled", "active", "paused"]);
const timeOf = (v: Date | string | null | undefined) => (v == null ? NaN : new Date(v).getTime());

/**
 * PD2: in a split MLB and MiLB setup the season opens when the MLB draft ends, but a minors-eligible
 * player cannot be picked up until the paired MiLB draft is complete, so the MiLB pool is still there when it runs.
 * The hold is on when, since the league's last rollover (or ever, before the first one):
 *  - an MLB-only startup draft (pool_filter.mlbOnly) is complete, and
 *  - the league's first MiLB (reserve) draft made in that time still exists and is scheduled, active or paused.
 * That first MiLB draft is the one the wizard makes with the startup draft; a cancelled one is deleted, so a MiLB draft
 * made to replace it holds the same way, and once one is complete no later MiLB draft holds anything. A dynasty
 * league's yearly MiLB draft in a later season never holds: its MLB-only startup draft finished before the rollover.
 * A MiLB draft with no frozen pool list (`only`) holds nobody. Null when nothing is held, which is every league without
 * a split setup.
 */
export async function milbDraftHold(db: any, leagueId: string): Promise<MilbDraftHold | null> {
  const rows: { id: string; type: string; status: string; poolFilter: any; scheduledAt: Date | null; createdAt: Date | string | null; completedAt: Date | string | null }[] = await db
    .select({ id: hostedDrafts.id, type: hostedDrafts.type, status: hostedDrafts.status, poolFilter: hostedDrafts.poolFilter, scheduledAt: hostedDrafts.scheduledAt, createdAt: hostedDrafts.createdAt, completedAt: hostedDrafts.completedAt })
    .from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, leagueId), inArray(hostedDrafts.type, ["startup", "reserve"])));
  if (!rows.some((d) => d.type === "reserve" && OPEN_STATUSES.has(String(d.status)))) return null;
  const lg = await leagueSettingsOf(db, leagueId);
  const rolledAt = Date.parse(String((lg?.settings as any)?.history?.lastRollover?.at ?? ""));
  const since = (v: Date | string | null | undefined) => !Number.isFinite(rolledAt) || timeOf(v) > rolledAt;
  const mlbDone = rows.some((d) => d.type === "startup" && d.status === "complete" && d.poolFilter?.mlbOnly === true && since(d.completedAt));
  if (!mlbDone) return null;
  const paired = rows.filter((d) => d.type === "reserve" && since(d.createdAt))
    .sort((a, b) => timeOf(a.createdAt) - timeOf(b.createdAt) || String(a.id).localeCompare(String(b.id)))[0];
  if (!paired || !OPEN_STATUSES.has(String(paired.status)) || !Array.isArray(paired.poolFilter?.only)) return null;
  return { draftId: String(paired.id), status: String(paired.status), scheduledAt: paired.scheduledAt ? new Date(paired.scheduledAt) : null, poolFilter: paired.poolFilter as PoolFilter };
}

/**
 * The players among `playerIds` (every player in the pool when left out) the paired MiLB draft holds: exactly the
 * players its pool would offer now, read through resolveDraftPool as the draft room, its autopick and its clock read it
 * (the frozen minors list, the league's player pool and Pool Status moves, less players already on a roster). Empty
 * when nothing is held. The frozen list is checked first, so an add of a player outside it reads no board.
 */
export async function milbHeldIds(db: any, leagueId: string, playerIds?: string[], hold?: MilbDraftHold | null): Promise<Set<string>> {
  const h = hold === undefined ? await milbDraftHold(db, leagueId) : hold;
  if (!h) return new Set();
  const only = new Set((h.poolFilter.only ?? []).map(String));
  const asked = playerIds ? playerIds.filter((id) => only.has(String(id))) : null;
  if (asked && !asked.length) return new Set();
  const pool = await resolveDraftPool(h.poolFilter, { leagueId, db });
  return new Set((asked ?? pool.rankedIds).filter((id) => pool.has(id)));
}

/**
 * The refusal for picking up a player the paired MiLB draft holds. It says why and what ends the hold; a MiLB draft
 * with no start time sends managers to the commissioner, and the commissioner hears how to end it sooner.
 */
export function milbHeldMessage(name: string | null | undefined, hold: Pick<MilbDraftHold, "status" | "scheduledAt">, opts: { byCommissioner?: boolean } = {}): string {
  const base = `${name || "That player"} is in the MiLB draft pool and can be added once the MiLB draft is complete.`;
  if (opts.byCommissioner) return hold.status === "scheduled" ? `${base} To free the pool sooner, run the MiLB draft or cancel it.` : `${base} Finish the MiLB draft to free the pool.`;
  if (hold.status === "scheduled" && !hold.scheduledAt) return `${base} The MiLB draft has no start time yet, so ask the commissioner to schedule it.`;
  return base;
}

/** The refusal when the paired MiLB draft holds this player, or null. Names the player from the players table. */
export async function milbHoldProblem(db: any, leagueId: string, playerId: string, opts: { byCommissioner?: boolean; name?: string | null } = {}): Promise<string | null> {
  const hold = await milbDraftHold(db, leagueId);
  if (!hold || !(await milbHeldIds(db, leagueId, [playerId], hold)).has(playerId)) return null;
  let name = opts.name ?? null;
  if (name == null) {
    const [p] = await db.select({ name: players.name }).from(players).where(eq(players.id, playerId));
    name = p?.name ?? null;
  }
  return milbHeldMessage(name, hold, opts);
}

/** Where the Players board shows a player the MiLB draft holds: in its Owner column, so he reads as taken, not free. */
export const MILB_POOL_OWNER = "MiLB Draft Pool";
