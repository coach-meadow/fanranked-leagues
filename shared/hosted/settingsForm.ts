/**
 * The values League Settings' form starts from (moved out of DynastySettings.tsx, Nov 14 2026), so the website's page
 * and the app's settings catalog (settingsFields.ts) read one copy: the roster spots the page shows with their
 * defaults, the scoring formats a league may pick, and the projected draft order's choices. Pure.
 */
import { formatsForLeagueType, SCORING_VALUE_LABEL, SLOT_ORDER } from "./setup";
import { leagueTypeChoiceOf } from "./leagueType";

/** The roster spots League Settings lists, in the setup wizard's order (setup.ts SLOT_ORDER). */
export const PAGE_SLOT_KEYS: readonly string[] = SLOT_ORDER;

/** The spot counts the page starts from for a league that has stored no roster. */
export const PAGE_SLOT_DEFAULTS: Readonly<Record<string, number>> = { C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, CI: 0, MI: 0, IF: 0, LF: 0, CF: 0, RF: 0, OF: 3, DH: 0, UTIL: 1, SP: 4, RP: 2, P: 1, BN: 5, IL: 2, IL60: 0, NA: 0, TAXI: 0, MiLB: 5, RES: 0 };

/**
 * Each spot's count as the page shows it. A league imported with IR spots stores them under "IR"; the page shows and
 * saves them as IL, so the next save does not drop them. A spot a stored roster leaves out is 0; with no roster stored
 * at all, the defaults.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- reads the untyped settings jsonb
export function pageSlotCounts(settings: any): Record<string, number> {
  const stored = settings?.roster?.slots;
  const out: Record<string, number> = { ...PAGE_SLOT_DEFAULTS };
  for (const k of PAGE_SLOT_KEYS) out[k] = Number(stored?.[k] ?? (k === "IL" ? stored?.IR : undefined) ?? (stored ? 0 : out[k]));
  return out;
}

/** The scoring formats League Settings offers, in its order. */
export const PAGE_FORMATS = (["roto_5x5", "h2h_categories", "h2h_points", "points"] as const).map((k) => [k, SCORING_VALUE_LABEL[k]] as const);

/** The formats this league may pick (its league type decides), as [value, label] pairs. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- reads the untyped settings jsonb
export function scoringFormatChoices(settings: any): (readonly [string, string])[] {
  const allowed = formatsForLeagueType(leagueTypeChoiceOf({ settings }));
  return PAGE_FORMATS.filter(([k]) => allowed.includes(k));
}

/** Projected Draft Order's choices: the worst record picks first unless the league flips it. */
export const PROJECTED_ORDER_LABELS = { worst_first: "Worst record picks first", best_first: "Best record picks first" } as const;
export type ProjectedOrder = keyof typeof PROJECTED_ORDER_LABELS;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- reads the untyped settings jsonb
export const projectedOrderOf = (settings: any): ProjectedOrder => (settings?.draft?.projectedOrder === "best_first" ? "best_first" : "worst_first");
