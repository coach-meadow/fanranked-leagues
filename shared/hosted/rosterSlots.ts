/**
 * Roster slots for Playoff Draft leagues.
 *
 * The commissioner sets how many of each slot a roster carries: position
 * slots (C, 1B, 2B, 3B, SS, OF), flex slots (UTIL = any hitter, P = any
 * pitcher), pitcher slots (SP, RP), bench, injured reserve and minor-league
 * spots. Starting slots are seated by a bipartite matching between players
 * and slot instances (small, so the plain augmenting-path algorithm is
 * fine); the bench is elastic and holds whoever is left, so a roster can
 * always be seated. Managers move players between slots they are eligible
 * for (persisted per player); IR needs an IL status, MiLB a prospect flag.
 *
 * Shared by the server (seating, lineup moves) and the client (settings
 * editor, team view, drag targets). Pure functions only.
 */

// CI, MI and IF: the infield flexes Yahoo, ESPN and Fantrax leagues use, so an imported league keeps its shape.
// Specialized positions: LF, CF and RF (earned by games at that spot), DH (any hitter),
// NA (not active, per the league's NA rule: off an active MLB roster, or on a non-IL inactive list) and TAXI (per the league's
// taxi rule). NA and TAXI are reserve spots like IR and MiLB: they hold a player without scoring him.
// IR60: a 60-day IL spot beside the regular one. Only a player on the MLB 60-day IL fits it, whatever
// the league's Injured List setting says (that setting keeps governing IR). League settings and the wizard call it IL60.
import { BASEBALL_PITCHER_SLOTS } from "../constants/sports";
import { wholeNumberProblem } from "./wholeNumber";
import { fieldAt, spreadOf } from "./jsonRead";

// RES: the Reserve spot. Any player fits; he never plays or scores, and by default he counts toward the
// roster total and the team cap but not the active roster (reserveRosterOf below).
export const SLOT_KEYS = ["C", "1B", "2B", "3B", "SS", "CI", "MI", "IF", "LF", "CF", "RF", "OF", "DH", "UTIL", "SP", "RP", "P", "BN", "IR", "IR60", "NA", "TAXI", "MiLB", "RES"] as const;
export type BuiltinSlotKey = (typeof SLOT_KEYS)[number];
/** Commissioner-defined starting slots: X1 to X9, eligibility from settings.customSlots. */
export type CustomSlotKey = `X${number}`;
export type SlotKey = BuiltinSlotKey | CustomSlotKey;
export type RosterSlots = Partial<Record<SlotKey, number>>;

export const SLOT_LABELS: Record<BuiltinSlotKey, string> = {
  C: "Catcher", "1B": "First Base", "2B": "Second Base", "3B": "Third Base", SS: "Shortstop",
  CI: "Corner Infield (1B or 3B)", MI: "Middle Infield (2B or SS)", IF: "Infield (1B, 2B, 3B or SS)",
  LF: "Left Field", CF: "Center Field", RF: "Right Field", OF: "Outfield", DH: "Designated Hitter (Any Hitter)",
  UTIL: "Utility (Any Hitter)", SP: "Starting Pitcher", RP: "Relief Pitcher", P: "Pitcher (SP or RP)",
  BN: "Bench", IR: "Injured List", IR60: "60-Day IL", NA: "Not Active", TAXI: "Taxi Squad", MiLB: "Minor League", RES: "Reserve",
};

/** Slots the draft fills. IR, IR60, NA, TAXI, MiLB and RES are parked later by the manager. */
export const DRAFTABLE_SLOTS: SlotKey[] = ["C", "1B", "2B", "3B", "SS", "CI", "MI", "IF", "LF", "CF", "RF", "OF", "DH", "UTIL", "SP", "RP", "P", "BN"];
/** Slots a player must be position-eligible for, and the only slots that score (everything but bench and the reserve spots). */
export const ACTIVE_SLOTS: SlotKey[] = ["C", "1B", "2B", "3B", "SS", "CI", "MI", "IF", "LF", "CF", "RF", "OF", "DH", "UTIL", "SP", "RP", "P"];
/** Reserve spots under the slot vocabulary: they hold a player off the active roster and never score. */
export const RESERVE_SLOTS: SlotKey[] = ["IR", "IR60", "NA", "TAXI", "MiLB", "RES"];

export const STANDARD_SLOTS: RosterSlots = { C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, CI: 0, MI: 0, IF: 0, OF: 3, UTIL: 1, SP: 4, RP: 2, P: 1, BN: 3, IR: 1, MiLB: 0 };

export const MAX_PER_SLOT = 15;
export const MAX_DRAFTABLE = 40;

/**
 * A league's roster shape from its settings, whatever the kind: a season league keeps it under settings.roster.slots,
 * a fun league (Playoff Draft, Long Ball) under settings.game.rosterSlots. Null when neither is set.
 */
export function leagueRosterSlotsOf(settings: unknown): RosterSlots | null {
  // As saved: the shape is not checked here (validateRosterSlots and the settings write check it).
  return (fieldAt(settings, "roster", "slots") ?? fieldAt(settings, "game", "rosterSlots") ?? null) as RosterSlots | null;
}

export function slotCount(slots: RosterSlots | null | undefined, key: SlotKey | string): number {
  const n = Number(fieldAt(slots, key) ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
export function draftableCount(slots: RosterSlots | null | undefined, custom: readonly CustomSlot[] = []): number {
  return DRAFTABLE_SLOTS.reduce((s, k) => s + slotCount(slots, k), 0) + customCount(custom);
}
export function activeCount(slots: RosterSlots | null | undefined, custom: readonly CustomSlot[] = []): number {
  return ACTIVE_SLOTS.reduce((s, k) => s + slotCount(slots, k), 0) + customCount(custom);
}
/**
 * A roster needs at least one spot that scores (W040): bench and reserve spots hold players but never score, so a
 * roster of only those has no lineup. The wizard, league creation and League Settings all check it here.
 */
export const ROSTER_NEEDS_STARTER = "Give the roster at least one starting spot. Bench and reserve spots never score.";
export function rosterStarterProblem(slots: RosterSlots | Record<string, number> | null | undefined, custom: readonly CustomSlot[] = []): string | null {
  return activeCount(slots as RosterSlots, custom) === 0 ? ROSTER_NEEDS_STARTER : null;
}
/** True when the commissioner has configured slots (any draftable slot > 0). */
export function hasSlots(slots: RosterSlots | null | undefined): boolean {
  return draftableCount(slots) > 0;
}

/** Validate a settings payload. Returns a message or null. */
export function validateRosterSlots(v: unknown, custom: readonly CustomSlot[] = []): string | null {
  if (v == null) return null;
  if (typeof v !== "object" || Array.isArray(v)) return "rosterSlots must be an object";
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (!(SLOT_KEYS as readonly string[]).includes(k)) return `rosterSlots.${k} is not a slot`;
    if (n != null && (!Number.isInteger(n) || (n as number) < 0 || (n as number) > MAX_PER_SLOT)) return `rosterSlots.${k} must be 0-${MAX_PER_SLOT}`;
  }
  const d = draftableCount(v as RosterSlots, custom);
  if (d > MAX_DRAFTABLE) return `Roster spots cap at ${MAX_DRAFTABLE} (you have ${d})`;
  return null;
}

/** Clamp and drop unknown keys. */
export function normalizeRosterSlots(v: unknown): RosterSlots {
  const out: RosterSlots = {};
  if (!v || typeof v !== "object") return out;
  for (const k of SLOT_KEYS) {
    const n = Number((v as Record<string, unknown>)[k]);
    if (Number.isFinite(n) && n > 0) out[k] = Math.min(MAX_PER_SLOT, Math.floor(n));
  }
  return out;
}

// ── Commissioner-defined slots ────────────────────────────────

/**
 * A starting slot the commissioner defines (settings.customSlots), e.g.
 * { key: "X1", label: "Corner OF", eligible: ["LF", "RF"], count: 1 }. A player
 * fits it when he fits any of the listed built-in starting slots, so "OF"
 * takes any outfielder and "UTIL" any hitter. It seats and scores like any
 * built-in starting slot.
 */
export interface CustomSlot { key: CustomSlotKey; label: string; eligible: SlotKey[]; count: number }
export const MAX_CUSTOM_SLOTS = 9;
export const CUSTOM_LABEL_MAX = 24;
export const isCustomSlotKey = (v: unknown): v is CustomSlotKey => /^X[1-9]$/.test(String(v ?? ""));
function customCount(custom: readonly CustomSlot[] | null | undefined): number {
  return (custom ?? []).reduce((s, c) => s + (c.count > 0 ? c.count : 0), 0);
}

/**
 * Why a settings.customSlots payload is wrong, or null. The problems a commissioner can make in the editor (W014) are
 * worded by the slot's place in the list and its label, never its internal key: "Give custom slot 2 a label.",
 * "Pick at least one position for Corner OF.", "Corner OF Count must be a whole number from 0 to 15.". The key,
 * duplicate and unknown-position messages are for hand-built payloads the editor cannot produce.
 */
export function validateCustomSlots(v: unknown): string | null {
  if (v == null) return null;
  if (!Array.isArray(v)) return "customSlots must be a list";
  if (v.length > MAX_CUSTOM_SLOTS) return `A league can define up to ${MAX_CUSTOM_SLOTS} custom slots`;
  const seen = new Set<string>();
  for (const [i, c] of (v as unknown[]).entries()) {
    if (!c || typeof c !== "object") return "Each custom slot must be an object";
    const key = fieldAt(c, "key");
    if (!isCustomSlotKey(key)) return `Custom slot keys run X1 to X9 (got ${String(key)})`;
    if (seen.has(key)) return `Custom slot ${key} is listed twice`;
    seen.add(key);
    const label = String(fieldAt(c, "label") ?? "").trim();
    if (!label) return `Give custom slot ${i + 1} a label.`;
    if (label.length > CUSTOM_LABEL_MAX) return `Custom slot labels run up to ${CUSTOM_LABEL_MAX} characters`;
    const eligible: unknown = fieldAt(c, "eligible");
    if (!Array.isArray(eligible) || eligible.length === 0) return `Pick at least one position for ${label}.`;
    for (const e of eligible as unknown[]) if (!(ACTIVE_SLOTS as readonly string[]).includes(String(e))) return `Custom slot ${key}: ${String(e)} is not a starting position`;
    // A missing count is refused too (wholeNumberProblem lets a missing value pass).
    const count = wholeNumberProblem(`${label} Count`, fieldAt(c, "count") ?? NaN, 0, MAX_PER_SLOT);
    if (count) return count;
  }
  return null;
}

/** Clean custom slots: valid keys once each, known positions only, counts clamped. Bad entries are dropped. */
export function normalizeCustomSlots(v: unknown): CustomSlot[] {
  if (!Array.isArray(v)) return [];
  const out: CustomSlot[] = [];
  const seen = new Set<string>();
  for (const c of v as unknown[]) {
    if (!c) continue;
    const key = fieldAt(c, "key");
    if (!isCustomSlotKey(key) || seen.has(key)) continue;
    const listed: unknown = fieldAt(c, "eligible");
    const list: string[] = (Array.isArray(listed) ? (listed as unknown[]) : []).map((e) => String(e));
    const eligible = Array.from(new Set(list.filter((e) => (ACTIVE_SLOTS as readonly string[]).includes(e)))) as SlotKey[];
    if (!eligible.length) continue;
    const label = String(fieldAt(c, "label") ?? "").trim().slice(0, CUSTOM_LABEL_MAX) || key;
    const n = Number(fieldAt(c, "count"));
    seen.add(key);
    out.push({ key, label, eligible, count: Number.isFinite(n) && n > 0 ? Math.min(MAX_PER_SLOT, Math.floor(n)) : 0 });
    if (out.length >= MAX_CUSTOM_SLOTS) break;
  }
  return out;
}

/** Display label for any slot key, custom ones included. */
export function slotLabel(key: string, custom: readonly CustomSlot[] = []): string {
  const c = custom.find((x) => x.key === key);
  if (c) return c.label;
  return (SLOT_LABELS as Record<string, string>)[key] ?? key;
}

/** L20: the short code a slot chip shows. The injured spots read IL and IL60 (MLB's term) while
 *  their stored keys stay IR and IR60; every other key shows as itself.
 */
const SLOT_CODES: Record<string, string> = { IR: "IL", IR60: "IL60" };
export function slotCode(key: string): string {
  return SLOT_CODES[key] ?? key;
}

/** Capacity of a slot: a custom slot's own count, else the configured count. */
export function capacityOf(slots: RosterSlots | null | undefined, key: SlotKey | string, custom: readonly CustomSlot[] = []): number {
  if (isCustomSlotKey(key)) return custom.find((c) => c.key === key)?.count ?? 0;
  return slotCount(slots, key);
}

const OF_ALIASES = new Set(["OF", "LF", "CF", "RF"]);
const PITCHER_SEATS = new Set<string>(BASEBALL_PITCHER_SLOTS);

/** A built-in pitcher seat: SP, RP or P. */
export const isPitcherSlot = (s: unknown): boolean => PITCHER_SEATS.has(String(s ?? ""));

export function isPitcherPos(positions: readonly string[]): boolean {
  return positions.some((p) => PITCHER_SEATS.has(String(p).toUpperCase()));
}
export function isHitterPos(positions: readonly string[]): boolean {
  return positions.some((p) => !PITCHER_SEATS.has(String(p).toUpperCase()));
}
/** A pitcher with no hitter position (a two-way player is not). Empty positions are not. */
export function isPitcherOnlyPos(positions: readonly string[]): boolean {
  return isPitcherPos(positions) && !isHitterPos(positions);
}

/** The built-in starting slots a hitter fills: every starting slot but SP, RP and P. */
export const HITTER_ACTIVE_SLOTS: SlotKey[] = ACTIVE_SLOTS.filter((k) => !PITCHER_SEATS.has(k));

/**
 * The league's custom slots that seat pitchers: every position the slot takes is SP, RP or P. Note: unlike setup.ts customSlotIsPitching, an empty eligible list counts
 * as pitching here (validateCustomSlots never saves one), kept as it was so the move changes no result.
 */
function pitchingCustomKeys(custom: readonly CustomSlot[]): Set<string> {
  return new Set(custom.filter((c) => c.eligible.every((e) => PITCHER_SEATS.has(e))).map((c) => c.key as string));
}

/** A pitcher seat: SP, RP, P, or one of the league's custom slots that seats pitchers only (pitchingCustomKeys). */
export function isPitcherSeat(slot: string | null | undefined, custom: readonly CustomSlot[] = []): boolean {
  const s = slot ?? null;
  return isPitcherSlot(s) || (!!s && pitchingCustomKeys(custom).has(s));
}

/**
 * Which side of the team-day page a row sits on: a pitcher seat (SP, RP, P or a pitching custom slot) is a pitcher,
 * a hitter seat (a built-in hitter slot or any other custom key) is a hitter, and an unseated row (bench, reserve,
 * no slot) goes by his positions: a pitcher only when he has no hitter position.
 */
export function rowIsPitcher(slot: string | null | undefined, positions: readonly string[], custom: readonly CustomSlot[] = []): boolean {
  const pitchingCustom = pitchingCustomKeys(custom);
  const s = slot ?? null;
  if (isPitcherSeat(s, custom)) return true;
  // /^X\d$/ (not isCustomSlotKey's X1-X9) as the route had it, so an X0 key still reads as a hitter seat.
  if (!!s && ((HITTER_ACTIVE_SLOTS as readonly string[]).includes(s) || (/^X\d$/.test(s) && !pitchingCustom.has(s)))) return false;
  return isPitcherOnlyPos(positions);
}

export interface SlotPlayer {
  id: string;
  positions: readonly string[];
  /** Persisted parking: "IR" | "IR60" | "MiLB" | "NA" | "TAXI" | a starting slot (anything else = auto). */
  parked?: string | null;
  onIl?: boolean;
  /** Fits a 60-day IL spot: on the MLB 60-day IL (rules.ilQualifiesForSlot), grace included. */
  onIl60?: boolean;
  prospect?: boolean;
  /** In the minors right now without rookie status: fits the MiLB spot, shown with a purple M. */
  inMinors?: boolean;
  /** Off an active MLB roster (in the minors, unsigned, a free agent): fits the NA spot. */
  notActive?: boolean;
  /** Meets the league's taxi rule (rookie status, age limit): fits the TAXI spot. */
  taxiOk?: boolean;
}

/** LF / CF / RF slots, counted or inside a custom slot: the league earns those spots from games at each. */
export function hasSplitOutfieldSlots(slots: Record<string, number> | null | undefined, custom: readonly CustomSlot[] = []): boolean {
  const split = (k: string) => k === "LF" || k === "CF" || k === "RF";
  return Object.entries(slots ?? {}).some(([k, n]) => split(k) && Number(n) > 0) || custom.some((c) => c.count > 0 && c.eligible.some((e) => split(e)));
}

type EligInput = Pick<SlotPlayer, "positions" | "onIl" | "onIl60" | "prospect" | "inMinors" | "notActive" | "taxiOk">;

/** Can this player occupy this slot? Parking slots check the flag, not position. Custom slots need their definitions. */
export function slotEligible(p: EligInput, slot: SlotKey | string, custom: readonly CustomSlot[] = []): boolean {
  const pos = p.positions.map((x) => String(x).toUpperCase());
  switch (slot) {
    case "C": case "1B": case "2B": case "3B": case "SS": return pos.includes(slot);
    case "CI": return pos.includes("1B") || pos.includes("3B");
    case "MI": return pos.includes("2B") || pos.includes("SS");
    case "IF": return pos.includes("1B") || pos.includes("2B") || pos.includes("3B") || pos.includes("SS");
    // Players earn LF / CF / RF from games at that spot when the league has those slots (positionEligibility.leaguePositions).
    case "LF": case "CF": case "RF": return pos.includes(slot);
    case "OF": return pos.some((x) => OF_ALIASES.has(x));
    case "DH": case "UTIL": return isHitterPos(pos);
    case "SP": return pos.includes("SP") || pos.includes("P");
    case "RP": return pos.includes("RP") || pos.includes("P");
    case "P": return isPitcherPos(pos);
    case "BN": return true;
    case "IR": return !!p.onIl;
    case "IR60": return !!p.onIl60;
    case "MiLB": return !!p.prospect || !!p.inMinors;
    case "NA": return !!p.notActive;
    case "TAXI": return !!p.taxiOk;
    // The Reserve spot has no rule: anyone fits.
    case "RES": return true;
  }
  const c = isCustomSlotKey(slot) ? custom.find((x) => x.key === slot) : undefined;
  return !!c && c.eligible.some((e) => !isCustomSlotKey(e) && slotEligible(p, e));
}

/**
 * Maximum bipartite matching (Kuhn), players x slot instances: the instance index each player gets, or null.
 * Players are tried in `order` (default: fewest options first, so a C-only player claims the C slot before a C/1B
 * does). A player whose search fails moves nobody, so a player tried earlier is never unseated by a later one: tried
 * in value order, the seated set is the most valuable set that can all start at once (best ball, rules.bestBallLineup;
 * exact because a player is worth the same in any seat). `freeFirst` takes an open fitting instance before moving
 * anyone, so each player keeps the first instance in `inst` order he fits when nothing forces a move. `initial` seats
 * players in the instances given before the search (one each, where he fits and is allowed), so a player keeps the
 * instance he holds unless seating a later player needs it; a seated player is never unseated, only moved.
 */
export function matchSeats(players: readonly EligInput[], inst: readonly string[], custom: readonly CustomSlot[], opts: { order?: readonly number[]; freeFirst?: boolean; allow?: (player: number, slot: string) => boolean; initial?: readonly (number | null)[]; admit?: (player: number) => boolean; onSeat?: (player: number) => void } = {}): (number | null)[] {
  // Eligibility once per player per slot key, not per instance. `allow` narrows a player to some of the seats he fits.
  const adj = players.map((p, i) => {
    const fit = new Map<string, boolean>();
    const ok = (s: string) => { let v = fit.get(s); if (v === undefined) { v = slotEligible(p, s, custom) && (opts.allow?.(i, s) ?? true); fit.set(s, v); } return v; };
    return inst.map((s, j) => (ok(s) ? j : -1)).filter((j) => j >= 0);
  });
  const order = opts.order ?? players.map((_, i) => i).sort((a, b) => adj[a].length - adj[b].length || a - b);
  const slotOf: (number | null)[] = players.map(() => null);
  const playerAt: (number | null)[] = inst.map(() => null);
  const tryPlace = (i: number, seen: Set<number>): boolean => {
    if (opts.freeFirst) {
      for (const j of adj[i]) if (playerAt[j] == null) { playerAt[j] = i; slotOf[i] = j; return true; }
    }
    for (const j of adj[i]) {
      if (seen.has(j)) continue;
      seen.add(j);
      const cur = playerAt[j];
      if (cur == null || tryPlace(cur, seen)) { playerAt[j] = i; slotOf[i] = j; return true; }
    }
    return false;
  };
  let filled = 0;
  opts.initial?.forEach((j, i) => {
    if (j == null || i >= players.length || playerAt[j] != null || !adj[i].includes(j)) return;
    playerAt[j] = i; slotOf[i] = j; filled++;
  });
  for (const i of order) {
    // Every instance taken: nobody else can be seated.
    if (filled === inst.length) break;
    if (slotOf[i] != null) continue;
    // `admit` (the seating's Active Roster Cap budget, Dec 5 2026): a player it turns away stays unseated. A search only
    // ever adds the one player tried (the rest are moved, never unseated), so the budget is checked per player.
    if (opts.admit && !opts.admit(i)) continue;
    if (tryPlace(i, new Set())) { filled++; opts.onSeat?.(i); }
  }
  return slotOf;
}

export const isSlotKey = (v: unknown): v is SlotKey => (SLOT_KEYS as readonly string[]).includes(String(v));
/** A built-in slot, or one of the league's custom slots. */
export const isSeatKey = (v: unknown, custom: readonly CustomSlot[] = []): v is SlotKey => isSlotKey(v) || (isCustomSlotKey(v) && custom.some((c) => c.key === v));
/** Starting slots in seating order: the built-ins, then the league's custom slots. */
export function activeKeys(custom: readonly CustomSlot[] = []): SlotKey[] {
  return [...ACTIVE_SLOTS, ...custom.filter((c) => c.count > 0).map((c) => c.key)];
}
/** Does a player in this seat score? Built-in or custom starting slots only; bench and reserve spots never do. */
export function isScoringSlot(s: unknown, custom: readonly CustomSlot[] = []): boolean {
  const k = String(s ?? "");
  return (ACTIVE_SLOTS as readonly string[]).includes(k) || (isCustomSlotKey(k) && custom.some((c) => c.key === k));
}

/**
 * Did a lineup change who scores? True when the set of players in scoring seats differs between two seatings
 * (player id -> seat). Moving a starter from one starting slot to another (OF to UTIL) changes nobody who scores, so
 * it is false; a bench or reserve player into a starting seat, or a starter out of one, is true. The Grand Prize
 * counts a lineup move only when this holds.
 */
export function scoringStartersChanged(before: Readonly<Record<string, string | null | undefined>>, after: Readonly<Record<string, string | null | undefined>>, custom: readonly CustomSlot[] = []): boolean {
  const starters = (seat: Readonly<Record<string, string | null | undefined>>) => new Set(Object.keys(seat).filter((id) => isScoringSlot(seat[id], custom)));
  const a = starters(before);
  const b = starters(after);
  if (a.size !== b.size) return true;
  for (const id of Array.from(a)) if (!b.has(id)) return true;
  return false;
}

/**
 * Roster rows in the one order every seating reads them: by player id (replay F10, Oct 2026). assignSlots seats the
 * earlier of two equally fitting players, and rows straight from the database come back in no set order, so the
 * same roster seated a different pitcher from one read to the next. Plain code-unit order, never the database's
 * collation, so every reader sorts alike.
 */
export function inSeatOrder<T extends { playerId: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0));
}

export interface Assignment {
  /** playerId -> slot. Bench is elastic: it always holds whoever is left. */
  slotOf: Record<string, SlotKey>;
  /** Slots still open, by key (BN = configured minimum minus benched). */
  open: Partial<Record<SlotKey, number>>;
}

/**
 * Seat a roster. A player's persisted `parked` slot wins when
 * it is a real slot they are eligible for and there is room, so lineup
 * moves stick: a manager who benches someone stays benched, a manager who
 * starts someone at UTIL stays at UTIL. Everyone else is matched into the
 * open active slots (fewest-eligible first; custom slots after the
 * built-ins), and whoever is left sits on the bench, which grows as needed.
 * Deterministic for the same input. Among equally fitting players the earlier
 * one in `players` wins, so a roster read from the database goes through
 * inSeatOrder first (auto-start puts the players it prefers first on purpose).
 * `budget`: the Active Roster Cap the automatic seating must hold in a league that counts the Bench as
 * reserve. The players the manager placed keep their seats; the rest are seated only while the active roster's salary
 * stays under the cap, so a seat goes to the next player who fits it, or stays empty.
 */
export function assignSlots(players: SlotPlayer[], slots: RosterSlots, custom: readonly CustomSlot[] = [], budget?: SeatBudget | null): Assignment {
  const slotOf: Record<string, SlotKey> = {};
  const used: Partial<Record<SlotKey, number>> = {};
  const bump = (k: SlotKey) => { used[k] = (used[k] ?? 0) + 1; };
  const rest: SlotPlayer[] = [];
  for (const p of players) {
    const park = isSeatKey(p.parked, custom) ? p.parked : null;
    if (park === "BN") { slotOf[p.id] = "BN"; bump("BN"); continue; }
    if (park && slotEligible(p, park, custom) && (used[park] ?? 0) < capacityOf(slots, park, custom)) { slotOf[p.id] = park; bump(park); continue; }
    // A player parked in a reserve spot past its count (the commissioner cut the spots) stays
    // there as an extra. Matched into an open starting slot he would score while counting nothing against the limit.
    if (park && isReserveSlot(park) && slotEligible(p, park, custom)) { slotOf[p.id] = park; bump(park); continue; }
    rest.push(p);
  }
  // Only the instances nobody explicitly holds are open to auto-seating.
  const inst: SlotKey[] = [];
  for (const k of activeKeys(custom)) for (let i = 0; i < capacityOf(slots, k, custom) - (used[k] ?? 0); i++) inst.push(k);
  let spent = budget ? players.filter((p) => slotOf[p.id] && !countsAsReserve(slotOf[p.id], budget.reserve)).reduce((a, p) => a + budget.salaryOf(p.id), 0) : 0;
  const m = matchSeats(rest, inst, custom, budget ? { admit: (i) => spent + budget.salaryOf(rest[i].id) <= budget.cap + 1e-9, onSeat: (i) => { spent += budget.salaryOf(rest[i].id); } } : {});
  rest.forEach((p, i) => {
    const j = m[i];
    if (j != null) { slotOf[p.id] = inst[j]; bump(inst[j]); }
    else { slotOf[p.id] = "BN"; bump("BN"); }
  });
  const open: Partial<Record<SlotKey, number>> = {};
  for (const k of [...SLOT_KEYS, ...custom.map((c) => c.key)]) { const o = capacityOf(slots, k, custom) - (used[k] ?? 0); if (o > 0) open[k] = o; }
  return { slotOf, open };
}

/**
 * assignSlots with some seats fixed: each id in `keep` holds
 * exactly that slot, whether or not he is in `players` (a locked player traded or dropped mid-day still fills
 * the seat he played from), and uses up one of its instances. Everyone else is seated around them as
 * assignSlots seats them. With an empty `keep` this is assignSlots.
 */
export function assignSlotsKeeping(players: SlotPlayer[], slots: RosterSlots, custom: readonly CustomSlot[], keep: Readonly<Record<string, string>>, budget?: SeatBudget | null): Assignment {
  const kept = Object.entries(keep);
  if (kept.length === 0) return assignSlots(players, slots, custom, budget);
  const used: Record<string, number> = {};
  for (const [, slot] of kept) used[slot] = (used[slot] ?? 0) + 1;
  const left: RosterSlots = {};
  for (const k of SLOT_KEYS) { const n = slotCount(slots, k) - (used[k] ?? 0); if (n > 0) left[k] = n; }
  const leftCustom = custom.map((c) => ({ ...c, count: Math.max(0, c.count - (used[c.key] ?? 0)) }));
  // A kept player's salary is on the active roster already where his seat counts there.
  const keptBudget = budget ? { ...budget, cap: budget.cap - kept.filter(([, slot]) => !countsAsReserve(slot, budget.reserve)).reduce((a, [id]) => a + budget.salaryOf(id), 0) } : null;
  const rest = assignSlots(players.filter((p) => !(p.id in keep)), left, leftCustom, keptBudget);
  return { slotOf: { ...rest.slotOf, ...(Object.fromEntries(kept) as Record<string, SlotKey>) }, open: rest.open };
}

/** Why a player cannot sit in a slot, or null when they can. */
export function ineligibleReason(p: EligInput, slot: SlotKey | string, custom: readonly CustomSlot[] = []): string | null {
  if (slotEligible(p, slot, custom)) return null;
  if (slot === "IR") return "Only players on the injured list can go to IR";
  if (slot === "IR60") return "Only players on the 60-day injured list can go to a 60-day IL spot";
  if (slot === "MiLB") return "Only prospects and players in the minors can sit in a minors spot";
  if (slot === "NA") return "Only players who fit the league's NA rule can sit in a not-active spot";
  if (slot === "TAXI") return "Only players who meet the league's taxi rule can sit on the taxi squad";
  const pos = p.positions.map((x) => String(x).toUpperCase()).join("/") || "that player";
  const c = custom.find((x) => x.key === slot);
  if (c) return `${pos} is not eligible at ${c.label} (${c.eligible.join(", ")})`;
  return `${pos} is not eligible at ${slot}`;
}

export interface MovePlan {
  error?: string;
  /** playerId -> new persisted slot (null = back to automatic seating). */
  parked: Record<string, SlotKey | null>;
  /** A swap whose displaced player does not fit the mover's seat: why not (ineligibleReason). He goes to automatic seating instead. */
  swapMiss?: string;
}

/**
 * Plan a lineup move: put `playerId` into `target`. Bench always has room.
 * A starting / reserve slot must have capacity after the players who
 * explicitly hold it. Dropping onto a specific occupant (`displaceId`, on the
 * bench too) is a swap: the occupant takes the mover's seat when he fits it,
 * so a swap reads the same from either side and a reserve player swapped with
 * an active one keeps the active count (Cleveland Rocks, Dec 5-6 2026). One
 * who does not fit it goes back to automatic seating (a starting slot's) or
 * stays where he is (the bench's), and `swapMiss` says why. Pure; the route
 * persists the result.
 */
export function planMove(players: SlotPlayer[], slots: RosterSlots, playerId: string, target: SlotKey, displaceId?: string | null, custom: readonly CustomSlot[] = []): MovePlan {
  const p = players.find((x) => x.id === playerId);
  if (!p) return { error: "That player is not on this roster", parked: {} };
  const why = ineligibleReason(p, target, custom);
  if (why) return { error: why, parked: {} };
  const parked: Record<string, SlotKey | null> = {};
  // The mover's seat, which a swapped player takes: the seat he holds by choice (the route pins every player to his).
  const from = isSeatKey(p.parked, custom) && p.parked !== target ? p.parked : null;
  let swapMiss: string | undefined;
  const swapIn = (d: SlotPlayer, otherwise: () => void) => {
    const miss = from ? ineligibleReason(d, from, custom) : null;
    if (from && !miss) { parked[d.id] = from; return; }
    if (miss) swapMiss = miss;
    otherwise();
  };
  if (target !== "BN") {
    const cap = capacityOf(slots, target, custom);
    const name = isCustomSlotKey(target) ? slotLabel(target, custom) : target;
    if (cap === 0) return { error: `This league has no ${name} spots`, parked: {} };
    let holders = players.filter((o) => o.id !== playerId && o.parked === target && slotEligible(o, target, custom));
    const d = displaceId ? holders.find((h) => h.id === displaceId) : undefined;
    if (d) { swapIn(d, () => { parked[d.id] = null; }); holders = holders.filter((h) => h.id !== d.id); }
    if (holders.length >= cap) return { error: `${name} is full. Bench someone first.`, parked: {} };
  } else {
    const d = displaceId && displaceId !== playerId ? players.find((o) => o.id === displaceId && o.parked === "BN") : undefined;
    if (d) swapIn(d, () => {});
  }
  parked[playerId] = target;
  return swapMiss ? { parked, swapMiss } : { parked };
}

/**
 * Pin the roster to the seats it shows today. Auto-seated players
 * and players bumped by an over-full slot carry no explicit seat, so a move
 * elsewhere could reshuffle them through the matching and trip the lineup
 * lock on a player nobody touched. Every player gets today's seat as their
 * park, and the locked ones go first so they claim their seat before anyone.
 */
export function pinSeats<T extends SlotPlayer>(players: T[], slots: RosterSlots, lockedFirst: ReadonlySet<string> = new Set(), custom: readonly CustomSlot[] = [], budget?: SeatBudget | null): T[] {
  const current = assignSlots(players, slots, custom, budget).slotOf;
  const pinned = players.map((p) => ({ ...p, parked: current[p.id] ?? p.parked ?? null }));
  return [...pinned.filter((p) => lockedFirst.has(p.id)), ...pinned.filter((p) => !lockedFirst.has(p.id))];
}

/** Display order for a roster grouped by slot. Custom slots sit with the starters, right after P. */
export const SLOT_ORDER: SlotKey[] = [...SLOT_KEYS];
export function slotRank(k: SlotKey | string): number {
  if (isCustomSlotKey(k)) return SLOT_ORDER.indexOf("P") + 0.1 * Number(String(k).slice(1));
  const i = SLOT_ORDER.indexOf(k as SlotKey); return i < 0 ? 99 : i;
}

/**
 * Reserve spots under every key the platform has used (hardening plan 0.5):
 * fun-league rows say il and minors, dynasty rows say IR and MiLB, roster
 * configs say IL. Count and scoring filters go through these, never a bare key.
 * NA and TAXI are reserve spots too: held, never scored.
 * The 60-day IL spot is IR60 in the slot vocabulary, IL60 in league settings and il60 on dynasty rows.
 * isIlSlot is true for either injured-list spot; isIl60Slot for the 60-day one only; reserveFamily keeps them apart
 * where a count or a capacity must.
 */
export const IL_SLOT_KEYS = ["IR", "IL", "il"] as const;
export const IL60_SLOT_KEYS = ["IR60", "IL60", "il60"] as const;
export const MINORS_SLOT_KEYS = ["MiLB", "minors"] as const;
export const NA_SLOT_KEYS = ["NA"] as const;
export const TAXI_SLOT_KEYS = ["TAXI", "taxi"] as const;
/** The Reserve spot: RES in every vocabulary (slot keys, settings and roster rows alike). */
export const RES_SLOT_KEYS = ["RES"] as const;
export const isIl60Slot = (s: unknown): boolean => (IL60_SLOT_KEYS as readonly string[]).includes(String(s ?? ""));
/** Any injured-list spot, the regular one or the 60-day one. */
export const isIlSlot = (s: unknown): boolean => (IL_SLOT_KEYS as readonly string[]).includes(String(s ?? "")) || isIl60Slot(s);
export const isMinorsSlot = (s: unknown): boolean => (MINORS_SLOT_KEYS as readonly string[]).includes(String(s ?? ""));
export const isNaSlot = (s: unknown): boolean => (NA_SLOT_KEYS as readonly string[]).includes(String(s ?? ""));
export const isTaxiSlot = (s: unknown): boolean => (TAXI_SLOT_KEYS as readonly string[]).includes(String(s ?? ""));
export const isResSlot = (s: unknown): boolean => (RES_SLOT_KEYS as readonly string[]).includes(String(s ?? ""));
/** A reserve spot: IL, 60-Day IL, Minors, NA, Taxi or Reserve. Never scores. Whether it counts on the active roster is the league's choice (countsAsReserve). */
export const isReserveSlot = (s: unknown): boolean => isIlSlot(s) || isMinorsSlot(s) || isNaSlot(s) || isTaxiSlot(s) || isResSlot(s);
/** Bench or a reserve spot: never scores. */
export function isNonScoringSlot(s: unknown): boolean {
  const k = String(s ?? "");
  return k === "BN" || k === "bench" || isReserveSlot(k);
}

// ── The Reserve Roster ─────────────────────────────────────

/**
 * Each non-scoring spot type a league can count as its Reserve Roster, by its slot key: Bench, IL, 60-Day IL, Minors,
 * NA, Taxi and Reserve. Every spot that scores (C, 1B, OF, SP, UTIL, a custom slot and so on) is always on the active
 * roster, since a player there plays; a custom slot always scores, so there is no custom spot to offer here.
 */
export const RESERVE_ROSTER_KINDS = ["BN", "IR", "IR60", "MiLB", "NA", "TAXI", "RES"] as const;
export type ReserveRosterKind = (typeof RESERVE_ROSTER_KINDS)[number];
/** Labels for Counts As Reserve Roster, in the order it lists them. */
export const RESERVE_ROSTER_LABELS: Record<ReserveRosterKind, string> = { BN: "Bench", IR: "IL", IR60: "60-Day IL", MiLB: "Minors", NA: "NA", TAXI: "Taxi", RES: "Reserve" };
/**
 * Today's rule, and every league's that never chose: the reserve spots make up the Reserve Roster and the Bench is
 * active. Lineups are seated automatically each day, so a bench that sat off the active roster would let the seating
 * move salary onto it; a league that counts the Bench as reserve gets a seating that holds its Active Roster Cap.
 */
export const DEFAULT_RESERVE_ROSTER: readonly ReserveRosterKind[] = ["IR", "IR60", "MiLB", "NA", "TAXI", "RES"];
export type ReserveRoster = readonly ReserveRosterKind[];

/**
 * A dynasty league's active roster size from its settings (settings.roster.slots, setup keys): every spot but the
 * reserve spots it counts as reserve (Counts As Reserve Roster; the Bench always counts, being where the active roster
 * waits), plus its custom starting slots. The one copy of the sum: legality.rosterLimitOf and the roster route read it,
 * and rules.rosterLimitFor sizes it by phase. 0 for a league with no roster shape.
 */
export function settingsActiveSpots(settings: unknown): number {
  const slots = spreadOf(fieldAt(settings, "roster", "slots"));
  if (!Object.keys(slots).length) return 0;
  const reserve = reserveRosterOf(settings);
  const custom = normalizeCustomSlots(fieldAt(settings, "roster", "customSlots") ?? fieldAt(settings, "customSlots"));
  return Object.entries(slots).filter(([k]) => !(isReserveSlot(k) && countsAsReserve(k, reserve))).reduce((a, [, n]) => a + (Number(n) || 0), 0) + custom.reduce((a, c) => a + c.count, 0);
}

/** The rule in one sentence, for the commissioner's steps and the help. */
export const RESERVE_ROSTER_RULE = "Players in spots that count as reserve don't count toward the Active Roster or the Active Roster Cap.";

export const isReserveRosterKind = (v: unknown): v is ReserveRosterKind => (RESERVE_ROSTER_KINDS as readonly string[]).includes(String(v));

/**
 * The spot types a league counts as its Reserve Roster (settings.roster.reserveRoster), in RESERVE_ROSTER_KINDS order.
 * A league that never chose reads DEFAULT_RESERVE_ROSTER, so it reads exactly as it did before the choice existed.
 */
export function reserveRosterOf(settings: unknown): ReserveRoster {
  const v: unknown = fieldAt(settings, "roster", "reserveRoster");
  if (!Array.isArray(v)) return DEFAULT_RESERVE_ROSTER;
  const picked = new Set((v as unknown[]).map(String));
  return RESERVE_ROSTER_KINDS.filter((k) => picked.has(k));
}

/** Is this the default Reserve Roster? Then nothing reads differently from before the choice. */
export function isDefaultReserveRoster(r: ReserveRoster): boolean {
  return r.length === DEFAULT_RESERVE_ROSTER.length && DEFAULT_RESERVE_ROSTER.every((k) => r.includes(k));
}

/** Why a settings.roster.reserveRoster payload is wrong, or null. */
export function validateReserveRoster(v: unknown): string | null {
  if (v == null) return null;
  if (!Array.isArray(v)) return "Counts As Reserve Roster must be a list of spot types.";
  for (const k of v) if (!isReserveRosterKind(k)) return `${String(k)} is not a spot type that can count as reserve.`;
  return null;
}

/** A Bench seat in any vocabulary: BN, a dynasty row's bench, the fun move's auto, or no seat at all. */
export const isBenchSeat = (s: unknown): boolean => s == null || s === "" || s === "BN" || s === "bench" || s === "auto";

/** The Reserve Roster spot type a seat or row slot belongs to, in any vocabulary, or null for a spot that scores. */
export function reserveRosterKindOf(slot: unknown): ReserveRosterKind | null {
  if (isBenchSeat(slot)) return "BN";
  if (isIl60Slot(slot)) return "IR60";
  if (isIlSlot(slot)) return "IR";
  if (isMinorsSlot(slot)) return "MiLB";
  if (isNaSlot(slot)) return "NA";
  if (isTaxiSlot(slot)) return "TAXI";
  if (isResSlot(slot)) return "RES";
  return null;
}

/**
 * The one rule for "is this spot on the league's Reserve Roster": a player there counts toward neither
 * the active count, the active limit nor the Active Roster Cap. A spot that scores never is. `reserve` is the league's
 * reserveRosterOf; left out, today's rule (every reserve spot, never the Bench), which is exactly isReserveSlot.
 */
export function countsAsReserve(slot: unknown, reserve: ReserveRoster = DEFAULT_RESERVE_ROSTER): boolean {
  const k = reserveRosterKindOf(slot);
  return !!k && reserve.includes(k);
}

/** The league counts the Bench as reserve: the active roster is the lineup (plus any reserve spot it left active). */
export const benchIsReserve = (reserve: ReserveRoster): boolean => reserve.includes("BN");

/**
 * Roster rows held against the roster limit (the count dynastyMoves.activeCountOf and the legality sweep compare with
 * the ceiling): every row but those in a reserve spot the league counts as reserve. A reserve spot left active counts
 * here, and its spots are added to the ceiling (reserveSpotsLeftActive). The Bench always counts here, even where it
 * counts as reserve: it is the one spot with no count of its own (it holds whoever the lineup leaves), so the limit is
 * what bounds it. With the Bench as reserve the limit is then the lineup plus the bench, the same total.
 */
export function rowsHeldAgainstLimit<T extends { slot: string | null }>(rows: readonly T[], reserve: ReserveRoster = DEFAULT_RESERVE_ROSTER): T[] {
  return rows.filter((r) => !(isReserveSlot(r.slot) && countsAsReserve(r.slot, reserve)));
}

/**
 * The spots of the reserve spot types the league left active (unchecked under Counts As Reserve Roster): they join the
 * roster limit, since the players in them count there. 0 for the default.
 */
export function reserveSpotsLeftActive(slots: RosterSlots | null | undefined, reserve: ReserveRoster = DEFAULT_RESERVE_ROSTER): number {
  return RESERVE_SLOTS.filter((k) => !countsAsReserve(k, reserve)).reduce((a, k) => a + slotCount(slots, k), 0);
}

/**
 * The Active Roster's size (the roster page's "Active Roster 23/23"): every spot that scores, plus every non-scoring
 * spot the league left active (the Bench, by default). Custom starting slots count.
 */
export function activeRosterSpots(slots: RosterSlots | null | undefined, custom: readonly CustomSlot[] = [], reserve: ReserveRoster = DEFAULT_RESERVE_ROSTER): number {
  return activeCount(slots, custom) + RESERVE_ROSTER_KINDS.filter((k) => !reserve.includes(k)).reduce((a, k) => a + slotCount(slots, k), 0);
}

/**
 * A cap on the salary the automatic seating may put on the active roster: in a league that counts the
 * Bench as reserve and holds a hard Active Roster Cap, a player seated into the lineup joins the active roster, so the
 * seating never seats one whose salary would break the cap. `cap` the Active Roster Cap, `salaryOf` each player's
 * salary against it, `reserve` the league's Reserve Roster (which seats count).
 */
export interface SeatBudget { cap: number; salaryOf: (playerId: string) => number; reserve: ReserveRoster }

/**
 * Does a move from one seat to another need the hard cap's move check (capEnforcement.capMoveProblem)? Into or out of a
 * reserve spot (the IL relief and the Minors share change the team cap), or across the line between the league's active
 * and reserve rosters (the Active Roster Cap): with the Bench counted as reserve, a bench player into the lineup.
 */
export function capMoveMatters(from: unknown, to: unknown, reserve: ReserveRoster = DEFAULT_RESERVE_ROSTER): boolean {
  return isReserveSlot(from) || isReserveSlot(to) || countsAsReserve(from, reserve) !== countsAsReserve(to, reserve);
}

/** Open Reserve spots on a team (RES spots less the rows in them), or 0 where the league counts the Reserve spot as active. */
export function openReserveSpots(slots: RosterSlots | null | undefined, rows: readonly { slot: string | null }[], reserve: ReserveRoster = DEFAULT_RESERVE_ROSTER): number {
  if (!countsAsReserve("RES", reserve)) return 0;
  return Math.max(0, slotCount(slots, "RES") - rows.filter((r) => isResSlot(r.slot)).length);
}

/** Open Minors spots on a team (MiLB spots less the rows in them), or 0 where the league counts the Minors as active. */
export function openMinorsSpots(slots: RosterSlots | null | undefined, rows: readonly { slot: string | null }[], reserve: ReserveRoster = DEFAULT_RESERVE_ROSTER): number {
  if (!countsAsReserve("MiLB", reserve)) return 0;
  return Math.max(0, slotCount(slots, "MiLB") - rows.filter((r) => isMinorsSlot(r.slot)).length);
}

/** Where an add's row can land. */
export type AddLanding = "bench" | "minors" | "RES";

/**
 * Where an added player lands, as a dynasty row stores it: an open Minors spot when he fits the league's Minors rule
 *, else the bench, else an open Reserve spot when the bench cannot take
 * him: the roster limit is reached (`limitFull`), or his salary does not fit under the Active Roster Cap (`activeFits`
 * false) while it fits the team cap. With no spot open the answer is the bench, and the add's own checks refuse it.
 */
export function addLandingSlot(o: { slots: RosterSlots | null | undefined; rows: readonly { slot: string | null }[]; reserve?: ReserveRoster; limitFull: boolean; activeFits: boolean; minorsOk?: boolean }): AddLanding {
  if (o.minorsOk && openMinorsSpots(o.slots, o.rows, o.reserve) > 0) return "minors";
  if (!o.limitFull && o.activeFits) return "bench";
  return openReserveSpots(o.slots, o.rows, o.reserve) > 0 ? "RES" : "bench";
}
