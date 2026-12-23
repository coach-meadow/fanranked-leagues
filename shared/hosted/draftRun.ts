/**
 * How long a draft runs and who stays in it. Pure: the engine (server/hosted/draftEngine.ts
 * moveToPick, passPick, the pick write) and the Draft Setup page's Picks Board both read these, so the board the
 * commissioner sees before the draft is the draft the engine runs.
 *
 * The rules, each opted into by a draft's options (draftMath.DraftOptions), so a draft made before them runs as it did:
 * - Until Rosters Are Full (`untilFull`): the draft runs on the picks teams hold, then one pick per team per round for
 *   every team with an open spot, until every team is full or out. The draft row's rounds grow as it goes.
 * - Skip a full team (`skipFull`, always on with untilFull): a team whose active and bench spots are full is passed over;
 *   its remaining picks are skipped.
 * - A full roster is the league's active and bench spots (draftableCount). Minors spots never count toward it, but a
 *   manager may draft a minors-eligible player straight into an open one: the pick is used and the team still needs
 *   its active and bench spots.
 * - A pass ends the team's draft (`passEnds`): its later picks are skipped until the commissioner puts it back in.
 * - Into a Roster Spot (`placeInSlot`): the manager names the open spot the player goes to as he drafts.
 */
import { DRAFTABLE_SLOTS, draftableCount, normalizeCustomSlots, slotCount, slotEligible, type RosterSlots } from "./rosterSlots";

/** The spot key a pick into a Minors spot carries. */
export const MINORS_PICK_SLOT = "MiLB";
/** The spots a pick may name: the active and bench spots, then Minors. */
export const PICKABLE_SLOTS: readonly string[] = [...DRAFTABLE_SLOTS, MINORS_PICK_SLOT];

/** What the engine counted when the draft started: the spots that make a roster full and what each team held then. */
export interface FillBase {
  /** Active plus bench spots: a team with this many players outside its reserve spots is full. */
  fullAt: number;
  /** Players each team held outside its reserve spots (IL, Minors, NA, Taxi) at the start, keepers included. */
  held: Record<string, number>;
  /** Into a Roster Spot: how many of each spot (C, OF, BN, MiLB, ...) each team's players filled at the start. */
  seats?: Record<string, Record<string, number>>;
}

/** The spots that make a roster full in a league: its active and bench spots, custom spots included. */
export function fullAtOf(settings: unknown): number {
  const s = (settings ?? {}) as { roster?: { slots?: RosterSlots; customSlots?: unknown }; customSlots?: unknown };
  return draftableCount(s.roster?.slots ?? null, normalizeCustomSlots(s.roster?.customSlots ?? s.customSlots));
}

/** Does a pick in this spot count toward a full roster? Every pick but one into a Minors spot does. */
export const countsTowardFull = (slot: string | null | undefined): boolean => slot !== MINORS_PICK_SLOT;

/** One pick made in the draft, as the fill rules read it. Keeper rows (madeBy "keeper") and spent picks are left out by the caller. */
export interface MadePick { pickNo: number; franchiseId: string }

/**
 * Players each team has toward a full roster now: what it held at the start plus each pick it made since, but a pick
 * into a Minors spot (`pickSlots`).
 */
export function filledCounts(base: FillBase, picks: readonly MadePick[], pickSlots: Readonly<Record<string, string>> = {}): Record<string, number> {
  const out: Record<string, number> = { ...base.held };
  for (const p of picks) if (countsTowardFull(pickSlots[String(p.pickNo)])) out[p.franchiseId] = (out[p.franchiseId] ?? 0) + 1;
  return out;
}

/** The options the rules read (a draft's options, draftMath.DraftOptions). */
export interface RunOptions { untilFull?: boolean; skipFull?: boolean; passEnds?: boolean; passedOut?: string[]; fillBase?: FillBase }

/** Does this draft skip teams whose rosters are full? */
export const skipsFullTeams = (o: RunOptions): boolean => !!(o.untilFull || o.skipFull) && !!o.fillBase && o.fillBase.fullAt > 0;

/** Why a team makes no more picks: it passed, or its roster is full (where the draft skips full teams). Null: it picks. */
export function teamOut(o: RunOptions, franchiseId: string, filled: Readonly<Record<string, number>>): "passed" | "full" | null {
  if ((o.passedOut ?? []).includes(franchiseId)) return "passed";
  if (skipsFullTeams(o) && (filled[franchiseId] ?? 0) >= o.fillBase!.fullAt) return "full";
  return null;
}

/** Does any team still pick? Until Rosters Are Full keeps adding rounds while one does. */
export const anyTeamStillIn = (o: RunOptions, teams: readonly string[], filled: Readonly<Record<string, number>>): boolean =>
  teams.some((fid) => teamOut(o, fid, filled) == null);

/** The most rounds an Until Rosters Are Full draft grows to (draftMath.DRAFT_ROUNDS_MAX). */
export const UNTIL_FULL_ROUNDS_MAX = 40;

/** A pass: the team joins the teams that are out. */
export const passedOutWith = (o: RunOptions, franchiseId: string): string[] => Array.from(new Set([...(o.passedOut ?? []), franchiseId]));
/** The commissioner puts a team back in. Undefined when no team is out any more (the key is dropped). */
export function passedOutWithout(o: RunOptions, franchiseId: string): string[] | undefined {
  const next = (o.passedOut ?? []).filter((id) => id !== franchiseId);
  return next.length ? next : undefined;
}

/** The chat line when a team passes and its draft ends. */
export const passEndsLine = (team: string): string => `${team} passed. The rest of its picks are skipped unless the commissioner puts the team back in.`;
/** The chat line when the commissioner puts a team back in. */
export const putBackInLine = (team: string): string => `The commissioner put ${team} back in the draft. Its next pick comes up as usual.`;

// ── Into a Roster Spot ──────────────────────────────────────────────────────

/** The player facts a spot's fit reads: his positions and whether he qualifies for a Minors spot. */
export interface SpotFit { positions: readonly string[]; minorsOk: boolean }

/**
 * The open spots of one team, by key, in the league's order: each spot's count less the players its keepers filled at
 * the start and the picks made into it since. Minors last.
 */
export function openSpots(settings: unknown, seatsAtStart: Readonly<Record<string, number>> | undefined, picked: readonly string[]): { key: string; open: number }[] {
  const slots = ((settings ?? {}) as { roster?: { slots?: RosterSlots } }).roster?.slots ?? null;
  const used: Record<string, number> = { ...(seatsAtStart ?? {}) };
  for (const k of picked) used[k] = (used[k] ?? 0) + 1;
  return PICKABLE_SLOTS.map((key) => ({ key, open: Math.max(0, slotCount(slots, key) - (used[key] ?? 0)) })).filter((s) => slotCount(slots, s.key) > 0);
}

/** Does this player fit this spot? Minors takes a player who qualifies for it; the rest go by position (rosterSlots.slotEligible). */
export const fitsSpot = (p: SpotFit, key: string): boolean =>
  key === MINORS_PICK_SLOT ? p.minorsOk : slotEligible({ positions: p.positions }, key);

/** The open spots this player fits, in the league's order: the spots the room lights up for him. */
export function spotsFor(p: SpotFit, open: readonly { key: string; open: number }[]): string[] {
  return open.filter((s) => s.open > 0 && fitsSpot(p, s.key)).map((s) => s.key);
}

/**
 * Where a pick is placed: the first open
 * starting spot he fits, in the league's order, then the bench, then a Minors spot when he qualifies for one. The open
 * spots already come in that order (openSpots). When none takes him he goes to the bench, as an add past a full roster does.
 */
export const bestSpot = (p: SpotFit, open: readonly { key: string; open: number }[]): string => spotsFor(p, open)[0] ?? "BN";

/** Why a pick may not go to this spot, or null. `spot` is the key the manager named. */
export function spotProblem(p: SpotFit, spot: string, open: readonly { key: string; open: number }[]): string | null {
  if (!PICKABLE_SLOTS.includes(spot)) return "Pick a roster spot for this player.";
  const s = open.find((x) => x.key === spot);
  if (!s || s.open <= 0) return `No ${spot === MINORS_PICK_SLOT ? "Minors" : spot} spot is open on this roster.`;
  if (!fitsSpot(p, spot)) return spot === MINORS_PICK_SLOT ? "This player does not qualify for a Minors spot." : `This player does not fit the ${spot} spot.`;
  return null;
}

// ── The room ────────────────────────────────────────────────────────────────

/** Does the draft run any rule that passes over a team's picks (full, or passed)? */
export const skipsPicks = (o: RunOptions & { placeInSlot?: boolean }): boolean => !!(o.untilFull || o.skipFull || o.passEnds || o.passedOut?.length);

/**
 * May this viewer pass the pick on the clock? A supplemental draft's pass, as before, or a draft where a pass ends the
 * team's draft; the team on the clock or the commissioner, in a live draft.
 */
export const canPassPick = (x: { type: string | null | undefined; status: string | null | undefined; passEnds: boolean; myTurn: boolean; commissioner: boolean; offline: boolean }): boolean =>
  x.status === "active" && (x.type === "supplemental" || (x.passEnds && !x.offline)) && (x.myTurn || x.commissioner);

/** A pick the draft moved past with no player: its team was full or had passed. */
export const pickSkipped = (o: RunOptions, pickNo: number, d: { currentPickNo: number | null | undefined; status: string | null | undefined }, picked: boolean): boolean =>
  !picked && skipsPicks(o) && (d.status === "complete" || (d.status === "active" || d.status === "paused") && d.currentPickNo != null && pickNo < d.currentPickNo);

/** The line under the board naming the teams out of the draft after a pass. */
export const passedOutLine = (names: readonly string[]): string | null =>
  names.length === 0 ? null : `${names.join(", ")} passed and ${names.length === 1 ? "is" : "are"} out of the draft. Their picks are skipped.`;

/** Where a pick into a spot lands on the roster (hosted_rosters.slot): the bench and Minors by their roster words, a starting spot by its key. */
export const rosterSlotForPick = (spot: string): string => (spot === "BN" ? "bench" : spot === MINORS_PICK_SLOT ? "minors" : spot);

// ── The order a league's Yahoo draft ran in ─────────────────────────────────

/**
 * Round one's order from a league's imported Yahoo draft: the order its odd rounds ran in,
 * team by team, read from the picks (each carries the team that made it). A traded pick puts another team in a slot, so
 * each slot takes the team seen there most often across the odd rounds that have every team. Null when no such round
 * exists or the slots do not name every team once.
 */
export function yahooRoundOneOrder(picks: readonly { round: number; pick: number; franchiseId?: string | null }[], teams: readonly string[]): string[] | null {
  const n = teams.length;
  if (!n) return null;
  const byRound = new Map<number, { pick: number; fid: string }[]>();
  for (const p of picks) {
    if (!p.franchiseId || !(p.round % 2)) continue;
    const list = byRound.get(p.round) ?? [];
    list.push({ pick: Number(p.pick), fid: String(p.franchiseId) });
    byRound.set(p.round, list);
  }
  const tally: Map<string, number>[] = Array.from({ length: n }, () => new Map());
  let rounds = 0;
  for (const list of byRound.values()) {
    if (list.length !== n) continue;
    rounds++;
    list.sort((a, b) => a.pick - b.pick).forEach((x, i) => tally[i].set(x.fid, (tally[i].get(x.fid) ?? 0) + 1));
  }
  if (!rounds) return null;
  const order = tally.map((t) => [...t.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "");
  const known = new Set(teams);
  return new Set(order).size === n && order.every((id) => known.has(id)) ? order : null;
}
