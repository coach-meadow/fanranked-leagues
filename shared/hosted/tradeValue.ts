/**
 * Trade values and fairness for hosted leagues (dynasty build plan 6.1,
 * trade engine plan 4.1). Prices every asset with the site's one
 * rank-to-value curve (shared/rankValue: staff dynasty board first, consensus
 * dynasty as the fallback), picks through the pick curve's equivalent rank
 * with the year discount, and dollars (FAAB, cap space, cash) as a token slice
 * of a top asset. Every asset carries an uncertainty band; the verdict says
 * whether the edge clears the combined band (the margin of safety), and a
 * league-wide confidence setting decides how much of the band to trust. Pure.
 */
import { rankValue, dynastyTradeRank } from "../rankValue";
import { pickEquivalentRank, pickYearsOut, DEFAULT_PICK_CURVE, PICK_BAND, type PickCurve, type PickSlot } from "../constants/pickValues";
import { tenths } from "./money";

/** Two sides within this share of the bigger side price as even. */
export const EVEN_SHARE = 0.05;
/** A dollar of FAAB, cap space or cash in value points. */
export const DOLLAR_POINTS = 0.02;
/** How much of each asset's uncertainty band a league trusts. */
export const CONFIDENCE = { conservative: 1, balanced: 0.6, aggressive: 0.3 } as const;
export type Confidence = keyof typeof CONFIDENCE;
export function resolveConfidence(settings: any): Confidence {
  const c = settings?.trades?.confidence;
  return c === "conservative" || c === "aggressive" ? c : "balanced";
}
/** Rank uncertainty for a ranked player: best case a little higher, worst case a fair bit lower. */
const PLAYER_BAND = { best: 0.85, worst: 1.25 } as const;
/** An unranked player's token value could be anything small. */
const UNRANKED_BAND = { lo: 0.5, hi: 2 } as const;

export interface AssetValue { kind: string; id: string; label: string; from: string; to: string; value: number; rank: number | null; frv: number; note?: string; lo?: number; hi?: number }
export interface SideValue { franchiseId: string; sends: AssetValue[]; receives: AssetValue[]; out: number; in: number; net: number; outLo: number; outHi: number; inLo: number; inHi: number }
export interface Fairness { even: boolean; favors: string | null; favorsPct: number; score: number; line: string; safe: boolean; confidence: Confidence }

export const frvOf = (staffRank: number | null | undefined, dynRank: number | null | undefined) => Math.round(rankValue(dynastyTradeRank(staffRank, dynRank)) * 10) / 10;

/** A player's band from his rank: value at the best-case and worst-case rank. */
export function playerBand(rank: number | null | undefined, value: number): { lo: number; hi: number } {
  if (rank == null) return { lo: tenths(value * UNRANKED_BAND.lo), hi: tenths(value * UNRANKED_BAND.hi) };
  return { lo: tenths(rankValue(rank * PLAYER_BAND.worst)), hi: tenths(rankValue(Math.max(1, rank * PLAYER_BAND.best))) };
}

/** A pick's value: equivalent rank on the curve, discounted per season out, with the pick band. */
export function pickValue(season: number, round: number, teams: number, slot: PickSlot = "mid", now: Date = new Date(), curve: PickCurve = DEFAULT_PICK_CURVE): { rank: number; value: number; lo: number; hi: number } {
  const rank = pickEquivalentRank({ year: season, round, slot }, teams, curve);
  const discount = Math.pow(curve.yearDiscount, pickYearsOut({ year: season, round, slot }, now));
  return { rank, value: tenths(rankValue(rank) * discount), lo: tenths(rankValue(rank * PICK_BAND.worst) * discount), hi: tenths(rankValue(Math.max(1, rank * PICK_BAND.best)) * discount) };
}

/** Dollars a season out are worth a little less, like a pick (trade engine plan 1.1). */
export const dollarsValue = (amount: number, seasonsOut = 0) => tenths(Math.max(0, amount) * DOLLAR_POINTS * Math.pow(DEFAULT_PICK_CURVE.yearDiscount, Math.max(0, seasonsOut)));

/** Shrink a band toward the point value by the league's confidence. */
export function applyConfidence(a: AssetValue, confidence: Confidence): { lo: number; hi: number } {
  const k = CONFIDENCE[confidence] ?? CONFIDENCE.balanced;
  const lo = a.lo ?? a.value, hi = a.hi ?? a.value;
  return { lo: tenths(a.value - (a.value - lo) * k), hi: tenths(a.value + (hi - a.value) * k) };
}

/** Fold priced assets into per-team sides and a verdict. */
export function scoreTrade(assets: AssetValue[], names: (id: string) => string, opts: { confidence?: Confidence } = {}): { sides: SideValue[]; fairness: Fairness } {
  const confidence = opts.confidence ?? "balanced";
  const ids = Array.from(new Set(assets.flatMap((a) => [a.from, a.to])));
  const band = (list: AssetValue[]) => list.reduce((acc, a) => { const b = applyConfidence(a, confidence); return { lo: acc.lo + b.lo, hi: acc.hi + b.hi }; }, { lo: 0, hi: 0 });
  const sides: SideValue[] = ids.map((id) => {
    const sends = assets.filter((a) => a.from === id);
    const receives = assets.filter((a) => a.to === id);
    const out = tenths(sends.reduce((n, a) => n + a.value, 0));
    const inn = tenths(receives.reduce((n, a) => n + a.value, 0));
    const ob = band(sends), ib = band(receives);
    return { franchiseId: id, sends, receives, out, in: inn, net: tenths(inn - out), outLo: tenths(ob.lo), outHi: tenths(ob.hi), inLo: tenths(ib.lo), inHi: tenths(ib.hi) };
  });
  const ranked = [...sides].sort((a, b) => b.net - a.net);
  const top = ranked[0];
  const total = sides.reduce((n, s) => n + s.out, 0);
  const bigger = Math.max(...sides.map((s) => s.out), 0.1);
  const gap = top ? top.net : 0;
  const share = bigger > 0 ? gap / bigger : 0;
  const even = !top || total === 0 || share <= EVEN_SHARE;
  const favorsPct = Math.round(share * 100);
  const score = Math.max(2, Math.min(98, Math.round(50 + (even ? 0 : Math.min(48, share * 120)))));
  // The margin of safety: the favored team's worst case (least in, most out) still comes out ahead.
  const safe = !even && !!top && top.inLo - top.outHi > 0;
  const line = total === 0 ? "Nothing priced yet."
    : even ? `Even deal. ${sides.map((s) => `${names(s.franchiseId)} sends ${s.out}`).join(", ")}.`
    : safe ? `Favors ${names(top.franchiseId)} by ${favorsPct}% (gets ${top.in}, gives ${top.out}). The edge holds at the conservative end of every value band.`
    : `Favors ${names(top.franchiseId)} by ${favorsPct}% (gets ${top.in}, gives ${top.out}), but the edge sits inside the margin of safety. Close to even on a bad day for either side.`;
  return { sides, fairness: { even, favors: even ? null : top.franchiseId, favorsPct: even ? 0 : favorsPct, score, line, safe, confidence } };
}

