/**
 * Table-stakes commissioner guards: the can't-drop list and team locks. Both live in league
 * settings JSON (settings.cantDrop, settings.teamLocks), so no migration.
 * Pure module shared by server and client.
 */
import { cutOf, GUILLOTINE_LOCK_BY } from "./guillotine";
import { LEGALITY_LOCK_BY } from "./legalityEnforcement";
import { andList } from "../words";
import { fieldAt } from "./jsonRead";

export interface CantDropEntry {
  playerId: string;
  /** Last day the protection holds (YYYY-MM-DD, inclusive). Null = until removed. */
  until: string | null;
  note: string | null;
  addedAt: string;
}

export interface TeamLock {
  at: string;
  by: string | null;
  note: string | null;
  /** A guillotine cut: the period the team was cut in. */
  period?: number;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
export const CANT_DROP_MAX = 200;
export const NOTE_MAX = 200;

const cleanNote = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim().slice(0, NOTE_MAX);
  return t || null;
};

/** The saved list, cleaned: unknown fields dropped, one row per player. */
export function cantDropList(settings: unknown): CantDropEntry[] {
  const raw = fieldAt(settings, "cantDrop", "players");
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CantDropEntry[] = [];
  for (const r of raw as unknown[]) {
    const id = fieldAt(r, "playerId");
    const playerId = id != null ? String(id) : "";
    if (!playerId || seen.has(playerId)) continue;
    seen.add(playerId);
    const until = fieldAt(r, "until");
    const addedAt = fieldAt(r, "addedAt");
    out.push({
      playerId,
      until: typeof until === "string" && ISO_DAY.test(until) ? until : null,
      note: cleanNote(fieldAt(r, "note")),
      addedAt: typeof addedAt === "string" ? addedAt : new Date(0).toISOString(),
    });
  }
  return out;
}

/** Validate an incoming list. Returns a message or null. */
export function validateCantDrop(players: unknown): string | null {
  if (!Array.isArray(players)) return "players must be a list";
  if (players.length > CANT_DROP_MAX) return `the can't-drop list holds at most ${CANT_DROP_MAX} players`;
  for (const entry of players as unknown[]) {
    if (!entry || typeof entry !== "object") return "each entry needs a player";
    const p = entry as Record<string, unknown>;
    if (p.playerId == null || String(p.playerId).trim() === "") return "each entry needs a player";
    if (p.until != null && p.until !== "" && (typeof p.until !== "string" || !ISO_DAY.test(p.until))) return "Protected Through must be a date (YYYY-MM-DD)";
    if (p.note != null && typeof p.note !== "string") return "note must be text";
  }
  return null;
}

/** Normalize a validated list for saving, keeping addedAt for players already on it. */
export function normalizeCantDrop(players: readonly unknown[], previous: CantDropEntry[], nowIso: string): CantDropEntry[] {
  const prev = new Map(previous.map((e) => [e.playerId, e]));
  const seen = new Set<string>();
  const out: CantDropEntry[] = [];
  for (const entry of players) {
    // validateCantDrop has passed every entry as an object with a player.
    const p = entry as Record<string, unknown>;
    const playerId = String(p.playerId).trim();
    if (seen.has(playerId)) continue;
    seen.add(playerId);
    out.push({
      playerId,
      until: typeof p.until === "string" && ISO_DAY.test(p.until) ? p.until : null,
      note: cleanNote(p.note),
      addedAt: prev.get(playerId)?.addedAt ?? nowIso,
    });
  }
  return out;
}

/** The entry protecting this player today, or null. `today` is an ET day (YYYY-MM-DD). */
export function cantDropEntry(settings: unknown, playerId: string, today: string): CantDropEntry | null {
  const e = cantDropList(settings).find((x) => x.playerId === String(playerId));
  if (!e) return null;
  if (e.until && today > e.until) return null;
  return e;
}

/** Player ids protected today. */
export function protectedPlayerIds(settings: unknown, today: string): Set<string> {
  return new Set(cantDropList(settings).filter((e) => !e.until || today <= e.until).map((e) => e.playerId));
}

export function cantDropMessage(playerName: string | null | undefined, e: CantDropEntry): string {
  const who = playerName || "That player";
  const through = e.until ? ` through ${fmtDay(e.until)}` : "";
  const why = e.note ? ` (${e.note})` : "";
  return `${who} is on the league's can't-drop list${through}${why}. Only the commissioner can drop him.`;
}

/** The lock on a team, or null. A team cut from a guillotine league stays locked for the rest of the season. */
export function teamLockOf(settings: unknown, franchiseId: string | null | undefined): TeamLock | null {
  if (!franchiseId) return null;
  const cut = cutOf(settings, franchiseId);
  if (cut) return { at: cut.cutAt, by: GUILLOTINE_LOCK_BY, note: `Eliminated in Period ${cut.period}`, period: cut.period };
  const saved = fieldAt(settings, "teamLocks", franchiseId);
  if (!saved || typeof saved !== "object") return null;
  const l = saved as Record<string, unknown>;
  return { at: typeof l.at === "string" ? l.at : new Date(0).toISOString(), by: typeof l.by === "string" ? l.by : null, note: cleanNote(l.note) };
}

/**
 * Whether a commissioner's own write goes through a lock on the team they act for. Only a
 * lock a commissioner set passes, and only for the person who set it or the league's owner, who can lift any lock.
 * A guillotine cut and the legality sweep's lock hold for everyone, and a co-commissioner whose team the owner (or
 * another co-commissioner) locked is held like any manager.
 */
export function commissionerPassesLock(lock: TeamLock, league: { commissionerUserId?: string | null }, userId: string | null | undefined): boolean {
  if (!userId || lock.by === GUILLOTINE_LOCK_BY || lock.by === LEGALITY_LOCK_BY) return false;
  return lock.by === userId || league.commissionerUserId === userId;
}

const LOCK_GATED = /^\/api\/hosted\/leagues\/([^/]+)\/(lineup|roster\/(park|drop)|waivers(\/order)?|trades(\/group)?|trade-block|keepers|fun\/roster\/(move|slot|copy-forward|start-active|optimize))\/?$/i;

/**
 * The manager writes a team lock blocks, by request path: the league id and the lowercased path the sweep-lock check
 * reads, or null for any other path. Express matches routes case-insensitively, so the gate does too: /Lineup reaches
 * the lineup route and must hit the lock. The league id is read as the router reads
 * req.params.id, percent-decoded, so an encoded character in it names the same league the route writes to. leagueId is null when it does not decode: the router refuses that path, and so must the gate.
 */
export function lockGatedWrite(path: string): { leagueId: string | null; path: string } | null {
  const raw = String(path ?? "");
  const hit = LOCK_GATED.exec(raw);
  if (!hit) return null;
  let leagueId: string | null;
  try { leagueId = decodeURIComponent(hit[1]); } catch { leagueId = null; }
  return { leagueId, path: raw.toLowerCase() };
}

export function teamLockMessage(teamName: string | null | undefined, lock: TeamLock, self = false): string {
  const who = self ? "Your team" : teamName || "That team";
  if (lock.by === GUILLOTINE_LOCK_BY) return `${who} was cut from the guillotine${lock.note ? ` (${lock.note.toLowerCase()})` : ""}. Its season is over, so lineups, adds, claims and trades are closed.`;
  // The legality sweep's lock (WAIV-15): the roster is the reason, and drops and bench moves still work.
  if (lock.by === LEGALITY_LOCK_BY) return `${who} is locked until its roster is legal. Adds, claims and trades are paused; drops and bench moves still work.`;
  const why = lock.note ? ` (${lock.note})` : "";
  return `${who} is locked by the commissioner${why}. Lineups, adds, drops, claims and trades are paused until it is unlocked.`;
}

/**
 * Team Permissions: the commissioner turns one kind of move off for one
 * team, short of a full lock. Saved in settings.teamPermissions[franchiseId] = { off, at, by }, beside teamLocks, so no
 * migration. A team with nothing turned off has no entry. The commissioner's own moves for the team are never held
 * (Edit a Roster, a trade for other teams), as with a lock.
 */
export const TEAM_MOVE_KINDS = ["trades", "adds", "drops"] as const;
export type TeamMoveKind = (typeof TEAM_MOVE_KINDS)[number];
/** Each kind as a switch names it. */
export const TEAM_MOVE_LABEL: Record<TeamMoveKind, string> = { trades: "Trades", adds: "Adds and Claims", drops: "Drops" };
/** Each kind in a sentence ("turned off trades for ..."). */
const TEAM_MOVE_WORDS: Record<TeamMoveKind, string> = { trades: "trades", adds: "adds and claims", drops: "drops" };
const isMoveKind = (v: unknown): v is TeamMoveKind => typeof v === "string" && (TEAM_MOVE_KINDS as readonly string[]).includes(v);

export interface TeamPermissions { off: TeamMoveKind[]; at: string; by: string | null }

/** What the commissioner turned off for a team, or null when every kind is on. */
export function teamPermissionsOf(settings: unknown, franchiseId: string | null | undefined): TeamPermissions | null {
  if (!franchiseId) return null;
  const saved = fieldAt(settings, "teamPermissions", franchiseId);
  if (!saved || typeof saved !== "object") return null;
  const p = saved as Record<string, unknown>;
  const kinds = p.off;
  if (!Array.isArray(kinds)) return null;
  const off = TEAM_MOVE_KINDS.filter((k) => kinds.includes(k));
  if (!off.length) return null;
  return { off, at: typeof p.at === "string" ? p.at : new Date(0).toISOString(), by: typeof p.by === "string" ? p.by : null };
}

/** Every team with something turned off, for the commissioner's tool and the app: franchise id to the kinds off. */
export function teamPermissionsMap(settings: unknown): Record<string, TeamMoveKind[]> {
  const m = fieldAt(settings, "teamPermissions");
  if (!m || typeof m !== "object") return {};
  return Object.fromEntries(Object.keys(m).flatMap((fid) => { const p = teamPermissionsOf(settings, fid); return p ? [[fid, p.off]] : []; }));
}

/** An incoming list of kinds to turn off: a message when it is not one, else null. */
export function validateTeamMovesOff(off: unknown): string | null {
  if (!Array.isArray(off)) return "off must be a list";
  return off.every(isMoveKind) ? null : `each entry must be one of ${TEAM_MOVE_KINDS.join(", ")}`;
}

/** The kinds in order, once each. */
export const normalizeTeamMovesOff = (off: readonly unknown[]): TeamMoveKind[] => TEAM_MOVE_KINDS.filter((k) => off.includes(k));

/** A team's lock and what is turned off for it, as Team Locks and Permissions reads them before a switch. */
export interface TeamGuardState { locked: boolean; note: string | null; off: readonly TeamMoveKind[] }
/** One Team Locks and Permissions save, as its route takes it: POST .../lock or POST .../permissions. */
export type TeamGuardWrite = { kind: "lock"; locked: boolean; note: string | null } | { kind: "permissions"; off: TeamMoveKind[] };

/**
 * Undo for a switch just flipped: the save that puts the team back exactly as it was, through the same
 * route, so it is checked, logged and posted like any change. A lock or its reason goes back to the lock as it stood (a
 * lock that was off goes off again); permissions go back to the kinds that were off.
 */
export function teamGuardUndo(before: TeamGuardState, done: TeamGuardWrite): TeamGuardWrite {
  if (done.kind === "lock") return { kind: "lock", locked: before.locked, note: before.locked ? before.note : null };
  return { kind: "permissions", off: normalizeTeamMovesOff(before.off) };
}

/** The refusal a held manager reads: the commissioner turned that kind off for the team. `self` = the reader runs it. */
export function teamMoveOffMessage(kind: TeamMoveKind, teamName?: string | null, self = true): string {
  const whose = self || !teamName ? "your team" : teamName;
  return `The commissioner turned off ${TEAM_MOVE_WORDS[kind]} for ${whose}. Ask the commissioner to turn them back on.`;
}

/** The league chat line for a change: what went off and what came back on, or null when nothing changed. */
export function teamPermissionsChangeLine(teamName: string, before: readonly TeamMoveKind[], after: readonly TeamMoveKind[], who = "The commissioner"): string | null {
  const off = after.filter((k) => !before.includes(k)).map((k) => TEAM_MOVE_WORDS[k]);
  const on = before.filter((k) => !after.includes(k)).map((k) => TEAM_MOVE_WORDS[k]);
  if (!off.length && !on.length) return null;
  const parts = [off.length ? `turned off ${andList(off)}` : "", on.length ? `turned ${andList(on)} back on` : ""].filter(Boolean);
  return `${who} ${parts.join(" and ")} for ${teamName}.`;
}

/**
 * The team's managers hear a Team Permissions change, by email the way a team lock is sent, and in
 * the inbox and push: who changed what, then each switch as it stands now. One copy for every channel. Plain text.
 */
export function teamPermissionsNotice(p: { teamName?: unknown; leagueName?: unknown; off?: unknown; before?: unknown; byName?: unknown }): { subject: string; lead: string; title: string; body: string } {
  const team = typeof p.teamName === "string" && p.teamName ? p.teamName : "your team";
  const league = typeof p.leagueName === "string" && p.leagueName ? p.leagueName : "your league";
  const after = Array.isArray(p.off) ? normalizeTeamMovesOff(p.off) : [];
  const before = Array.isArray(p.before) ? normalizeTeamMovesOff(p.before) : [];
  const who = typeof p.byName === "string" && p.byName ? p.byName : "The commissioner";
  const line = teamPermissionsChangeLine(team, before, after, who) ?? `${who} changed the moves ${team} can make.`;
  const now = TEAM_MOVE_KINDS.map((k) => `${TEAM_MOVE_LABEL[k]}: ${after.includes(k) ? "Off" : "On"}`).join(". ");
  const held = after.length ? " A move that is off is refused until the commissioner turns it back on, and a pending claim that needs one fails when waivers run." : " Every move is open again.";
  return {
    subject: `Team permissions changed for ${team}: ${league}`,
    lead: `${line} ${now}.${held}`,
    title: "Team permissions changed",
    body: `${line} ${now}.`,
  };
}

/** The commissioner log's words for what is off after a change ("Trades and Drops off", "All moves on"). */
export function teamPermissionsAuditWords(off: unknown): string {
  const kinds = Array.isArray(off) ? normalizeTeamMovesOff(off) : [];
  return kinds.length ? `${andList(kinds.map((k) => TEAM_MOVE_LABEL[k]))} off` : "All moves on";
}

/** The kind off for this team among `kinds`, the first one held, or null. */
export function teamMoveOff(settings: unknown, franchiseId: string | null | undefined, kinds: readonly TeamMoveKind[]): TeamMoveKind | null {
  const p = teamPermissionsOf(settings, franchiseId);
  return p ? kinds.find((k) => p.off.includes(k)) ?? null : null;
}

/**
 * The kinds of move a manager write makes, by the website path it is or stands in for (the paths lockGatedWrite gates):
 * a trade offer, a claim (with its drop), a drop, or an add and drop through the roster move. Lineup moves, the trade
 * block and keepers are none of these.
 */
export function teamMovesOfWrite(path: string, body: unknown): TeamMoveKind[] {
  const p = String(path ?? "").toLowerCase().replace(/\/+$/, "");
  if (/\/trades(\/group)?$/.test(p)) return ["trades"];
  if (/\/waivers$/.test(p)) return fieldAt(body, "dropPlayerId") ? ["adds", "drops"] : ["adds"];
  if (/\/roster\/drop$/.test(p)) return ["drops"];
  if (/\/fun\/roster\/move$/.test(p)) return [...(fieldAt(body, "add") ? ["adds" as const] : []), ...(fieldAt(body, "drop") ? ["drops" as const] : [])];
  return [];
}

/**
 * A locked team's own contract move (Tag, Let Go, Set Years, arbitration dollars, a Free-Agent Auction nomination or bid)
 * or trade vote: the lock's words when a commissioner lock or a guillotine cut refuses
 * it, else null. The legality sweep's lock (a roster to fix) does not stop these. The engines call it, so the website, the
 * app and Discord all refuse alike; the commissioner acting for the team is not refused.
 */
export function ownMoveLockRefusal(settings: unknown, franchiseId: string | null | undefined): string | null {
  const lock = teamLockOf(settings, franchiseId);
  return lock && lock.by !== LEGALITY_LOCK_BY ? teamLockMessage(null, lock, true) : null;
}

/**
 * The My Team banner for a locked team, by what locked it (WAIV-2, Nov 1 2026): a guillotine cut ends the team's
 * season, the legality sweep holds it until the roster is legal, and a commissioner lock carries the note.
 * `self` = the viewer runs this team.
 */
export function teamLockBanner(lock: TeamLock, self = false): { title: string; body: string } {
  const who = self ? "Your team" : "This team";
  if (lock.by === GUILLOTINE_LOCK_BY) return { title: "Cut From the Guillotine.", body: `${who} was cut${lock.period ? ` in Period ${lock.period}` : ""}. Its season is over.` };
  if (lock.by === LEGALITY_LOCK_BY) return { title: "Illegal Roster.", body: `${who} is locked until its roster is legal. Adds, claims and trades are paused; drops and bench moves still work.` };
  return { title: "Team Locked by the Commissioner.", body: `${lock.note ? `${lock.note}. ` : ""}Lineup changes, adds, drops, claims and trades are paused until it is unlocked.` };
}

function fmtDay(d: string): string {
  const [y, m, day] = d.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[(m || 1) - 1]} ${day}, ${y}`;
}

/** The trade-deadline refusal in a sentence a manager can act on (Yahoo pattern: say why, and when it reopens). */
export function tradeClosedMessage(w: { phase: string; deadline: string }, reopens?: string | null): string {
  const again = reopens ? ` Trades reopen ${fmtDay(reopens)}.` : "";
  if (w.phase === "trade_frozen" || w.phase === "playoffs") return `The trade deadline (${fmtDay(w.deadline)}) has passed.${again}`;
  return `Trades are closed for the season.${again}`;
}
