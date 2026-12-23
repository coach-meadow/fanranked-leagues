/**"the average time that someone has to make a pick and the total time to make a pick (so
 * people can basically try to keep people moving in the draft)"): how long each pick of a snake draft sat on the clock,
 * and per team the picks made, the average and the total. Pure; server/hosted/draftPickTimes.ts reads the rows.
 *
 * A pick's time runs from the moment the turn before it ended (or the draft's start, for the first) to the moment its
 * own turn ended, counting only time the clock runs: the overnight pause and days off are skipped with the clock's own
 * math (draftMath remainingClockSeconds), and so is any stretch the commissioner had the draft paused.
 *
 * What ends a turn: a pick made (by the manager, Auto-Draft, the autopick when the clock ran out, or the commissioner),
 * a pick skipped when its clock ran out (Skip the Pick When the Clock Expires: the team burned its clock, and the owed
 * pick it makes later has no clock, so it is not a second turn), or a pick passed. Keepers and spent picks (madeBy
 * "keeper") never sat on a clock and are left out.
 */
import { remainingClockSeconds } from "./draftMath";

/** A turn on the clock that ended: the pick, the team it was charged to, and when (ms). */
export interface PickTurn {
  pickNo: number;
  franchiseId: string;
  endedAt: number;
}

/** A stretch the commissioner had the draft paused (ms); `to` null while it is still paused. */
export interface ClockStop {
  from: number;
  to: number | null;
}

/** The draft's own clock rules: the overnight pause (league-local minutes of day) and days off. */
export interface ClockWindow {
  pauseStartMinutes: number | null;
  pauseEndMinutes: number | null;
  timezone: string;
  pauseDays?: number[] | null;
}

export interface PickTime {
  pickNo: number;
  franchiseId: string;
  seconds: number;
}

export interface TeamPickClock {
  franchiseId: string;
  picks: number;
  totalSeconds: number;
  averageSeconds: number;
}

export interface PickClock {
  /** Every timed pick, in the order the turns ended. */
  picks: PickTime[];
  /** One row per team with a timed pick, slowest average first. */
  teams: TeamPickClock[];
}

/** A selection row as the draft read has it. */
export interface PickClockSelection {
  pickNo: number;
  franchiseId: string;
  madeBy: string;
  createdAt: Date | string | number;
}

/** A draft event row (hosted_draft_events) as the draft read has it. */
export interface PickClockEvent {
  type: string;
  payload: unknown;
  createdAt: Date | string | number;
}

const msOf = (t: Date | string | number): number => (typeof t === "number" ? t : new Date(t).getTime());

/**
 * The turns that ended, one per pick: a skip or pass event ends its pick's turn (the latest one, when an undo put the
 * pick back and it ended again), otherwise the pick's selection does. Keeper rows are left out, and so are events from
 * before `sinceMs` (the draft's start), so a run before a reset never stands in for a pick made since.
 */
export function pickTurnsOf(selections: readonly PickClockSelection[], events: readonly PickClockEvent[], sinceMs = Number.NEGATIVE_INFINITY): PickTurn[] {
  const ended = new Map<number, PickTurn>();
  for (const e of events) {
    if (e.type !== "pick_skipped" && e.type !== "pick_passed") continue;
    const p = (e.payload ?? {}) as { pickNo?: unknown; franchiseId?: unknown };
    const pickNo = Number(p.pickNo);
    if (!Number.isInteger(pickNo) || typeof p.franchiseId !== "string") continue;
    const endedAt = msOf(e.createdAt);
    if (endedAt < sinceMs) continue;
    const had = ended.get(pickNo);
    if (!had || endedAt > had.endedAt) ended.set(pickNo, { pickNo, franchiseId: p.franchiseId, endedAt });
  }
  const turns = [...ended.values()];
  for (const s of selections) {
    if (s.madeBy === "keeper" || ended.has(s.pickNo)) continue;
    turns.push({ pickNo: s.pickNo, franchiseId: s.franchiseId, endedAt: msOf(s.createdAt) });
  }
  return turns;
}

/** The commissioner's pauses: each "paused" event to the "resumed" after it (still open while the draft is paused). */
export function clockStopsOf(events: readonly PickClockEvent[]): ClockStop[] {
  const stops: ClockStop[] = [];
  const sorted = events.filter((e) => e.type === "paused" || e.type === "resumed").map((e) => ({ type: e.type, at: msOf(e.createdAt) })).sort((a, b) => a.at - b.at);
  let open: number | null = null;
  for (const e of sorted) {
    if (e.type === "paused") open ??= e.at;
    else if (open != null) { stops.push({ from: open, to: e.at }); open = null; }
  }
  if (open != null) stops.push({ from: open, to: null });
  return stops;
}

/** Clock seconds between two instants: the overnight pause, days off and the commissioner's pauses do not count. */
export function runningSeconds(fromMs: number, toMs: number, window: ClockWindow, stops: readonly ClockStop[] = []): number {
  if (!(toMs > fromMs)) return 0;
  // The stretches between the commissioner's pauses, each run through the clock's own pause math.
  let total = 0;
  let at = fromMs;
  const cuts = stops.map((s) => ({ from: s.from, to: s.to ?? Number.POSITIVE_INFINITY })).filter((s) => s.to > fromMs && s.from < toMs).sort((a, b) => a.from - b.from);
  for (const cut of cuts) {
    if (cut.from > at) total += remainingClockSeconds(at, Math.min(cut.from, toMs), window.pauseStartMinutes, window.pauseEndMinutes, window.timezone, window.pauseDays ?? null);
    at = Math.max(at, cut.to);
    if (at >= toMs) return total;
  }
  return total + remainingClockSeconds(at, toMs, window.pauseStartMinutes, window.pauseEndMinutes, window.timezone, window.pauseDays ?? null);
}

/**
 * Each turn's time on the clock and every team's picks, average and total, slowest average first (then the larger
 * total). Nothing before the draft started counts: a turn that ended earlier (a keeper seated at the start, a run
 * before a reset) is left out. Empty when the draft has not started.
 */
export function pickClockOf(input: { startedAt: number | null; turns: readonly PickTurn[]; window: ClockWindow; stops?: readonly ClockStop[] }): PickClock {
  const { startedAt, window, stops = [] } = input;
  if (startedAt == null || !Number.isFinite(startedAt)) return { picks: [], teams: [] };
  const turns = input.turns.filter((t) => t.endedAt >= startedAt).sort((a, b) => a.endedAt - b.endedAt || a.pickNo - b.pickNo);
  const picks: PickTime[] = [];
  const byTeam = new Map<string, { picks: number; totalSeconds: number }>();
  let from = startedAt;
  for (const t of turns) {
    const seconds = runningSeconds(from, t.endedAt, window, stops);
    from = t.endedAt;
    picks.push({ pickNo: t.pickNo, franchiseId: t.franchiseId, seconds });
    const team = byTeam.get(t.franchiseId) ?? { picks: 0, totalSeconds: 0 };
    team.picks++;
    team.totalSeconds += seconds;
    byTeam.set(t.franchiseId, team);
  }
  const teams = [...byTeam.entries()]
    .map(([franchiseId, t]) => ({ franchiseId, picks: t.picks, totalSeconds: t.totalSeconds, averageSeconds: Math.round(t.totalSeconds / t.picks) }))
    .sort((a, b) => b.averageSeconds - a.averageSeconds || b.totalSeconds - a.totalSeconds || a.franchiseId.localeCompare(b.franchiseId));
  return { picks, teams };
}

/** A pick time as the room prints it: "38s" under a minute, "12m" under an hour, else "1h 12m". */
export function pickTimeText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

/** The Pick Clock card's rows and each pick's time, as the room shows them (server/hosted/draftPickTimes.ts sends it). */
export interface PickClockView {
  teams: { franchiseId: string; name: string; mine: boolean; picks: number; average: string; total: string }[];
  /** Pick number -> its time on the clock ("1h 12m"). */
  byPick: Record<number, string>;
}

/** The card's view: team names, the viewer's teams marked, every time printed. Null when no pick has a time yet. */
export function pickClockView(clock: PickClock, names: ReadonlyMap<string, string>, mine: ReadonlySet<string>): PickClockView | null {
  if (clock.teams.length === 0) return null;
  return {
    teams: clock.teams.map((t) => ({ franchiseId: t.franchiseId, name: names.get(t.franchiseId) ?? "Team", mine: mine.has(t.franchiseId), picks: t.picks, average: pickTimeText(t.averageSeconds), total: pickTimeText(t.totalSeconds) })),
    byPick: Object.fromEntries(clock.picks.map((p) => [p.pickNo, pickTimeText(p.seconds)])),
  };
}
