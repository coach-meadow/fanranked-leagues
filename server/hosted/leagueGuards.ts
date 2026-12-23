/**
 * The commissioner's guards, read and written (the I/O half of shared/hosted/leagueGuards.ts): the can't-drop list,
 * team locks and Team Permissions. The website's routes (hosted.routes.ts GET/PUT .../cant-drop, POST .../franchises/:fid/lock) and the app's
 * commissioner tools (server/mobile/appCommishTools.ts) both call these, so each change is logged, posted to league
 * chat and sent to the managers it touches in one place.
 */
import { hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { cantDropList, normalizeCantDrop, teamLockOf, validateCantDrop, teamPermissionsOf, validateTeamMovesOff, normalizeTeamMovesOff, teamPermissionsChangeLine, type CantDropEntry, type TeamLock, type TeamMoveKind } from "@shared/hosted/leagueGuards";
import { etDate } from "@shared/hosted/etTime";
import { clockNow } from "../lib/clock";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { assertChatClean } from "./chatSafetyError";
import { patchLeagueSettings } from "./leagueSettings";
import { postSystemMessage } from "./fun/onboarding";
import { notifyCantDropAdded, notifyTeamLocked, notifyTeamPermissions, notifyTeamUnlocked } from "./notifyEvents";
import { playerRowsFor } from "./transactions";

export interface CantDropRow extends CantDropEntry { name: string | null; team: string | null; positions: string[] | null; active: boolean }

/** The list as every member reads it: names ride along, and `active` says whether the protection holds today (ET). */
export async function cantDropView(db: HostedDb, league: { settings: any }): Promise<{ players: CantDropRow[] }> {
  const list = cantDropList(league.settings);
  const names = await playerRowsFor(db, list.map((e) => e.playerId));
  const today = etDate(clockNow());
  return { players: list.map((e) => ({ ...e, name: names[e.playerId]?.name ?? null, team: names[e.playerId]?.team ?? null, positions: names[e.playerId]?.positions ?? null, active: !e.until || today <= e.until })) };
}

/** The commissioner replaces the whole list; the change is logged, announced in chat and sent to each manager whose player was added. */
export async function saveCantDrop(db: HostedDb, league: { id: string; settings: any }, actorUserId: string, incoming: unknown): Promise<{ players: CantDropEntry[] }> {
  const bad = validateCantDrop(incoming);
  if (bad) throw new DraftEngineError("invalid_settings", bad);
  const before = cantDropList(league.settings);
  const next = normalizeCantDrop(incoming as any[], before, new Date(clockNow()).toISOString());
  await patchLeagueSettings(db, league.id, (s) => ({ ...s, cantDrop: { players: next } }));
  const added = next.filter((e) => !before.some((b) => b.playerId === e.playerId)).map((e) => e.playerId);
  const removed = before.filter((b) => !next.some((e) => e.playerId === b.playerId)).map((b) => b.playerId);
  await (db as any).insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "cant_drop_updated", payload: { added, removed, count: next.length } });
  if (added.length || removed.length) {
    const names = await playerRowsFor(db, [...added, ...removed]);
    const nm = (ids: string[]) => ids.map((id) => names[id]?.name ?? "a player").join(", ");
    const parts = [added.length ? `added ${nm(added)}` : "", removed.length ? `removed ${nm(removed)}` : ""].filter(Boolean).join(" and ");
    await postSystemMessage(db, league.id, `The commissioner ${parts} ${added.length && !removed.length ? "to" : removed.length && !added.length ? "from" : "on"} the can't-drop list.`).catch(() => undefined);
  }
  // WAIV-16: each manager whose player was just added hears it.
  if (added.length) await notifyCantDropAdded(db, league.id, next.filter((e) => added.includes(e.playerId)).map((e) => ({ playerId: e.playerId, until: e.until ?? null })));
  return { players: next };
}

/**
 * Lock or unlock a team. The note goes to league chat and the team's manager, so the league chat's word filter refuses
 * it first (422 chat_refused). The change is logged, announced and sent to the manager (COMM-9).
 */
export async function setTeamLock(
  db: HostedDb, league: { id: string; name: string | null }, franchises: { id: string; name: string; userId: string | null }[], actorUserId: string,
  franchiseId: string, input: { locked: boolean; note?: unknown },
): Promise<{ franchiseId: string; lock: TeamLock | null }> {
  const f = franchises.find((x) => x.id === franchiseId);
  if (!f) throw new DraftEngineError("not_found", "team not found");
  const locked = input.locked;
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 200) || null : null;
  if (locked) assertChatClean(note ?? "");
  const settings = await patchLeagueSettings(db, league.id, (s) => {
    const locks = { ...(s.teamLocks ?? {}) };
    if (locked) locks[f.id] = { at: new Date(clockNow()).toISOString(), by: actorUserId, note };
    else delete locks[f.id];
    return { ...s, teamLocks: locks };
  });
  await (db as any).insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: locked ? "team_locked" : "team_unlocked", payload: { franchiseId: f.id, note } });
  await postSystemMessage(db, league.id, locked ? `The commissioner locked ${f.name}${note ? ` (${note})` : ""}. Its lineup and roster moves are paused.` : `The commissioner unlocked ${f.name}.`).catch(() => undefined);
  if (locked) await notifyTeamLocked(db, league.id, f, note);
  else await notifyTeamUnlocked(db, league.id, f, league.name, undefined, { byCommissioner: true });
  return { franchiseId: f.id, lock: teamLockOf(settings, f.id) };
}

/**
 * Team Permissions: set which kinds of move are off for one team (trades, adds and claims, drops),
 * the whole list at once; an empty list turns every kind back on. A change is logged and announced in league chat, as a
 * lock is. A save that changes nothing writes nothing.
 */
export async function setTeamPermissions(
  db: HostedDb, league: { id: string }, franchises: { id: string; name: string }[], actorUserId: string, franchiseId: string, input: { off: unknown },
): Promise<{ franchiseId: string; off: TeamMoveKind[]; repeat: boolean }> {
  const f = franchises.find((x) => x.id === franchiseId);
  if (!f) throw new DraftEngineError("not_found", "team not found");
  const bad = validateTeamMovesOff(input.off);
  if (bad) throw new DraftEngineError("invalid_settings", bad);
  const next = normalizeTeamMovesOff(input.off as unknown[]);
  let before: TeamMoveKind[] = [];
  await patchLeagueSettings(db, league.id, (s) => {
    before = teamPermissionsOf(s, f.id)?.off ?? [];
    if (before.join() === next.join()) return s;
    const perms = { ...(s.teamPermissions ?? {}) };
    if (next.length) perms[f.id] = { off: next, at: new Date(clockNow()).toISOString(), by: actorUserId };
    else delete perms[f.id];
    return { ...s, teamPermissions: perms };
  });
  const line = teamPermissionsChangeLine(f.name, before, next);
  if (!line) return { franchiseId: f.id, off: next, repeat: true };
  await (db as any).insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "team_permissions_changed", payload: { franchiseId: f.id, off: next, before } });
  await postSystemMessage(db, league.id, line).catch(() => undefined);
  // The team's managers hear it by email, inbox and push, the way a team lock reaches them.
  await notifyTeamPermissions(db, league.id, f.id, { before, off: next, actorUserId });
  return { franchiseId: f.id, off: next, repeat: false };
}
