/**
 * A manager's phone in a draft held in a room. Pure: from
 * the TV's own feed (draftTvBoard.ts) and the manager's team, what his phone shows: the team on the clock in its soft
 * colors, his next pick, his open spots, the best players for him; and when he is on the clock, his pick screen. The
 * room draws it (client/src/pages/hosted/fun/DraftPhone.tsx); the engine takes the pick (draftEngine.sendPhonePick).
 */
import type { DraftTvBoardData, TvBestRow } from "./draftTvBoard";
import { slotEligible, isMinorsSlot } from "./rosterSlots";
import { settingsOf, stageBoard, stageTeams } from "./draftTvStage";
type SoftColors = { bg: string; fg: string; line: string };

export type PhoneMode = "wait" | "pick" | "msg";

/** A phone pick waiting for the commissioner's OK, as the room reads it (the player named for his own team only). */
export interface PhonePending {
  pickNo: number;
  franchiseId: string;
  player: string | null;
}

/** What the phone read sends: the TV's feed plus the manager's own facts. */
export interface DraftPhoneRead {
  board: DraftTvBoardData;
  /** The team this phone drafts for (null: the commissioner with no team, or a member watching). */
  mine: string | null;
  pending: PhonePending | null;
  /** Draft Setup's rules where set (feat/draft-run-rules): picks go into a named spot; a pass ends a team's draft. */
  placeInSlot: boolean;
  passEnds: boolean;
}

export interface PhoneView {
  mode: PhoneMode;
  head: string;
  /** The team strip under the header. */
  team: string;
  teamSoft: SoftColors | null;
  msgTitle: string;
  msg: string;
  /** Waiting: the team on the clock. */
  clockKicker: string;
  clockTeam: string;
  clockSoft: SoftColors | null;
  next: string;
  open: string;
  waitNote: string;
  /** On the clock. */
  pickNo: string;
  clockLine: string;
}

const NO_SOFT = null;

/** The manager's open spots, a spot per entry (BN twice for two bench spots), and his minors spots. */
export function myOpenSpots(read: DraftPhoneRead): { spots: string[]; minors: number } {
  const n = read.board.needs?.find((x) => x.franchiseId === read.mine);
  if (!n) return { spots: [], minors: 0 };
  return { spots: n.open.flatMap((o) => Array.from({ length: o.n }, () => o.key)), minors: n.minors };
}

/** The open spots a player fits, in the order the roster lists them, MiLB last (optional) for a prospect. */
export function spotsForPlayer(p: Pick<TvBestRow, "positions" | "prospect">, open: { spots: string[]; minors: number }): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of open.spots) {
    if (seen.has(s)) continue;
    seen.add(s);
    if (slotEligible({ positions: p.positions, prospect: p.prospect, inMinors: p.prospect }, s)) out.push(s);
  }
  if (p.prospect && open.minors > 0) out.push("MiLB");
  return out;
}

/** Spots counted for the line: "C · OF ×2 · MiLB ×3 (optional)". */
export function openSpotsLine(open: { spots: string[]; minors: number }): string {
  const count = new Map<string, number>();
  for (const s of open.spots) count.set(s, (count.get(s) ?? 0) + 1);
  const parts = Array.from(count, ([k, v]) => k + (v > 1 ? ` ×${v}` : ""));
  if (open.minors > 0) parts.push(`MiLB ×${open.minors} (optional)`);
  return parts.length ? parts.join(" · ") : "Roster full";
}

/** The best players for this manager: the TV's best available that fit one of his open spots (any, where none are known). */
export function bestForMe(read: DraftPhoneRead, limit = 5): TvBestRow[] {
  const open = myOpenSpots(read);
  const known = !!read.board.needs?.some((x) => x.franchiseId === read.mine);
  return (read.board.best ?? []).filter((p) => !known || spotsForPlayer(p, open).length > 0).slice(0, limit);
}

export function phoneView(read: DraftPhoneRead): PhoneView {
  const data = read.board;
  const room = settingsOf(data);
  const teams = stageTeams(data.teams);
  const board = stageBoard(data);
  const me = read.mine ? teams.get(read.mine) : undefined;
  const clock = board.clock;
  const clockTeam = clock ? teams.get(clock.ownerId) : undefined;
  const base: PhoneView = {
    mode: "wait", head: clock ? `Draft Room · Pick ${clock.label}` : "Draft Room",
    team: me ? [me.name, me.manager].filter(Boolean).join(" · ") : "Watching",
    teamSoft: me?.soft ?? NO_SOFT,
    msgTitle: "", msg: "",
    clockKicker: clock ? `On the Clock Now · Pick ${clock.label}` : "",
    clockTeam: clockTeam ? [clockTeam.name, clockTeam.manager].filter(Boolean).join(" · ") : "",
    clockSoft: clockTeam?.soft ?? NO_SOFT,
    next: "No picks left", open: openSpotsLine(myOpenSpots(read)),
    waitNote: room.source === "commish" ? "This draft takes picks from the commissioner only. Your phone follows along." : "When you’re on the clock, this screen turns into your pick screen.",
    pickNo: clock ? `Pick ${clock.label}` : "",
    clockLine: data.draft.mode === "offline" ? "No clock. Your pick goes on the TV when you send it." : "Send it before the clock runs out.",
  };
  // Your next pick: the first pick still to come that is yours, and how many come before it.
  let away = 0;
  for (const c of board.byPick.values()) {
    if (c.kind !== "clock" && c.kind !== "next" && c.kind !== "open") continue;
    if (c.ownerId === read.mine) { base.next = `Pick ${c.label} · ${away === 0 ? "you’re next" : `${away} pick${away === 1 ? "" : "s"} away`}`; break; }
    away++;
  }
  const msg = (title: string, text: string): PhoneView => ({ ...base, mode: "msg", msgTitle: title, msg: text });
  if (board.complete || !clock) return msg("Draft Complete", "Your picks are on your team page.");
  if (!read.mine) return base;
  if ((data.draft.passedOut ?? []).includes(read.mine)) {
    const at = (data.draft.skipped ?? []).find((s) => s.franchiseId === read.mine && s.reason === "pass");
    const where = at ? ` at pick ${board.byPick.get(at.pickNo)?.label ?? at.pickNo}` : "";
    return msg("You Are Out of the Draft", `You passed${where}. The commissioner can put you back in.`);
  }
  if (read.pending && read.pending.franchiseId === read.mine) return msg("Pick Sent", `${read.pending.player ?? "Your pick"}. Waiting for the commissioner to OK it.`);
  if (clock.ownerId !== read.mine) return base;
  if (room.source === "commish" && data.draft.mode === "offline") return msg("You’re On the Clock", "This draft takes picks from the commissioner only. Call out your pick in the room.");
  if (data.draft.status === "paused") return msg("Draft Paused", "Your pick opens when the commissioner resumes the draft.");
  return { ...base, mode: "pick" };
}

/** The Send button's words: Send Pick or Send to Commissioner, the player's last name and the spot. */
export function sendLabel(read: DraftPhoneRead, last: string | null, spot: string | null): string {
  if (!last) return "Choose a Player";
  const approve = settingsOf(read.board).phonePicks === "approve" && read.board.draft.mode === "offline";
  return `${approve ? "Send to Commissioner" : "Send Pick"}: ${last}${spot ? ` to ${isMinorsSlot(spot) ? "MiLB" : spot}` : ""}`;
}
