/**
 * Extra FAAB by Finish: at the rollover each team's FAAB budget for the new season is the league's budget
 * plus a bonus set by where it finished. Pure; server/hosted/faabByFinish.ts writes the bonuses at the rollover.
 *
 * settings.faab.byFinish:
 *   method      "off" (the standard), "same" (every team from `fromPlace` down gets `amount`), "step" (`fromPlace` gets
 *               `start`, each place lower `step` more), "percent" (the same as a step, in percents of the FAAB budget:
 *               `startPct` and `stepPct`), "each" (`places`, one amount for every place, 1st first).
 *   fromPlace   the first place that earns extra, 5th unless set.
 *   finish      "final": the final finish, playoffs included (draftOrderBasis.ts bracketFinishOrder), else
 *               "regular": the regular-season standings. A season with no final finish reads its standings.
 * Unset reads as off, so every league saved before it runs as it did.
 */
import { bracketFinishOrder, type BracketResults } from "./draftOrderBasis";
import { waiverBidsFromCapRoom } from "./keeperSalaryCap";
import { fmtMoney } from "./money";
import { ordinal } from "./ordinal";
import { FAAB_BUDGET_MAX, faabBudgetOf, resolveWaiverSettings, usesFaab } from "./waivers";
import { wholeNumberProblem } from "./wholeNumber";

export const FAAB_BY_FINISH_METHODS = ["off", "same", "step", "percent", "each"] as const;
export type FaabByFinishMethod = (typeof FAAB_BY_FINISH_METHODS)[number];
export const FAAB_BY_FINISH_METHOD_LABELS: Record<FaabByFinishMethod, string> = {
  off: "Off", same: "Same amount for each", step: "A step per place", percent: "Percent of budget per place", each: "Set each place",
};

export const FINISH_BASES = ["final", "regular"] as const;
export type FinishBasis = (typeof FINISH_BASES)[number];
export const FINISH_BASIS_LABELS: Record<FinishBasis, string> = { final: "Final finish (playoffs included)", regular: "Regular-season standings" };

export interface FaabByFinish {
  method: FaabByFinishMethod;
  fromPlace: number;
  amount: number;
  start: number;
  step: number;
  startPct: number;
  stepPct: number;
  /** "each": the amount for every place, 1st first. A place past the list gets nothing. */
  places: number[];
  finish: FinishBasis;
}

export const FAAB_BY_FINISH_DEFAULTS: FaabByFinish = { method: "off", fromPlace: 5, amount: 10, start: 5, step: 5, startPct: 5, stepPct: 5, places: [], finish: "final" };
/** The most places a league has (TEAM_COUNT_MAX in setup.ts is lower). */
export const FINISH_PLACES_MAX = 64;
/** The largest percent a place may get: the whole budget again. */
export const FINISH_PCT_MAX = 100;

const num = (v: unknown, d: number, max: number): number => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max ? v : d);

/** The stored settings, each missing or bad value at its standard. */
export function resolveFaabByFinish(settings: unknown): FaabByFinish {
  const b = (settings as { faab?: { byFinish?: Record<string, unknown> | null } | null } | null | undefined)?.faab?.byFinish ?? {};
  const d = FAAB_BY_FINISH_DEFAULTS;
  return {
    method: (FAAB_BY_FINISH_METHODS as readonly unknown[]).includes(b.method) ? (b.method as FaabByFinishMethod) : d.method,
    fromPlace: Math.max(1, num(b.fromPlace, d.fromPlace, FINISH_PLACES_MAX)),
    amount: num(b.amount, d.amount, FAAB_BUDGET_MAX),
    start: num(b.start, d.start, FAAB_BUDGET_MAX),
    step: num(b.step, d.step, FAAB_BUDGET_MAX),
    startPct: num(b.startPct, d.startPct, FINISH_PCT_MAX),
    stepPct: num(b.stepPct, d.stepPct, FINISH_PCT_MAX),
    places: Array.isArray(b.places) ? b.places.slice(0, FINISH_PLACES_MAX).map((x) => num(x, 0, FAAB_BUDGET_MAX)) : [],
    finish: b.finish === "regular" ? "regular" : "final",
  };
}

/**
 * Whether the rollover gives anything: the setting is on and the league bids from a FAAB budget. Nothing in a league
 * whose bids come from cap room (it has no budget) or one that does not bid.
 */
export function faabByFinishApplies(settings: unknown, kind?: string | null): boolean {
  return resolveFaabByFinish(settings).method !== "off" && usesFaab(resolveWaiverSettings(settings, kind)) && !waiverBidsFromCapRoom(settings);
}

/** Each place's bonus in whole dollars, 1st first, for a league of `teamCount` teams and a FAAB budget of `budget`. */
export function finishBonuses(cfg: FaabByFinish, teamCount: number, budget: number): number[] {
  const n = Math.max(0, Math.min(FINISH_PLACES_MAX, Math.floor(teamCount)));
  return Array.from({ length: n }, (_, i) => {
    const place = i + 1, past = place - cfg.fromPlace;
    switch (cfg.method) {
      case "off": return 0;
      case "each": return cfg.places[i] ?? 0;
      case "same": return past >= 0 ? cfg.amount : 0;
      case "step": return past >= 0 ? cfg.start + past * cfg.step : 0;
      case "percent": return past >= 0 ? Math.round((budget * (cfg.startPct + past * cfg.stepPct)) / 100) : 0;
    }
  });
}

/** The most places the preview lists one by one. */
const PREVIEW_PLACES_MAX = 8;

/**
 * The scale as a short line for the settings: every place by name ("5th +$5, 6th +$10, 7th +$15") up to eight
 * places, "5th +$5, 6th +$10, up to 20th +$80" past that, "5th through 12th +$10 each", or "No team gets extra." when
 * every place is 0. Null when off.
 */
export function faabByFinishPreview(cfg: FaabByFinish, teamCount: number, budget: number): string | null {
  if (cfg.method === "off") return null;
  const paid = finishBonuses(cfg, teamCount, budget).map((amount, i) => ({ place: i + 1, amount })).filter((x) => x.amount > 0);
  if (!paid.length) return "No team gets extra.";
  const first = paid[0], last = paid[paid.length - 1];
  if (cfg.method === "same" && paid.length > 1) return `${ordinal(first.place)} through ${ordinal(last.place)} +${fmtMoney(first.amount)} each`;
  const line = (x: { place: number; amount: number }) => `${ordinal(x.place)} +${fmtMoney(x.amount)}`;
  // No ellipsis in setup text (setupRows.test.ts): a long scale names its first two places and its last.
  return paid.length <= PREVIEW_PLACES_MAX ? paid.map(line).join(", ") : `${line(paid[0])}, ${line(paid[1])}, up to ${line(last)}`;
}

/** The ledger row's reason and the team's notice: "Extra FAAB for finishing 7th". */
export const finishBonusReason = (place: number): string => `Extra FAAB for finishing ${ordinal(place)}`;

/** What a season's finish reads: the teams best first, and whether the playoffs placed them or the standings did. */
export interface SeasonFinish { order: string[]; by: FinishBasis }

/**
 * The teams' finish for the bonus, best first. "final" with a playoff finish on record: the brackets
 * (bracketFinishOrder: the playoff teams, the toilet bowl's places, then the standings). Otherwise, and with no finish
 * to read, the regular-season standings. `teams`: the league's teams now; one in neither comes last.
 */
export function seasonFinish(teams: readonly string[], standings: readonly string[], results: BracketResults, basis: FinishBasis): SeasonFinish {
  const final = basis === "final" ? bracketFinishOrder(teams, results, standings) : null;
  if (final) return { order: final, by: "final" };
  const here = new Set(teams);
  const ranked = standings.filter((id) => here.has(id));
  return { order: [...ranked, ...teams.filter((id) => !ranked.includes(id))], by: "regular" };
}

export interface FinishGrant { franchiseId: string; place: number; amount: number; reason: string }

/** Every team the rollover gives extra FAAB, in finish order: its place, its bonus and the reason. */
export function finishGrants(settings: unknown, finish: SeasonFinish): FinishGrant[] {
  const bonuses = finishBonuses(resolveFaabByFinish(settings), finish.order.length, faabBudgetOf(settings));
  return finish.order.map((franchiseId, i) => ({ franchiseId, place: i + 1, amount: bonuses[i] ?? 0, reason: finishBonusReason(i + 1) })).filter((g) => g.amount > 0);
}

/** League chat's one line for the bonuses: "Extra FAAB for 2028 by the final finish: Team E (5th) +$5, Team F (6th) +$10." */
export function finishGrantsChatLine(nextSeason: number, by: FinishBasis, grants: readonly (FinishGrant & { name: string })[]): string {
  const words = by === "final" ? "the final finish" : "the regular-season standings";
  return `Extra FAAB for ${nextSeason} by ${words}: ${grants.map((g) => `${g.name} (${ordinal(g.place)}) +${fmtMoney(g.amount)}`).join(", ")}.`;
}

/** The setting in words for the Rules Book: the scale and what decides the finish. */
export function faabByFinishRuleText(settings: unknown, teamCount: number): string | null {
  const cfg = resolveFaabByFinish(settings);
  const preview = faabByFinishPreview(cfg, teamCount, faabBudgetOf(settings));
  if (!preview) return null;
  const by = cfg.finish === "final" ? "the final finish, playoffs included (with no final finish, the regular-season standings)" : "the regular-season standings";
  return `At the rollover each team's FAAB for the new season is the league budget plus extra by where it finished, by ${by}: ${preview.replace(/\.$/, "")}.`;
}

/** settings.faab.byFinish as a save sends it, or null when it is fine. A partial object is checked key by key. */
export function validateFaabByFinish(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v !== "object" || Array.isArray(v)) return "Extra FAAB by Finish must be an object.";
  const b = v as Record<string, unknown>;
  if (b.method != null && !(FAAB_BY_FINISH_METHODS as readonly unknown[]).includes(b.method)) return "Extra FAAB by Finish must be off, the same amount for each, a step per place, a percent of the budget per place or set each place.";
  if (b.finish != null && !(FINISH_BASES as readonly unknown[]).includes(b.finish)) return "Finish Means must be the final finish or the regular-season standings.";
  if (b.places != null && (!Array.isArray(b.places) || b.places.length > FINISH_PLACES_MAX)) return `Amount for Each Place must be a list of up to ${FINISH_PLACES_MAX} amounts.`;
  if (Array.isArray(b.places)) for (const x of b.places) { const p = wholeNumberProblem("Amount for Each Place", x, 0, FAAB_BUDGET_MAX, "dollars"); if (p) return p; }
  return wholeNumberProblem("First Place That Earns Extra", b.fromPlace, 1, FINISH_PLACES_MAX)
    ?? wholeNumberProblem("Extra per Team", b.amount, 0, FAAB_BUDGET_MAX, "dollars")
    ?? wholeNumberProblem("Starting Bonus", b.start, 0, FAAB_BUDGET_MAX, "dollars")
    ?? wholeNumberProblem("Step per Place", b.step, 0, FAAB_BUDGET_MAX, "dollars")
    ?? wholeNumberProblem("Starting Percent", b.startPct, 0, FINISH_PCT_MAX)
    ?? wholeNumberProblem("Percent Step per Place", b.stepPct, 0, FINISH_PCT_MAX);
}
