/**
 * The commissioner override: the commissioner puts a player in a Minors or IL spot the
 * league's rules refuse, until Opening Day, until a date, or until they remove it. While it lasts he reads as fitting
 * that spot everywhere (server/hosted/rosterStatus.ts), so he is never moved up, flagged or held back for it. It is
 * his only while he sits in that spot: leaving it ends it, and on its end date he goes back to the bench unless he
 * fits the spot by the rules by then.
 *
 * Stored per player in settings.slotOverrides, written only by server/hosted/slotOverrides.ts. Pure: the shapes, who
 * is covered on a day, what the sheet offers and every sentence it shows.
 */
import { fmtIsoDate } from "./etTime";
import { fieldAt, spreadOf } from "./jsonRead";
import { isIl60Slot, isIlSlot, isMinorsSlot, isReserveSlot } from "./rosterSlots";
import { reserveCapacity, reserveFamily } from "./reserveSpots";
import type { LeagueRules } from "./rules";

export const OVERRIDE_SLOTS = ["il", "il60", "minors"] as const;
export type OverrideSlot = (typeof OVERRIDE_SLOTS)[number];
/** How the end was chosen; the date itself is stored, so a later change to the calendar moves nothing. */
export type OverrideEnds = "opening_day" | "date" | "me";
export const OVERRIDE_ENDS: readonly OverrideEnds[] = ["opening_day", "date", "me"];

export interface SlotOverride {
  slot: OverrideSlot;
  franchiseId: string;
  ends: OverrideEnds;
  /** The day it ends (ET): he is covered on every day before it. Null: until the commissioner removes it. */
  until: string | null;
  at: string;
  by: string;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isIsoDay = (v: unknown): v is string => typeof v === "string" && ISO.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v;

/** The override spot a stored roster slot is, or null for every other slot. */
export function overrideSlotOf(slot: unknown): OverrideSlot | null {
  return isIl60Slot(slot) ? "il60" : isIlSlot(slot) ? "il" : isMinorsSlot(slot) ? "minors" : null;
}

/** The league's saved overrides by player; a damaged entry is left out. */
export function slotOverridesOf(settings: unknown): Record<string, SlotOverride> {
  const out: Record<string, SlotOverride> = {};
  for (const [pid, v] of Object.entries(spreadOf(fieldAt(settings, "slotOverrides")))) {
    const o = v as Partial<SlotOverride> | null;
    if (o && typeof o === "object" && OVERRIDE_SLOTS.includes(o.slot as OverrideSlot) && OVERRIDE_ENDS.includes(o.ends as OverrideEnds)) out[pid] = { ...(o as SlotOverride), until: o.until ?? null };
  }
  return out;
}

/** The override on a player in the spot he sits in: live on `today`, or ended and waiting for the move out. Null when he has none, or sits elsewhere. */
export function slotOverrideFor(overrides: Record<string, SlotOverride>, playerId: string, slot: unknown, today: string): { override: SlotOverride; live: boolean } | null {
  const o = overrides[playerId];
  if (!o || overrideSlotOf(slot) !== o.slot) return null;
  return { override: o, live: o.until == null || today < o.until };
}

/** The players whose saved override covers nobody any more: gone from the team it was made for, or out of its spot. */
export function staleOverrides(overrides: Record<string, SlotOverride>, roster: readonly { playerId: string; slot: string | null; franchiseId: string }[]): string[] {
  return Object.entries(overrides).filter(([pid, o]) => !roster.some((r) => r.playerId === pid && r.franchiseId === o.franchiseId && overrideSlotOf(r.slot) === o.slot)).map(([pid]) => pid);
}

// ── What the sheet offers ────────────────────────────────────────────────────

/** A player's facts the refusal reads, off his roster status. */
export interface OverrideFacts { ilOk: boolean; il60Ok: boolean; minorsOk: boolean; onMlbIl: boolean; careerAb: number | null; careerIp: number | null; careerGames?: number | null; age?: number | null; daysOnRoster?: number | null }

/** Why the league's rules keep him out of this spot, with his number and the league's. */
export function overrideReason(slot: OverrideSlot, f: OverrideFacts, rules: LeagueRules, pitcher: boolean): string {
  if (slot === "il60") return "Not on the MLB 60-day injured list.";
  if (slot === "il") return f.onMlbIl ? "This injured list stint does not fit the league's IL rule." : "Not on the MLB injured list.";
  const m = rules.roster.minors;
  const ab = m.rule !== "prospect" || m.autoGraduate ? f.careerAb : null, ip = m.rule !== "prospect" || m.autoGraduate ? f.careerIp : null;
  const bats = ab != null && ab >= m.abMax ? `${ab} career at-bats. The limit is ${m.abMax}.` : null;
  const arms = ip != null && ip >= m.ipMax ? `${Math.floor(ip)} career innings. The limit is ${m.ipMax}.` : null;
  const line = pitcher ? arms ?? bats : bats ?? arms;
  if (line) return line;
  if (m.ageMax > 0 && f.age != null && f.age > m.ageMax) return `Age ${f.age}. The limit is ${m.ageMax}.`;
  if (m.gamesMax > 0 && f.careerGames != null && f.careerGames >= m.gamesMax) return `${f.careerGames} career games. The limit is ${m.gamesMax}.`;
  if (m.daysOnRosterMax > 0 && f.daysOnRoster != null && f.daysOnRoster > m.daysOnRosterMax) return `${f.daysOnRoster} days on the roster. The limit is ${m.daysOnRosterMax}.`;
  return "Does not fit the league's Minors rule.";
}

/** A spot the rules refuse him that the commissioner can put him in; `full` when the team has none open. */
export interface OverrideOffer { slot: OverrideSlot; reason: string; used: number; capacity: number; full: boolean; /** He is on the active roster now, so the move takes him off its count. */ leavesActive: boolean }

/** The spots the Commissioner Override section lists for a player, IL first. `rows` are the team's stored roster rows. */
export function overrideOffers(p: { playerId: string; pitcher: boolean; facts: OverrideFacts }, rows: readonly { playerId: string; slot: string | null }[], settings: unknown, rules: LeagueRules): OverrideOffer[] {
  const sits = rows.find((r) => r.playerId === p.playerId)?.slot ?? null;
  const fits: Record<OverrideSlot, boolean> = { il: p.facts.ilOk, il60: p.facts.il60Ok, minors: p.facts.minorsOk };
  return OVERRIDE_SLOTS.flatMap((slot) => {
    const capacity = reserveCapacity(settings, slot);
    if (capacity <= 0 || fits[slot] || overrideSlotOf(sits) === slot) return [];
    const fam = reserveFamily(slot);
    const used = rows.filter((r) => fam.includes(String(r.slot ?? ""))).length;
    return [{ slot, reason: overrideReason(slot, p.facts, rules, p.pitcher), used, capacity, full: used >= capacity, leavesActive: !isReserveSlot(sits) }];
  });
}

/** The two counts the confirm step prints: "Active Roster 34 to 33 of 35", "Minors Spots 5 to 6 of 10". */
export function overrideCounts(offer: OverrideOffer, active: { count: number; max: number }): { label: string; from: number; to: number; of: number }[] {
  return [
    { label: "Active Roster", from: active.count, to: active.count - (offer.leavesActive ? 1 : 0), of: active.max },
    { label: `${SPOT_NAME[offer.slot]} Spots`, from: offer.used, to: offer.used + 1, of: offer.capacity },
  ];
}

/** The ends the sheet lists, the first one chosen: Opening Day only while it is still ahead. */
export function overrideEndOptions(openingDay: string | null, today: string): { ends: OverrideEnds; label: string }[] {
  return [...(openingDay && today < openingDay ? [{ ends: "opening_day" as const, label: "Opening Day" }] : []), { ends: "date", label: "A Date" }, { ends: "me", label: "I Remove It" }];
}

/** The day an override ends, from what the commissioner chose, or why it can't be saved. */
export function overrideUntil(body: { ends?: unknown; until?: unknown }, openingDay: string | null, today: string): { ends: OverrideEnds; until: string | null } | { error: string } {
  if (body.ends === "me") return { ends: "me", until: null };
  if (body.ends === "opening_day") return openingDay && today < openingDay ? { ends: "opening_day", until: openingDay } : { error: "Opening Day has passed. Pick a date, or I Remove It." };
  if (body.ends !== "date") return { error: "Choose how long the override lasts." };
  if (!isIsoDay(body.until)) return { error: "Pick the date the override ends." };
  if (body.until <= today) return { error: "Pick a date after today." };
  return { ends: "date", until: body.until };
}

// ── Words ────────────────────────────────────────────────────────────────────

const SPOT_NAME: Record<OverrideSlot, string> = { il: "IL", il60: "60-Day IL", minors: "Minors" };
/** The seat each spot is on the lineup screens. */
export const OVERRIDE_SEAT = { il: "IR", il60: "IR60", minors: "MiLB" } as const satisfies Record<OverrideSlot, string>;
export const OVERRIDE_HEAD = "Commissioner Override";
export const OVERRIDE_UNTIL_HEAD = "Override Lasts Until";
export const REMOVE_OVERRIDE = { label: "Remove Override", sub: "Back on the roster, on the bench." } as const;
const article = (slot: OverrideSlot) => (slot === "il" ? "an" : "a");
/** "Put in a Minors Spot": the row and the confirm step's heading. */
export const overrideTitle = (slot: OverrideSlot): string => `Put in ${article(slot)} ${SPOT_NAME[slot]} Spot`;
/** "Put in Minors Spot": the button. */
export const overrideButton = (slot: OverrideSlot): string => `Put in ${SPOT_NAME[slot]} Spot`;
/** The row's second line: why the rules refuse him, or that every spot is taken. */
export const overrideOfferLine = (o: OverrideOffer): string => (o.full ? `Full, ${o.used} of ${o.capacity}.` : o.reason);
export const overrideDone = (name: string, slot: OverrideSlot): string => `${name} is in ${article(slot)} ${SPOT_NAME[slot]} spot`;

/** "until Opening Day", "until Jul 15, 2027", "until the commissioner removes it". */
const untilText = (o: Pick<SlotOverride, "ends" | "until">): string => (o.until == null ? "until the commissioner removes it" : o.ends === "opening_day" ? "until Opening Day" : `until ${fmtIsoDate(o.until)}`);
/** The line under his name while it lasts. */
export const overrideLine = (o: Pick<SlotOverride, "ends" | "until">): string => `Commissioner override ${untilText(o)}`;
/** The league activity line and the commissioner log's. */
export const overrideSetText = (name: string, team: string, o: Pick<SlotOverride, "slot" | "ends" | "until">): string => `The commissioner put ${name} (${team}) in ${article(o.slot)} ${SPOT_NAME[o.slot]} spot ${untilText(o)}`;
/** Told once when an override ends on a team with no room to take him back. */
export const overrideHeldText = (name: string, team: string): string => `${name}'s commissioner override has ended, but ${team}'s roster is full. Drop or move a player to make room, then move him up.`;
