/**
 * Balance a deal (trade engine plan 4.2). Pure: given the priced sides and
 * the sweeteners the team ahead could add (its unused picks, bench players
 * and FAAB in five-dollar steps), pick the few that bring the deal inside
 * the even band. A sweetener moves from the team with the highest net to
 * the team with the lowest, so it counts twice against the gap.
 */
import { EVEN_SHARE, type SideValue } from "./tradeValue";
import { tenths } from "./money";

export interface Sweetener { kind: "player" | "pick" | "faab"; id: string; label: string; value: number; amount?: number; season?: number }
export interface BalanceSuggestion {
  /** The team that adds a sweetener and the team that receives it; null when the deal is even already. */
  from: string | null;
  to: string | null;
  /** Value the team ahead needs to shed to read as even. */
  target: number;
  candidates: (Sweetener & { after: number })[];
  line: string;
}

/** One sweetener's sentence: what is added, by which team, to which. */
export const squaresLine = (label: string, from: string, to: string) => `Adding ${label} from ${from} to ${to} squares it.`;
const noPieceLine = "has no single piece that squares it.";

export function suggestBalance(sides: SideValue[], sweeteners: Sweetener[], names: (id: string) => string, opts: { max?: number } = {}): BalanceSuggestion {
  if (sides.length < 2) return { from: null, to: null, target: 0, candidates: [], line: "Add two teams to balance a deal." };
  const ranked = [...sides].sort((a, b) => b.net - a.net);
  const top = ranked[0], bottom = ranked[ranked.length - 1];
  const bigger = Math.max(top.out, 0.1);
  if (top.net / bigger <= EVEN_SHARE) return { from: null, to: null, target: 0, candidates: [], line: "The deal already reads as even." };
  // Shedding v takes the top team's net to net - v; even means net - v <= EVEN_SHARE * (out + v).
  const target = tenths(Math.max(0, (top.net - EVEN_SHARE * top.out) / (1 + EVEN_SHARE)));
  const scored = sweeteners
    .filter((s) => s.value > 0 && s.value <= top.net + 0.5)
    .map((s) => ({ ...s, after: tenths(top.net - s.value), err: Math.abs(s.value - target) }))
    .sort((a, b) => a.err - b.err);
  const out: (Sweetener & { after: number })[] = [];
  let picks = 0, faab = 0;
  for (const c of scored) {
    if (c.kind === "pick") { if (picks >= 1) continue; picks++; }
    if (c.kind === "faab") { if (faab >= 1) continue; faab++; }
    const { err: _e, ...rest } = c; out.push(rest);
    if (out.length >= (opts.max ?? 3)) break;
  }
  const line = out.length
    ? `${names(top.franchiseId)} is ahead by ${top.net}. ${squaresLine(out[0].label, names(top.franchiseId), names(bottom.franchiseId))}`
    : `${names(top.franchiseId)} is ahead by ${top.net} and ${noPieceLine}`;
  return { from: top.franchiseId, to: bottom.franchiseId, target, candidates: out, line };
}

/**
 * The suggestion's sentence with no value in it, for a screen that shows no rank-based value: the even and two-team lines as they are, the first sweetener's sentence, or that no single piece does it.
 */
export function balanceLineWithoutValues(s: BalanceSuggestion, names: (id: string) => string): string {
  if (s.from == null || s.to == null) return s.line;
  return s.candidates.length ? squaresLine(s.candidates[0].label, names(s.from), names(s.to)) : `${names(s.from)} ${noPieceLine}`;
}
