/**
 * Lock Players in Minors Slots: the I/O around shared/hosted/reserveSpots.ts minorsLockHolds. Every manager
 * path that can take a player out of a minors spot asks here: the park route, the slot route, the weekly lineup save and
 * a planned day landing. Graduation moves (newsFeed.ts) and the commissioner acting for another team never come here.
 *
 * The lock lets go on its own wherever holding a player could trap a team:
 *   - he has graduated (minorsLockHolds), grace days included, so the reserve spot rule can always be met;
 *   - the team holds more players than the league has minors spots, after the commissioner cut the count;
 *   - the sweep's stored issues have the team's moves stopped for anything but a reserve spot. A team short of a
 *     catcher under Block Moves cannot add one, so the catcher it holds in a minors spot has to be free to come up;
 *   - Offseason Mode has roster rules paused;
 *   - the status read fails.
 * Dropping or trading a locked player is always open, so no roster stays illegal because of this rule.
 */
import { eq } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { players } from "../../shared/models/players";
import { resolveRules } from "../../shared/hosted/rules";
import { isMinorsSlot } from "../../shared/hosted/rosterSlots";
import { isReserveKind, minorsLockHolds, minorsLockMessage, reserveCapacity } from "../../shared/hosted/reserveSpots";
import { enforcementFor, issueKindOf, MOVE_STOPPING_MODES } from "../../shared/hosted/legalityEnforcement";
import type { HostedDb } from "./core/db";
import { rosterStatusFor } from "./rosterStatus";
import { rosterRulesPaused } from "./seasonMode";
import { teamSlotsOf } from "./rows";

type Row = { playerId: string; slot: string | null };

/** Does the sweep's stored result have this team's moves stopped for something other than a reserve spot? */
function movesStopped(settings: any, franchiseId: string): boolean {
  const issues: { franchiseId: string; code: string }[] = settings?.legality?.issues ?? [];
  return issues.some((i) => i.franchiseId === franchiseId && !isReserveKind(issueKindOf(i.code)) && MOVE_STOPPING_MODES.has(enforcementFor(settings, i.code)));
}

/** The players on this roster the lock holds in their minors spots right now. `rows` is the team's whole roster. */
export async function minorsLockedIds(db: HostedDb, league: { id: string; settings: any }, franchiseId: string, rows: Row[], nowMs = clockNow()): Promise<Set<string>> {
  const rules = resolveRules(league.settings?.rules);
  const parked = rows.filter((r) => isMinorsSlot(r.slot));
  if (!rules.roster.minors.locked || !parked.length) return new Set();
  if (parked.length > reserveCapacity(league.settings, "MiLB") || movesStopped(league.settings, franchiseId)) return new Set();
  if (await rosterRulesPaused(db, league as any, nowMs)) return new Set();
  let status: Awaited<ReturnType<typeof rosterStatusFor>>;
  try { status = await rosterStatusFor(db, league, parked, { write: false }); } catch (e) { console.warn("[minorsLock] status unavailable:", e); return new Set(); }
  return new Set(parked.filter((r) => minorsLockHolds(rules, status.get(r.playerId))).map((r) => r.playerId));
}

/** The refusal for moving any of these players out of a minors spot, or null. */
export async function minorsLockProblem(db: HostedDb, league: { id: string; settings: any }, franchiseId: string, playerIds: string[], nowMs = clockNow()): Promise<string | null> {
  if (!playerIds.length || !resolveRules(league.settings?.rules).roster.minors.locked) return null;
  const rows: Row[] = await teamSlotsOf(db, league.id, franchiseId);
  const held = await minorsLockedIds(db, league, franchiseId, rows, nowMs);
  const stuck = playerIds.find((id) => held.has(id));
  if (!stuck) return null;
  const [p] = await (db as any).select({ name: players.name }).from(players).where(eq(players.id, stuck));
  return minorsLockMessage(p?.name);
}
