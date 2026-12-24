import { isPitcherStat, scoredWeightKeys, statShort, type ScoringContext } from "./scoringFormats";

/** The one category order for every screen. A league's saved list is in the order the commissioner clicked
 *  the boxes, so views sort through here rather than trusting it.
 */
export const HIT_ORDER = ["R", "H", "1B", "2B", "3B", "HR", "XBH", "TB", "RBI", "SB", "CS_B", "NSB", "BB", "IBB", "HBP", "K_B", "AB", "PA", "SF", "SAC", "GIDP", "LOB", "E", "A", "PO", "AVG", "OBP", "SLG", "OPS", "ISO", "BABIP", "KPCT", "BBPCT"];
// The ratio stats close each line, hitters and pitchers alike.
export const PIT_ORDER = ["IP", "W", "L", "NW", "K_P", "K", "HLD", "SV", "BS", "SVO", "NSV", "SVHD", "NSVH", "QS", "WQS", "G_P", "GS", "GF", "CG", "SHO", "ER", "R_P", "H_P", "BB_P", "IBB_P", "HBP_P", "HR_P", "WP", "BK", "TBF", "PC", "ERA", "WHIP", "K9", "H9", "BB9", "HR9", "KBB"];
export const orderCats = (cats: string[], slot: "H" | "P") => {
  const order = slot === "H" ? HIT_ORDER : PIT_ORDER;
  const rank = (c: string) => { const i = order.indexOf(c.toUpperCase()); return i < 0 ? order.length : i; };
  return cats.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c);
};
/**
 * The categories a scored line shows after its lead cell (H/AB for hitters, IP for pitchers), each once, in the one
 * order. The pitchers' lead already shows his innings, so a league that scores IP does not get a second IP column
 *. Every table that puts a category beside the
 * lead reads its categories through here.
 */
export const catsAfterLead = (cats: readonly string[], slot: "H" | "P"): string[] =>
  orderCats(Array.from(new Set(cats)).filter((c) => !(slot === "P" && String(c).toUpperCase() === "IP")), slot);
/** The phone Players tab's two-line rows: catsAfterLead, and a hitter's singles sit inside his hits, so 1B does not
 *  repeat either.
 */
export const lineCats = (cats: string[], slot: "H" | "P") => catsAfterLead(cats.filter((c) => !(slot === "H" && c.toUpperCase() === "1B")), slot);
/** A mixed list the way the standings read it: hitting categories first, then pitching, each in canonical order. */
export const orderAllCats = (cats: string[], sctx?: ScoringContext | null) => [...orderCats(cats.filter((c) => !isPitcherStat(String(c), sctx)), "H"), ...orderCats(cats.filter((c) => isPitcherStat(String(c), sctx)), "P")];

/**
 * A points league's values as two lists, hitting and pitching, each in the one stat order with a sign on every value:
 * "R +1, H +1, ... K -0.5" and "IP +3, W +5, L -4, K +1, ...". A stat worth 0 does not score and is left out. The
 * Rules tab's Hitting Points and Pitching Points rows and the Ask box's answer card read it (audits SA4, VW4 and SA5,
 * Dec 4 2026): one line in stored key order mixed the sides and printed batter and pitcher strikeouts both as "K".
 */
export function pointValuesBySide(weights: Readonly<Record<string, number>> | null | undefined, sctx?: ScoringContext | null): { hitting: string; pitching: string } {
  const rows = pointValueRows(weights, sctx);
  const side = (pitching: boolean) => rows.filter((r) => isPitcherStat(r.key, sctx) === pitching).map((r) => `${r.label} ${r.points}`).join(", ");
  return { hitting: side(false), pitching: side(true) };
}

/** Every stat a points league scores, in the one stat order, with its label and its signed value. */
export function pointValueRows(weights: Readonly<Record<string, number>> | null | undefined, sctx?: ScoringContext | null): { key: string; label: string; points: string }[] {
  const w = weights && typeof weights === "object" ? weights : {};
  const signed = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? `+${n}` : String(v); };
  return orderAllCats(scoredWeightKeys(w), sctx).map((key) => ({ key, label: statShort(key, sctx), points: signed(w[key]) }));
}
