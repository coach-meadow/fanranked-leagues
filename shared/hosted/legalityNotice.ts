/**
 * My team's roster legality notice (usability plan piece 5, hardening plan 3.3): the lines the website's My Team banner
 * prints (client LegalityPanel.tsx LegalityNotice) and the app's GET /legality list, from the legality read
 * (server/hosted/legality.ts legalityRead). Pure: the read gathers, this words it.
 */
import type { ReserveLapse } from "./reserveSpots";
import { isReserveKind, reserveMoveLine, RESERVE_PAUSE_LINE, RESERVE_ROOM_LINE } from "./reserveSpots";

/** A sweep issue as the legality read carries it, with what the league does about it. */
export interface NoticeIssue { franchiseId: string; code: string; text: string; enforcement?: string | null }
/** A lapsed reserve player as the legality read carries it (reserveNotice). */
export type NoticeLapse = Pick<ReserveLapse, "playerId" | "name" | "kind" | "slot" | "deadline" | "due" | "room" | "why"> & { enforcement: string; waived: boolean };

/** What the banner says under the reserve lines: how to fix them. */
export const RESERVE_FIX_LINE = "Activate him from the roster below, or drop him. Lineup moves still work.";

const dayName = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const stopsMoves = (enforcement: string | null | undefined) => enforcement === "block_moves" || enforcement === "lock_team";

/**
 * Reserve spot rule: one line per player left in an IL, MiLB, NA or TAXI spot he no longer fits.
 * Past grace under Block Moves or Lock the Team: what is paused. In grace: the day it starts.
 */
export function reserveLine(l: NoticeLapse): string {
  const stops = stopsMoves(l.enforcement);
  const move = reserveMoveLine(l);
  if (l.waived) return `${move} The commissioner excused it for now.`;
  if (l.due) {
    if (!stops) return `${move} His grace period ended ${dayName(l.deadline)}.`;
    return `${move} ${RESERVE_PAUSE_LINE} Grace ended ${dayName(l.deadline)}.${l.room ? "" : ` ${RESERVE_ROOM_LINE}`}`;
  }
  return stops ? `${move} If he is still there on ${dayName(l.deadline)}, adds, trades, claims and other drops pause until he is moved.` : `${move} Grace runs to ${dayName(l.deadline)}.`;
}

/** Does a reserve line call for the red banner: past grace, not excused, and the league stops moves for it? */
export const reserveLineBlocks = (l: NoticeLapse): boolean => l.due && !l.waived && stopsMoves(l.enforcement);

/** What the league does about my open issues, in one sentence. */
export function consequenceLine(mine: readonly NoticeIssue[]): string {
  const modes = new Set<string>(mine.map((i) => i.enforcement ?? "notify"));
  if (modes.has("lock_team")) return "Your team is locked until it is legal. Drops and bench moves still work.";
  const parts: string[] = [];
  if (modes.has("block_moves")) parts.push(mine.some((i) => i.enforcement === "block_moves" && isReserveKind(String(i.code).split(":")[0])) ? "adds, trades, claims and other drops are paused until it is legal" : "adds, claims and trades are blocked until it is legal");
  if (modes.has("zero_lineup")) parts.push("your lineup scores zero each day it stays illegal");
  if (modes.has("points_penalty")) parts.push("points come off each day it stays illegal");
  if (!parts.length) return "Fix it from the roster below.";
  const line = parts.join("; ");
  return line.charAt(0).toUpperCase() + line.slice(1) + ".";
}

/**
 * My open issues as sentences, one after another (RS-05): the sweep words an issue as a phrase ("2 over the roster limit
 * of 25"), some with a full stop and most without, so each gets one before the next issue and the consequence follow.
 */
export function issuesLine(mine: readonly Pick<NoticeIssue, "text">[]): string {
  return mine.map((i) => String(i.text ?? "").trim()).filter(Boolean).map((t) => (/[.!?]$/.test(t) ? t : `${t}.`)).join(" ");
}

/** My team's sweep issues the reserve lines do not already say (the reserve line says it better). */
export function myOpenIssues<T extends NoticeIssue>(issues: readonly T[], reserve: readonly NoticeLapse[], franchiseId: string | null): T[] {
  const covered = new Set(reserve.map((l) => `${l.kind}:${l.playerId}`));
  return issues.filter((i) => i.franchiseId === franchiseId && !covered.has(i.code));
}

export interface NoticeItem { key: string; message: string; fix: string | null; dueOn: string | null }

/**
 * The notice as a list, for the app: each reserve line (its fix the banner's, its due day the end of grace while grace
 * runs), then each other open issue (its fix what the banner adds about the league's enforcement). `ok`: my team has no
 * open issue in the league's check (a reserve player still in grace, or excused, is a notice, not an issue). In
 * Offseason Mode the banner says only that roster rules are paused, so there is nothing.
 */
export function legalityNoticeItems(read: { issues: readonly NoticeIssue[]; reserve: readonly NoticeLapse[]; season?: { mode?: string } | null }, franchiseId: string | null): { ok: boolean; items: NoticeItem[] } {
  if (read.season?.mode === "offseason" || !franchiseId) return { ok: true, items: [] };
  const mine = myOpenIssues(read.issues, read.reserve, franchiseId);
  const items: NoticeItem[] = [
    ...read.reserve.map((l) => ({ key: `${l.kind}:${l.playerId}`, message: reserveLine(l), fix: RESERVE_FIX_LINE, dueOn: l.due || l.waived ? null : l.deadline })),
    ...mine.map((i) => ({ key: i.code, message: i.text, fix: consequenceLine([i]), dueOn: null })),
  ];
  return { ok: !read.issues.some((i) => i.franchiseId === franchiseId), items };
}
