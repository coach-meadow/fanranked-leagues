/**
 * The live room's status band and pick ticker (draft room overhaul, Nov 1 2026, boards Main, YourTurn and PhoneTurn),
 * as plain data: which state the band is in, what it says about your next pick, when its clock reads as urgent, how
 * far the drain bar has run, and every ticker cell's state. Pure; StatusBand.tsx draws it.
 *
 * Calm by default, loud only for you: another team's clock never turns red, and the band goes green only while you
 * are on the clock (red only in your own last ten seconds).
 */
import { currentOverall, ownerOf, userControls } from "@shared/mockDraft/engine";
import { teamName } from "@shared/mockDraft/bots";
import { teamOnClock } from "@shared/mockDraft/order";
import { pickLabel } from "@shared/mockDraft/tiers";
import type { DraftState } from "@shared/mockDraft/types";

/**
 * waiting: another team is picking. onDeck: another team is picking and yours is the very next pick. yourTurn: you
 * are on the clock. paused, scheduled and complete follow the draft's status.
 */
export type BandMode = "waiting" | "onDeck" | "yourTurn" | "paused" | "scheduled" | "complete";

/** The seconds left at which your own clock turns red. */
export const URGENT_SECONDS = 10;

/** The first overall at or after `from` among your picks, or null (none left, or a spectator). */
export function nextMine(myPicks: readonly number[] | null | undefined, from: number): number | null {
  let next: number | null = null;
  for (const o of myPicks ?? []) if (o >= from && (next == null || o < next)) next = o;
  return next;
}

export function bandMode(x: { status?: string; onClockNow: boolean; complete: boolean; overall: number; myPicks?: readonly number[] | null }): BandMode {
  if (x.complete || x.status === "complete") return "complete";
  if (x.status === "paused") return "paused";
  if (x.status === "scheduled") return "scheduled";
  if (x.onClockNow) return "yourTurn";
  return nextMine(x.myPicks, x.overall + 1) === x.overall + 1 ? "onDeck" : "waiting";
}

/**
 * The band's word on your next pick while you wait: "up" when it is the very next pick ("You're Up Next · 3.05"),
 * "first" when the draft has not started and you open it, "later" with how many picks away, "done" when you have no
 * picks left. Null for a spectator, and while you are on the clock (the band says so itself).
 */
export type NextPickNote =
  | { kind: "up" | "first"; pick: string }
  | { kind: "later"; pick: string; away: number }
  | { kind: "done" };

export function nextPickNote(state: DraftState, myPicks: readonly number[] | null | undefined, overall: number, mode: BandMode): NextPickNote | null {
  if (!myPicks || mode === "yourTurn" || mode === "complete") return null;
  // While a pick is on the clock it is not yours; before the start (or paused on yours) the current pick counts.
  const from = mode === "scheduled" || mode === "paused" ? overall : overall + 1;
  const next = nextMine(myPicks, from);
  if (next == null) return { kind: "done" };
  const pick = pickLabel(state, next);
  const away = next - overall;
  if (away <= 0) return { kind: mode === "scheduled" ? "first" : "up", pick };
  if (away === 1) return { kind: "up", pick };
  return { kind: "later", pick, away };
}

/** Red, only in your own last ten seconds; another team's clock never is. */
export function clockUrgent(mode: BandMode, secs: number | null): boolean {
  return mode === "yourTurn" && secs != null && secs <= URGENT_SECONDS;
}

/** How full the drain bar is (1 at the start of a pick, 0 at the deadline), or null with no clock to drain. */
export function drainFraction(secs: number | null, clockSeconds: number | null | undefined): number | null {
  if (secs == null || !clockSeconds || clockSeconds <= 0) return null;
  return Math.min(1, Math.max(0, secs / clockSeconds));
}

/**
 * done: a pick that is in (or a keeper waiting in his slot). now: the pick on the clock. next: one of your picks still
 * to come. future: another team's pick still to come.
 */
export type TickerCellKind = "done" | "now" | "next" | "future";

export interface TickerCell {
  overall: number;
  /** "3.04" */
  pick: string;
  kind: TickerCellKind;
  /** Your team owns this pick (traded picks by their current owner). */
  mine: boolean;
  /** The team that owns the pick ("You" for yours). */
  team: string;
  /** The team whose draft slot it was, when the pick was traded ("From Barrel Kings"); null otherwise. */
  from: string | null;
  /** Your first pick still to come in the window ("You · Next"). */
  firstNext: boolean;
  /** The pick right after the one on the clock. */
  afterNow: boolean;
  /** The player taken (or kept) at this pick. */
  player: { id: string; name: string; position: string; team?: string | null } | null;
  keeper: boolean;
}

export function tickerCells(state: DraftState, from: number, to: number): TickerCell[] {
  const { teams, order } = state.config;
  const now = state.complete ? Infinity : currentOverall(state);
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const byOverall = new Map(state.picks.map((pk) => [pk.overall, pk]));
  const cells: TickerCell[] = [];
  let sawNext = false;
  for (let overall = from; overall <= to; overall++) {
    const slotTeam = teamOnClock(overall, teams, order);
    const owner = ownerOf(state, overall);
    const mine = userControls(state, overall);
    const pk = overall === now ? undefined : byOverall.get(overall);
    const keeperId = !pk ? state.keepers?.[overall] : undefined;
    const p = pk ? byId.get(pk.playerId) : keeperId ? byId.get(keeperId) : undefined;
    const kind: TickerCellKind = overall === now ? "now" : p || overall < now ? "done" : mine ? "next" : "future";
    const firstNext = kind === "next" && !sawNext;
    if (kind === "next") sawNext = true;
    cells.push({
      overall,
      pick: pickLabel(state, overall),
      kind,
      mine,
      team: teamName(state, owner),
      from: owner !== slotTeam ? teamName(state, slotTeam) : null,
      firstNext,
      afterNow: overall === now + 1,
      player: p ? { id: p.id, name: p.name, position: p.position, team: p.team } : null,
      keeper: !!keeperId,
    });
  }
  return cells;
}
