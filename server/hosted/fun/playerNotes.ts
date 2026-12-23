/**
 * Player notes (Fantrax parity, Sep 26 2026). Two kinds, both in settings (no migration), the way
 * watchlists keep settings.watchlists[userId]:
 *   settings.playerNotes[userId][playerId] = { text, at }         private, only its writer reads it
 *   settings.leagueNotes[playerId] = [{ id, userId, author, text, at }]   every member reads them
 *   settings.notes.leagueNotesBy = "commissioner" | "members"     who may write league notes
 * redactSettings strips both maps from every settings payload members receive; these routes are
 * the only way in or out.
 */
import { createHash, randomBytes } from "crypto";
import { eq } from "drizzle-orm";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import { PLAYER_NOTE_MAX } from "../../../shared/hosted/playerNotes";
import { PLAYER_ID_MAX } from "../../../shared/normalizeName";
import { clockNow } from "../../lib/clock";
import { type HostedDb } from "../core/db";
import { DraftEngineError } from "../core/errors";
import { patchLeagueSettings } from "../leagueSettings";

const err = (code: string, message: string) => new DraftEngineError(code, message);

export const NOTE_MAX = PLAYER_NOTE_MAX;
export const LEAGUE_NOTES_PER_PLAYER = 30;
export const PRIVATE_NOTES_MAX = 500;

export interface PrivateNote { text: string; at: string }
export interface LeagueNote { id: string; userId: string; author: string; text: string; at: string }
export type LeagueNotesBy = "commissioner" | "members";

export function leagueNotesBy(settings: any): LeagueNotesBy {
  return settings?.notes?.leagueNotesBy === "members" ? "members" : "commissioner";
}

export function canWriteLeagueNotes(settings: any, isCommissioner: boolean): boolean {
  return isCommissioner || leagueNotesBy(settings) === "members";
}

function myNotes(settings: any, userId: string): Record<string, PrivateNote> {
  const m = settings?.playerNotes?.[userId];
  return m && typeof m === "object" && !Array.isArray(m) ? m : {};
}

function notesFor(settings: any, playerId: string): LeagueNote[] {
  const l = settings?.leagueNotes?.[playerId];
  return Array.isArray(l) ? l : [];
}

export interface NotesView {
  mine: PrivateNote | null;
  league: { id: string; author: string; text: string; at: string; canEdit: boolean; canDelete: boolean }[];
  canWrite: boolean;
  by: LeagueNotesBy;
}

/** One player's notes as this member sees them: his own private note and the league's notes, newest first. */
export function notesView(settings: any, userId: string, isCommissioner: boolean, playerId: string): NotesView {
  return {
    mine: myNotes(settings, userId)[playerId] ?? null,
    league: [...notesFor(settings, playerId)].sort((a, b) => b.at.localeCompare(a.at)).map((n) => ({ id: n.id, author: n.author, text: n.text, at: n.at, canEdit: n.userId === userId, canDelete: isCommissioner || n.userId === userId })),
    canWrite: canWriteLeagueNotes(settings, isCommissioner),
    by: leagueNotesBy(settings),
  };
}

/**
 * A reader who may read but never write (an admin outside the league, reading the card as a spectator): every write
 * flag off, the league-wide one and each note's. A note he wrote earlier through view-as is saved under his own user id,
 * so notesView alone would still offer him Edit and Delete on it.
 */
export function readOnlyNotes<V extends { canWrite: boolean; league?: { canEdit: boolean; canDelete: boolean }[] }>(view: V): V & { readOnly: true } {
  const league = view.league?.map((n) => ({ ...n, canEdit: false, canDelete: false }));
  return { ...view, ...(league ? { league } : {}), canWrite: false, readOnly: true };
}

/** Every player this member has a private note on, and how many league notes each player has. */
export function notesIndex(settings: any, userId: string): { mine: Record<string, PrivateNote>; leagueCounts: Record<string, number> } {
  const leagueCounts: Record<string, number> = {};
  for (const [pid, l] of Object.entries(settings?.leagueNotes ?? {})) if (Array.isArray(l) && l.length) leagueCounts[pid] = l.length;
  return { mine: myNotes(settings, userId), leagueCounts };
}

const clean = (v: unknown) => String(v ?? "").replace(/\r\n/g, "\n").trim();
/** The player a note is on: a note is keyed by his id in the league's settings, so an id longer than any player's is refused. */
function notePlayerId(playerId: string): string {
  const pid = clean(playerId);
  if (!pid || pid.length > PLAYER_ID_MAX) throw err("bad_request", "playerId required");
  return pid;
}

/** Set or clear (empty text) my private note on a player. */
export async function setPrivateNote(db: HostedDb, leagueId: string, userId: string, playerId: string, text: unknown, nowMs = clockNow()): Promise<PrivateNote | null> {
  const pid = notePlayerId(playerId);
  const body = clean(text);
  if (body.length > NOTE_MAX) throw err("invalid", `A note runs up to ${NOTE_MAX} characters`);
  const note: PrivateNote | null = body ? { text: body, at: new Date(nowMs).toISOString() } : null;
  await patchLeagueSettings(db, leagueId, (s) => {
    const mine = { ...myNotes(s, userId) };
    if (note) {
      if (!mine[pid] && Object.keys(mine).length >= PRIVATE_NOTES_MAX) throw err("invalid", `Up to ${PRIVATE_NOTES_MAX} private notes per league`);
      mine[pid] = note;
    } else delete mine[pid];
    return { ...s, playerNotes: { ...(s?.playerNotes ?? {}), [userId]: mine } };
  }, nowMs);
  return note;
}

/**
 * The id a league note added from a phone is saved under: made from the league, the writer, the player and the phone's
 * clientId (one per note it composes, sent again on every retry), in the 12 hex characters a random note id has. The
 * writer is part of it, so nobody else's clientId can land on your note, and the league and player too, so one
 * clientId never meets itself on another note. A retry finds the note it already added there, across restarts and
 * servers, because the note itself is the record.
 */
export function leagueNoteIdFor(leagueId: string, userId: string, playerId: string, clientId: string): string {
  return createHash("sha1").update(`fanranked-app-note\n${leagueId}\n${userId}\n${playerId}\n${clientId.toLowerCase()}`).digest("hex").slice(0, 12);
}

/** A league note write's outcome: the note added or edited (null on a delete), and whether this repeated one already done. */
export interface LeagueNoteWritten { note: LeagueNote | null; repeat: boolean }

/** Add a league note, edit one of mine (noteId + text), or delete one (noteId, empty text; mine, or any as commissioner). */
export async function writeLeagueNote(
  db: HostedDb, league: { id: string; settings: any }, actor: { userId: string; name: string; isCommissioner: boolean },
  playerId: string, input: { text?: unknown; noteId?: unknown }, nowMs = clockNow(),
): Promise<LeagueNote | null> {
  return (await leagueNoteWrite(db, league, actor, playerId, input, nowMs)).note;
}

/**
 * writeLeagueNote, and an add may carry a `clientId`: the note is saved under leagueNoteIdFor, and a retry with the same
 * clientId changes nothing and answers the note the first one added, with `repeat` true. An add with none takes a
 * random id, as the website's does. A note deleted between a send and its retry is added again.
 */
export async function leagueNoteWrite(
  db: HostedDb, league: { id: string; settings: any }, actor: { userId: string; name: string; isCommissioner: boolean },
  playerId: string, input: { text?: unknown; noteId?: unknown; clientId?: unknown }, nowMs = clockNow(),
): Promise<LeagueNoteWritten> {
  const pid = notePlayerId(playerId);
  const body = clean(input.text);
  const noteId = input.noteId != null ? clean(input.noteId) : "";
  if (body.length > NOTE_MAX) throw err("invalid", `A note runs up to ${NOTE_MAX} characters`);
  if (!noteId && !body) throw err("bad_request", "Write something first");
  const clientId = !noteId && input.clientId != null ? clean(input.clientId) : "";
  const addId = clientId ? leagueNoteIdFor(league.id, actor.userId, pid, clientId) : "";
  const added = (settings: any): LeagueNote | null => (addId ? notesFor(settings, pid).find((n) => n.id === addId && n.userId === actor.userId) ?? null : null);
  // A retry the league row already shows answers without a write.
  const seen = added(league.settings);
  if (seen) return { note: seen, repeat: true };
  let out: LeagueNote | null = null;
  let repeat = false;
  await patchLeagueSettings(db, league.id, (s) => {
    // Another request got the same send in first: the row is locked here, so this read is the last word.
    const first = added(s);
    if (first) { out = first; repeat = true; return s; }
    const list = [...notesFor(s, pid)];
    if (noteId) {
      const i = list.findIndex((n) => n.id === noteId);
      if (i < 0) throw err("not_found", "That note is gone");
      const own = list[i].userId === actor.userId;
      if (!body) {
        if (!own && !actor.isCommissioner) throw err("bad_franchise", "Only its writer or the commissioner can delete a note");
        list.splice(i, 1);
      } else {
        if (!own) throw err("bad_franchise", "Only its writer can edit a note");
        if (!canWriteLeagueNotes(s, actor.isCommissioner)) throw err("bad_franchise", "League notes are written by the commissioner in this league");
        out = { ...list[i], text: body, at: new Date(nowMs).toISOString() };
        list[i] = out;
      }
    } else {
      if (!canWriteLeagueNotes(s, actor.isCommissioner)) throw err("bad_franchise", "League notes are written by the commissioner in this league");
      if (list.length >= LEAGUE_NOTES_PER_PLAYER) throw err("invalid", `Up to ${LEAGUE_NOTES_PER_PLAYER} league notes per player; delete an old one first`);
      out = { id: addId || randomBytes(6).toString("hex"), userId: actor.userId, author: actor.name, text: body, at: new Date(nowMs).toISOString() };
      list.push(out);
    }
    const all = { ...(s?.leagueNotes ?? {}) };
    if (list.length) all[pid] = list; else delete all[pid];
    return { ...s, leagueNotes: all };
  }, nowMs);
  return { note: out, repeat };
}

/** Commissioner: who may write league notes. */
export async function setLeagueNotesBy(db: HostedDb, leagueId: string, by: unknown, nowMs = clockNow()): Promise<LeagueNotesBy> {
  if (by !== "commissioner" && by !== "members") throw err("invalid", "leagueNotesBy must be commissioner or members");
  await patchLeagueSettings(db, leagueId, (s) => ({ ...s, notes: { ...(s?.notes ?? {}), leagueNotesBy: by } }), nowMs);
  return by;
}

/** Who is writing: the member's own team (its name signs a league note) and whether they run the league. */
export interface NoteSeat { userId: string; mine: { name: string } | null; isCommissioner: boolean }

/** A public league reads as "member" for anyone signed in; only its managers and commissioners write notes. */
export function mayWriteNotes(seat: Pick<NoteSeat, "mine" | "isCommissioner">): boolean {
  return !!seat.mine || seat.isCommissioner;
}

/**
 * One note write, as PUT .../fun/player-notes takes it: scope "league" adds a league note, or edits or deletes one by
 * noteId; any other scope sets or clears (empty text) the writer's private note. Answers the player's notes as the
 * writer now sees them, read fresh from the league row.
 */
export async function savePlayerNote(
  db: HostedDb, league: { id: string; settings: any }, seat: NoteSeat,
  input: { scope?: unknown; playerId?: unknown; text?: unknown; noteId?: unknown }, nowMs = clockNow(),
): Promise<NotesView> {
  return (await writePlayerNote(db, league, seat, input, nowMs)).view;
}

/**
 * savePlayerNote, and a league note's add may carry a `clientId` (leagueNoteWrite): `repeat` is true when that add was
 * already done, so nothing new was saved. A private note's set or clear and a league note's edit land the same way
 * twice, so they never repeat.
 */
export async function writePlayerNote(
  db: HostedDb, league: { id: string; settings: any }, seat: NoteSeat,
  input: { scope?: unknown; playerId?: unknown; text?: unknown; noteId?: unknown; clientId?: unknown }, nowMs = clockNow(),
): Promise<{ view: NotesView; repeat: boolean }> {
  if (!mayWriteNotes(seat)) throw err("bad_franchise", "Only this league's managers can write notes");
  const pid = String(input.playerId ?? "");
  let repeat = false;
  if (input.scope === "league") {
    const name = seat.mine?.name ?? (seat.isCommissioner ? "Commissioner" : "A member");
    ({ repeat } = await leagueNoteWrite(db, league, { userId: seat.userId, name, isCommissioner: seat.isCommissioner }, pid, { text: input.text, noteId: input.noteId, clientId: input.clientId }, nowMs));
  } else {
    await setPrivateNote(db, league.id, seat.userId, pid, input.text, nowMs);
  }
  const [fresh] = await (db as any).select({ settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  return { view: notesView(fresh?.settings, seat.userId, seat.isCommissioner, pid), repeat };
}
