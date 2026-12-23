/**
 * Reserve spot rule for the IL, MiLB, NA and TAXI spots.
 *
 *   In:  a player moves into a reserve spot only when he qualifies right now
 *        and the team has an open spot of that kind. A count of 0 means the
 *        league has none. Players already parked over the count stay where
 *        they are, but they fill the spots, so nobody new joins them.
 *   Out: a parked player who stops qualifying (healthy, graduated, no longer
 *        fitting the NA or taxi rule) has a grace period. After it
 *        the league's enforcement for that problem applies; the default is
 *        Block Moves: no adds, drops, trades or claims until he leaves the
 *        spot. Lineup moves stay open, and so does dropping him, or dropping
 *        another player when the roster has no room to activate him.
 *
 * Pure: the server works out who has lapsed (server/hosted/legality.ts), the
 * client shows the banner, and both read the words here.
 */
import { isIlSlot, isIl60Slot, isMinorsSlot, isNaSlot, isTaxiSlot, isResSlot, IL_SLOT_KEYS, IL60_SLOT_KEYS, ACTIVE_SLOTS, normalizeCustomSlots, ineligibleReason, type SlotPlayer } from "./rosterSlots";
import type { LeagueRules } from "./rules";
import { andList } from "../words";
import { fieldAt, spreadOf } from "./jsonRead";

export const RESERVE_KINDS = ["il_healthy", "minors_graduated", "na_ineligible", "taxi_ineligible"] as const;
export type ReserveKind = (typeof RESERVE_KINDS)[number];
export const isReserveKind = (k: unknown): k is ReserveKind => (RESERVE_KINDS as readonly string[]).includes(String(k));

/** The spot and the reason, for the banner and the refusal. The reasons are the Sep 26 2026 rules; reserveWhy picks by mode. */
export const RESERVE_WORDS: Record<ReserveKind, { spot: string; why: string }> = {
  il_healthy: { spot: "the IL spot", why: "he is healthy" },
  minors_graduated: { spot: "the minors spot", why: "he has graduated" },
  na_ineligible: { spot: "the NA spot", why: "he is back on an active MLB roster" },
  taxi_ineligible: { spot: "the taxi spot", why: "he no longer meets the taxi rule" },
};
/** The 60-day IL spot lapses under il_healthy too, but he may still be hurt: activated, or moved to a shorter stint. */
const IL60_WORDS = { spot: "the 60-day IL spot", why: "he is off the 60-day IL" };

/** The words for a lapse, by its kind and, for the IL, which IL spot he sits in. */
export function reserveWords(kind: ReserveKind, slot?: string | null): { spot: string; why: string } {
  return kind === "il_healthy" && isIl60Slot(slot) ? IL60_WORDS : RESERVE_WORDS[kind];
}

/** The reasons under the Oct 6 2026 rules: NA holds a non-IL inactive list, taxi a called-up rookie. */
export const RESERVE_WHY_NEW_RULES = {
  na_ineligible: "he is off the inactive list",
  taxi_ineligible: "he is no longer a rookie on the active MLB roster",
} as const;

/** Why a parked player no longer fits his spot, in the words of the league's rule for it. */
export function reserveWhy(kind: ReserveKind, rules: LeagueRules): string {
  if (kind === "na_ineligible" && rules.roster.na.fits === "inactive_list") return RESERVE_WHY_NEW_RULES.na_ineligible;
  if (kind === "taxi_ineligible" && rules.roster.taxi.fits === "called_up_rookie") return RESERVE_WHY_NEW_RULES.taxi_ineligible;
  return RESERVE_WORDS[kind].why;
}

/** Which problem a parked player's slot can have. Either IL spot (regular or 60-day) is il_healthy. */
export function reserveKindOfSlot(slot: unknown): ReserveKind | null {
  if (isIlSlot(slot)) return "il_healthy";
  if (isMinorsSlot(slot)) return "minors_graduated";
  if (isNaSlot(slot)) return "na_ineligible";
  if (isTaxiSlot(slot)) return "taxi_ineligible";
  return null;
}

/**
 * Lock Players in Minors Slots: a player in a minors spot cannot be moved out by his manager until he
 * graduates, which means he no longer fits the spot or is past the league's limits (rules.ts minorsPastLimits). From then
 * on he is free, through his grace days too, so the reserve spot rule can always be satisfied. Dropping him and trading
 * him are not moves out of the spot and stay open. Null status (the status read failed) never holds a player, so an
 * outage cannot trap a team. server/hosted/minorsLock.ts adds what status cannot see.
 */
export function minorsLockHolds(rules: LeagueRules, s: { minorsOk?: boolean; minorsPast?: boolean } | null | undefined): boolean {
  return rules.roster.minors.locked === true && !!s?.minorsOk && !s.minorsPast;
}

/** The refusal a locked player's move gets. */
export const minorsLockMessage = (name: string | null | undefined): string => `${name ?? "That player"} is locked in his minors spot until he graduates. You can still drop or trade him.`;

/** Grace days for a kind: the IL has its own; MiLB, NA and TAXI share the minors one. */
export function reserveGraceDays(rules: LeagueRules, kind: ReserveKind): number {
  return kind === "il_healthy" ? rules.roster.il.graceDays : rules.roster.minors.graceDays;
}

/** A parked player who no longer qualifies for his spot. */
export interface ReserveLapse {
  franchiseId: string;
  playerId: string;
  name: string | null;
  kind: ReserveKind;
  slot: string;
  /** The day he stopped qualifying (or was first seen that way). */
  since: string;
  /** The day grace runs out and enforcement starts: `since` plus the grace days. */
  deadline: string;
  /** Grace is over. */
  due: boolean;
  /** The active roster has room to take him back without a drop. */
  room: boolean;
  /** Why he no longer fits, by the league's rule (reserveWhy). Older payloads lack it; the Sep 26 words stand in. */
  why?: string;
}

/** Where the sweep remembers when a MiLB, NA or TAXI player stopped qualifying (settings.legality.lapses). */
export const lapseKey = (franchiseId: string, playerId: string, kind: ReserveKind) => `${franchiseId}:${playerId}:${kind}`;

/** "Move Juan Soto out of the IL spot: he is healthy." */
export function reserveMoveLine(l: Pick<ReserveLapse, "name" | "kind" | "why"> & { slot?: string | null }): string {
  const { name, spot, why } = reserveMoveParts(l);
  return `Move ${name} out of ${spot}: ${why}.`;
}

/** The player, the spot he sits in and why he no longer fits it, as reserveMoveLine words them. */
function reserveMoveParts(l: Pick<ReserveLapse, "name" | "kind" | "why"> & { slot?: string | null }): { name: string; spot: string; why: string } {
  const w = reserveWords(l.kind, l.slot);
  // An IL lapse keeps its spot's own words ("he is off the 60-day IL"); NA and taxi carry the league rule's reason.
  return { name: l.name ?? "your player", spot: w.spot, why: l.kind === "il_healthy" ? w.why : (l.why ?? w.why) };
}

/**
 * The phone Team tab's one-line alert for a lapsed reserve player: the head it shows ("Move Juan Soto
 * out of the IL spot.") and the title of the info that holds the rest ("Juan Soto: He is healthy").
 */
export function reserveAlertHead(l: Pick<ReserveLapse, "name" | "kind" | "why"> & { slot?: string | null }): { head: string; title: string } {
  const { name, spot, why } = reserveMoveParts(l);
  return { head: `Move ${name} out of ${spot}.`, title: `${name}: ${why.charAt(0).toUpperCase()}${why.slice(1)}` };
}

export const RESERVE_PAUSE_LINE = "Adds, trades, claims and other drops are paused until you do.";
export const RESERVE_ROOM_LINE = "Your active roster is full, so drop a player to make room first.";

/** The refusal a blocked move gets. */
export function reserveBlockMessage(lapses: ReserveLapse[]): string {
  const lines = lapses.map(reserveMoveLine);
  const noRoom = lapses.some((l) => !l.room);
  return [...lines, RESERVE_PAUSE_LINE, ...(noRoom ? [RESERVE_ROOM_LINE] : [])].join(" ");
}

/**
 * Is a drop-only move a fix? Dropping a lapsed player is. Dropping anyone else
 * is only when some lapsed player cannot come back for lack of room.
 */
export function reserveDropAllowed(blocking: Pick<ReserveLapse, "playerId" | "room">[], drops: string[]): boolean {
  if (!drops.length) return false;
  const lapsed = new Set(blocking.map((l) => l.playerId));
  const needsRoom = blocking.some((l) => !l.room);
  return drops.every((d) => lapsed.has(d) || needsRoom);
}

/** Every row key a reserve family uses, from any one of its keys. The 60-day IL is a family of its own. */
export function reserveFamily(slot: string): readonly string[] {
  if (isIl60Slot(slot)) return IL60_SLOT_KEYS;
  if (isIlSlot(slot)) return IL_SLOT_KEYS;
  if (isMinorsSlot(slot)) return ["MiLB", "minors"];
  if (isNaSlot(slot)) return ["NA"];
  if (isTaxiSlot(slot)) return ["TAXI", "taxi"];
  return [slot];
}

/**
 * How many spots of a reserve kind a league has: dynasty leagues keep the shape in settings.roster.slots
 * (IL or IR, MiLB, NA, TAXI), fun leagues in settings.game.rosterSlots. 0 means none.
 */
export function reserveCapacity(settings: unknown, target: string): number {
  const fam = reserveFamily(target);
  const sum = (src: Record<string, unknown> | null | undefined) => (src ? fam.reduce((a, k) => a + (Number(src[k]) || 0), 0) : 0);
  const dyn = fieldAt(settings, "roster", "slots");
  if (dyn && typeof dyn === "object" && Object.keys(dyn).length) return sum(dyn as Record<string, unknown>);
  return sum(fieldAt(settings, "game", "rosterSlots") as Record<string, unknown> | null | undefined);
}

/** Every spot a roster has, by kind. `all` is every spot a player can sit in (the Rosters step's three boxes added up). */
export interface RosterSpotTotals { starters: number; bench: number; minors: number; il: number; il60: number; na: number; taxi: number; reserve: number; all: number }

/**
 * A roster's size: starters (custom starting slots counted), bench, and each
 * reserve family read the way reserveCapacity reads it, so the IL counts whether the league keeps it as IL or IR (it
 * read IR only, so a wizard league showed no IL), MiLB counts a fun league's lowercase "minors", taxi its lowercase
 * "taxi", and the 60-day IL stays apart. One count behind the Rules tab, the setup wizard's cards and its step head.
 */
export function rosterSpotTotals(settings: unknown): RosterSpotTotals {
  const slots = spreadOf(fieldAt(settings, "roster", "slots"));
  const n = (k: string) => Math.max(0, Number(slots[k]) || 0);
  const custom = normalizeCustomSlots(fieldAt(settings, "roster", "customSlots")).reduce((a, c) => a + c.count, 0);
  const starters = ACTIVE_SLOTS.reduce((a, k) => a + n(k), 0) + custom;
  const bench = n("BN");
  const minors = reserveCapacity(settings, "MiLB");
  const il = reserveCapacity(settings, "IL"); const il60 = reserveCapacity(settings, "IL60");
  const na = reserveCapacity(settings, "NA"); const taxi = reserveCapacity(settings, "TAXI");
  // The Reserve spot: any player, never scored.
  const reserve = reserveCapacity(settings, "RES");
  return { starters, bench, minors, il, il60, na, taxi, reserve, all: starters + bench + minors + il + il60 + na + taxi + reserve };
}

/**
 * A roster in words: "16 starters, 5 bench, 2 IL and 5 minors spots". Kinds at 0 are left out; "spots" follows
 * the list when any kind besides starters shows ("spot" when that is one spot). Empty when the roster has no spots.
 */
export function rosterSpotsLine(t: RosterSpotTotals): string {
  const starters = t.starters > 0 ? [`${t.starters} starter${t.starters === 1 ? "" : "s"}`] : [];
  const kinds = ([[t.bench, "bench"], [t.il, "IL"], [t.il60, "60-day IL"], [t.na, "NA"], [t.taxi, "taxi"], [t.minors, "minors"], [t.reserve ?? 0, "reserve"]] as const).filter(([k]) => k > 0);
  const rest = kinds.map(([k, word]) => `${k} ${word}`);
  if (!starters.length && !rest.length) return "";
  const others = kinds.reduce((a, [k]) => a + k, 0);
  return `${andList([...starters, ...rest])}${others ? ` spot${others === 1 ? "" : "s"}` : ""}`;
}

/**
 * Which reserve spots a roster has (W068): IL (the regular or the 60-day IL), minor league, NA and taxi, each read
 * through its slot family. Null slots means the shape is not known (a caller with no roster), so every kind is on.
 */
export function reserveSpotsOn(slots: Record<string, number> | null | undefined): { il: boolean; minors: boolean; na: boolean; taxi: boolean } {
  if (!slots) return { il: true, minors: true, na: true, taxi: true };
  const t = rosterSpotTotals({ roster: { slots } });
  return { il: t.il + t.il60 > 0, minors: t.minors > 0, na: t.na > 0, taxi: t.taxi > 0 };
}

const FAMILY_NAME: Record<string, string> = { il_healthy: "IL", minors_graduated: "minors", na_ineligible: "NA", taxi_ineligible: "taxi" };

/**
 * The open-spot check for a move into a reserve spot. Every row sitting in
 * the family counts, eligible or not, so a player parked over the count keeps
 * his place but nobody joins him until the count drops below capacity.
 * `displaceId` is a holder leaving the spot in the same move.
 */
export function reserveRoomProblem(target: string, capacity: number, rows: { playerId: string; slot: string | null }[], playerId: string, displaceId?: string | null): string | null {
  const kind = reserveKindOfSlot(target);
  // The Reserve spot has no fits rule, so no lapse kind, but its count holds like the others'.
  if (!kind && !isResSlot(target)) return null;
  const name = isResSlot(target) ? "Reserve" : isIl60Slot(target) ? "60-day IL" : FAMILY_NAME[kind!];
  if (!(capacity > 0)) return `This league has no ${name} spots.`;
  const fam = reserveFamily(target);
  const mine = rows.find((r) => r.playerId === playerId);
  if (mine && fam.includes(String(mine.slot ?? ""))) return null;
  const used = rows.filter((r) => r.playerId !== playerId && r.playerId !== displaceId && fam.includes(String(r.slot ?? ""))).length;
  if (used >= capacity) return `Every ${name} spot is taken (${used} of ${capacity}). Move a player out of one first.`;
  return null;
}

/** The reserve seats in the slot vocabulary the team view and the lineup move use. */
export const RESERVE_SEATS = ["IR", "IR60", "MiLB", "NA", "TAXI", "RES"] as const;

/** A reserve seat the league has, and the lineup move's refusal for moving the player into it now (null: he can go). */
export interface ParkSeat { seat: string; reason: string | null }

/**
 * Each reserve seat the league has, by the rules the lineup move runs (server/hosted/fun/slotMove.ts), in its order:
 * an open spot first (reserveRoomProblem), then his flags fit it (rosterSlots.ts ineligibleReason, which planMove
 * refuses with). A seat of the family he sits in already is left out. `rows` are the team's stored roster rows;
 * `capacity` a seat's count.
 */
export function parkSeats(p: Omit<SlotPlayer, "parked">, rows: readonly { playerId: string; slot: string | null }[], capacity: (seat: string) => number): ParkSeat[] {
  const sits = String(rows.find((r) => r.playerId === p.id)?.slot ?? "");
  return RESERVE_SEATS.filter((seat) => capacity(seat) > 0 && !reserveFamily(seat).includes(sits))
    .map((seat) => ({ seat, reason: reserveRoomProblem(seat, capacity(seat), [...rows], p.id) ?? ineligibleReason(p, seat) }));
}

/**
 * Where auto-park puts a player who just landed on the IL: the 60-day IL spot when he fits it
 * and one is open, so the regular IL spot stays free for shorter stints; else the regular IL spot when one is
 * open; else nowhere. `open` counts the free spots of each family on his team.
 */
export function ilAutoParkTarget(fits60: boolean, open: { il: number; il60: number }): "il60" | "il" | null {
  if (fits60 && open.il60 > 0) return "il60";
  if (open.il > 0) return "il";
  return null;
}
