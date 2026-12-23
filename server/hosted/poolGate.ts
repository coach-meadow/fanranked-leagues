/**
 * The player-pool gate: every add, claim and
 * commissioner roster edit asks whether the player's club is inside the
 * league's pool before it writes. Drafts do not come here; their pool is
 * copied into the draft row and applyPick checks it.
 */
import { eq } from "drizzle-orm";
import { players } from "../../shared/models/players";
import { hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { resolvePool, teamInLeaguePool, outsidePoolMessage, type PoolSettings } from "@shared/hosted/playerPool";
import { poolMovesOf } from "@shared/hosted/commishOverrides";
import { DraftEngineError } from "./core/errors";
import { tableExists } from "./schemaProbe";

export { resolvePool };

export interface PoolCheck { ok: boolean; message: string | null; team: string | null; name: string | null }

/** Whether `playerId` is inside the league's pool, with the line to show when he is not. */
export async function checkPool(db: any, settings: any, playerId: string, poolIn?: PoolSettings): Promise<PoolCheck> {
  const pool = poolIn ?? resolvePool(settings);
  // A commissioner's Pool Status override answers first, in an All of MLB league too.
  const moves = poolMovesOf(settings);
  if (moves?.in.has(playerId)) return { ok: true, message: null, team: null, name: null };
  if (moves?.out.has(playerId)) {
    const [p] = await db.select({ name: players.name, team: players.team }).from(players).where(eq(players.id, playerId));
    return { ok: false, message: `${p?.name ?? "That player"} is out of this league's pool by commissioner decision.`, team: p?.team ?? null, name: p?.name ?? null };
  }
  if (pool.mode === "all") return { ok: true, message: null, team: null, name: null };
  if (!(await tableExists(db, "players"))) return { ok: true, message: null, team: null, name: null };
  const [p] = await db.select({ name: players.name, team: players.team }).from(players).where(eq(players.id, playerId));
  const team = p?.team ?? null;
  if (teamInLeaguePool(team, pool)) return { ok: true, message: null, team, name: p?.name ?? null };
  return { ok: false, message: outsidePoolMessage(p?.name, team, pool), team, name: p?.name ?? null };
}

/**
 * Throws DraftEngineError("outside_pool") when the player is outside the pool.
 */
export async function assertInPool(
  db: any,
  league: { id: string; settings: any },
  playerId: string,
  opts: { byCommissioner?: boolean; override?: boolean; actorUserId?: string } = {},
): Promise<void> {
  const c = await checkPool(db, league.settings, playerId);
  if (c.ok) return;
  if (opts.byCommissioner && opts.override) {
    await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: opts.actorUserId ?? "commissioner", action: "pool_override", payload: { playerId, team: c.team, name: c.name } });
    return;
  }
  throw new DraftEngineError("outside_pool", c.message ?? "That player is outside this league's pool.");
}
