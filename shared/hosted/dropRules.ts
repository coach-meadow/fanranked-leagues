/**
 * A manager's drop of one player: whether it goes through, and the day it lands. One rule for the drop
 * itself (server/hosted/fun/rosterMove.ts, the website's POST .../roster/drop) and for the app's preview on the team
 * view (`can.drop`, `can.dropEffectiveOn`), through server/hosted/dropRules.ts, so the preview and the write cannot
 * disagree. A commissioner fixing another team's roster passes every gate here; the caller skips them.
 */
import { etDate } from "./etTime";
import { deferredMoveAt, weekMoveTiming, type WaiverSettings, type WeekMoveLock } from "./waivers";

/** The gates a manager's drop meets, in order, each with the refusal code its write answers. */
export const DROP_GATES = [
  // Setup tiers: a Simple or Medium Playoff Draft, or an Advanced one with adds and drops off.
  ["tier", "not_allowed"],
  // Best ball: draft and hold.
  ["closed", "moves_closed"],
  // The can't-drop list.
  ["cantDrop", "cant_drop"],
  // The reserve spot rule: a lapsed reserve player pauses drops other than the fix.
  ["reserve", "reserve_spot"],
  // Force a Claim for Each Drop: a drop on its own.
  ["alone", "drop_alone"],
] as const;
export type DropGate = (typeof DROP_GATES)[number][0];
export type DropRefusalCode = (typeof DROP_GATES)[number][1];
/** Each gate's refusal message, or null (or left out) when it lets the drop through. */
export type DropGateFacts = Partial<Record<DropGate, string | null>>;
export interface DropRefusal { code: DropRefusalCode; message: string }

/** The first gate that refuses, in DROP_GATES order, or null. */
export function dropRefusal(facts: DropGateFacts): DropRefusal | null {
  for (const [gate, code] of DROP_GATES) {
    const message = facts[gate];
    if (message) return { code, message };
  }
  return null;
}

export interface DropPreviewFacts {
  gates: DropGateFacts;
  /** The move guard's refusal for the drop (the rookie rule), which a held drop meets too. */
  guard: string | null;
  ws: WaiverSettings;
  week: WeekMoveLock;
  /** His game has started (the lineup lock): the drop can still go, effective tomorrow. */
  gameStarted: boolean;
  nowMs: number;
}
export interface DropPreview { drop: boolean; effectiveOn: string | null }

/**
 * Can the manager drop him now, and when does it land? `effectiveOn` is the Eastern day a drop held for later runs
 * (a next-day league, a locked week) or, for a player whose game has started, the day an "effective tomorrow" drop
 * runs; null when it lands now. The timing is the write's own (waivers.ts weekMoveTiming, deferredMoveAt).
 */
export function dropPreview(f: DropPreviewFacts): DropPreview {
  if (dropRefusal(f.gates) || f.guard) return { drop: false, effectiveOn: null };
  const timing = weekMoveTiming(f.ws, f.week, { add: null, held: false, effective: f.gameStarted ? "tomorrow" : null });
  return { drop: true, effectiveOn: timing === "deferred" ? etDate(deferredMoveAt(f.week, f.nowMs)) : null };
}
