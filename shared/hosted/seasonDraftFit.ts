/**
 * Roster fit for full-season drafts: which players a dynasty, keeper or redraft team can still
 * seat in a starting slot he is eligible for, the bench, or a reserve spot (minors, NA, taxi). Picks past the roster's
 * size (a draft with more rounds than roster spots) go to the bench freely. IL spots are not counted: nobody is drafted
 * onto the injured list. A manager's pick that fits no
 * open spot goes to the bench, past its BN count if needed. It is what an autopick prefers, read through
 * autopickRuleFor (draftLegality.ts): the clock's autopick, a queue, run-auto and Pick for Me take a player who fits
 * first, and the best of the board to the bench when nobody does. Pure.
 */
import type { PickRule } from "./draftLegality";
import { isSeasonKind } from "./funRules";
import { bestBallLeagueOn } from "./bestBallLeague";
import {
  activeCount, activeKeys, assignSlots, hasSlots, leagueRosterSlotsOf, normalizeCustomSlots, slotCount, slotLabel,
  type CustomSlot, type RosterSlots,
} from "./rosterSlots";

/** Reserve spots a drafted player may sit in instead of the bench. */
const RESERVE_KEYS = ["MiLB", "NA", "TAXI"] as const;

export interface SeasonFit { slots: RosterSlots; custom: CustomSlot[]; active: number; spare: number }

/** The roster shape a season league's drafts must fit, or null when the league has no slots (or is not a season kind). */
export function seasonFitOf(kind: string | null | undefined, settings: any): SeasonFit | null {
  // A best ball league plays its own draft caps (bestBallPickRule), or none: never this fit.
  if (!isSeasonKind(kind) || bestBallLeagueOn(settings)) return null;
  const slots = leagueRosterSlotsOf(settings);
  const custom = normalizeCustomSlots(settings?.roster?.customSlots ?? settings?.customSlots);
  if (!slots || !hasSlots(slots)) return null;
  const active = activeCount(slots, custom);
  const spare = slotCount(slots, "BN") + RESERVE_KEYS.reduce((n, k) => n + slotCount(slots, k), 0);
  if (active === 0) return null;
  return { slots, custom, active, spare };
}

/** Why a team holding these players may not add one more, or null when he fits. */
export function seasonFitViolation(fit: SeasonFit, roster: readonly { positions: readonly string[] }[], next: { positions: readonly string[] }): string | null {
  const players = [...roster, next].map((f, i) => ({ id: String(i), positions: [...f.positions], onIl: false, prospect: false }));
  const a = assignSlots(players, fit.slots, fit.custom);
  const benched = Object.values(a.slotOf).filter((s) => s === "BN").length;
  // A draft longer than the roster: the picks past its size go to the bench whatever their position.
  const allowed = fit.spare + Math.max(0, players.length - (fit.active + fit.spare));
  if (benched <= allowed) return null;
  const open = activeKeys(fit.custom).filter((k) => (a.open[k] ?? 0) > 0).map((k) => slotLabel(k, fit.custom));
  const pos = next.positions.length ? next.positions.join("/") : "this player";
  return open.length
    ? `No roster spot left for a ${pos}. This team still needs ${open.join(", ")}.`
    : `No roster spot left for a ${pos}.`;
}

/** The pick rule for a season league with roster slots, or null. Read through pickRuleFor. */
export function seasonFitPickRule(kind: string | null | undefined, settings: any): PickRule | null {
  const fit = seasonFitOf(kind, settings);
  if (!fit) return null;
  const rule: PickRule = (roster, next) => seasonFitViolation(fit, roster, next);
  rule.positionsOnly = true;
  return rule;
}
