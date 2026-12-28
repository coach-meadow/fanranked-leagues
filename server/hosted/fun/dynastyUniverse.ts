/**
 * The dynasty player universe: every non-retired baseball
 * player FanRanked knows, the same pool the draft room and the waiver search
 * already read, so the Players board, the draft and the search agree on who
 * exists. The board used to be built from the Player Values stat lines, which
 * only carry players past the pricing gate (30 PA, 10 IP) with a current MLB
 * line: every prospect, every full-season IL player and every small-sample
 * call-up was missing (1,499 of 2,691 players on Sep 18 2026).
 *
 * `dynastyUniverse` reads the pool. `buildDynastyBoard` is pure: it joins the
 * universe to whatever stat lines and values exist and leaves blanks where
 * they do not, so the tests can prove nobody falls out.
 */
import { clubLabel, isMinorsLevel, isOutsideLevel } from "@shared/baseball/playerLevels";
import { hiddenTwoWayIds, partnerOf, type TwoWayRule } from "../twoWay";
import { slotEligibility } from "./kinds";
import { playerInLeaguePool, type PoolMoves, type PoolSettings } from "@shared/hosted/playerPool";
import type { StatLine } from "../frankPricing";
import type { StatRanks } from "@shared/hosted/statRanks";
import { pointsScore, sumStatLines, type ScoringContext, type StatLine as LedgerLine } from "@shared/hosted/scoringFormats";
import { valueLedgerLine, valueLineCategory, type LineRole } from "@shared/hosted/ledgerLines";
import { roundStat } from "@shared/hosted/numberFormats";

export interface UniversePlayer {
  id: string; name: string; team: string; positions: string[];
  isProspect: boolean; age: number | null; eta: string | null; mlbamId: number | null;
  /** Site dynasty consensus rank; orders the unpriced tail of the board. */
  consensusRank: number | null;
  /** players.level: a college, high school or overseas player sits with the prospects (the Minors chip). */
  level?: string | null;
  /** players.affiliation: the school or overseas club of a player no MLB club holds. */
  affiliation?: string | null;
}

export type BoardPool = "mlb" | "minors" | "il" | "all";
export const BOARD_POOLS: readonly BoardPool[] = ["mlb", "minors", "il", "all"];
export const poolOf = (v: unknown): BoardPool => (BOARD_POOLS as readonly string[]).includes(String(v)) ? (String(v) as BoardPool) : "mlb";

/** Every non-retired baseball player, minus the two-way twin the league's rule hides. */
export async function dynastyUniverse(rule: TwoWayRule = "one"): Promise<UniversePlayer[]> {
  // Loaded on call so the pure board builder tests without a database.
  const { getPlayersWithRankings } = await import("../../storage/players.storage");
  const all = (await getPlayersWithRankings("dynasty")) as any[];
  const hidden = hiddenTwoWayIds(rule);
  const out: UniversePlayer[] = [];
  for (const p of all) {
    if (hidden.has(p.id)) continue;
    const mlb = Number(p.mlbamId);
    const age = Number(p.age);
    out.push({
      id: String(p.id), name: String(p.name ?? p.id), team: String(p.team ?? ""), positions: Array.isArray(p.positions) ? p.positions : [],
      isProspect: !!p.isProspect, age: Number.isFinite(age) && age > 0 ? age : null, eta: p.prospectEta ? String(p.prospectEta) : null,
      mlbamId: Number.isFinite(mlb) && mlb > 0 ? mlb : null,
      consensusRank: Number.isFinite(Number(p.consensusRank)) && Number(p.consensusRank) > 0 ? Number(p.consensusRank) : null,
      level: p.level ? String(p.level) : null,
      affiliation: p.affiliation ? String(p.affiliation) : null,
    });
  }
  return out;
}

/**
 * League stat keys read off a Player Values line, per side of the ball. The
 * ledger keeps hitter and pitcher stats under separate keys (K_B vs K_P, BB vs
 * BB_P, H vs H_P); a value line uses the same field names for both (so, bb),
 * so which key a field answers depends on whose line it is.
 * Reading every weight off every line gave a pitcher's walks the hitter BB
 * weight and scored K_B and K_P off the same strikeouts.
 */
export const HIT_VAL_KEY: Record<string, string> = {
  "1B": "singles", R: "runs", H: "hits", BB: "bb", HR: "hr", RBI: "rbi", SB: "sb", AVG: "avg", OBP: "obp", SLG: "slg", OPS: "ops", "2B": "doubles", "3B": "triples", HBP: "hbp", TB: "tb", K_B: "so",
  NSB: "nsb", CS_B: "cs",
};
export const PITCH_VAL_KEY: Record<string, string> = {
  W: "wins", K_P: "so", K: "so", ERA: "era", WHIP: "whip", K9: "k9", HLD: "holds", SV: "saves", SVHD: "svhld", QS: "qs", IP: "ip", L: "losses", ER: "er",
  BB_P: "bb", H_P: "h", HBP_P: "hbp",
};
/** Both sides, for callers that do not know whose line it is (hitter keys win the shared names). */
export const VAL_KEY: Record<string, string> = { ...PITCH_VAL_KEY, ...HIT_VAL_KEY };


/**
 * A league stat key read off a Player Values line. Value lines carry hits,
 * doubles, triples and homers but no singles, so 1B (and XBH) derive from
 * them on hitter lines. With a role, a key from the other side of the ball
 * reads NaN: a pitcher line has no hitter walks. NaN when missing.
 */
export function valueStat(stats: Record<string, any>, key: string, role?: LineRole): number {
  if (role !== "P" && key === "1B") {
    if (stats.singles != null) return Number(stats.singles);
    if (stats.hits == null) return NaN;
    return Math.max(0, Number(stats.hits) - Number(stats.doubles ?? 0) - Number(stats.triples ?? 0) - Number(stats.hr ?? 0));
  }
  if (role !== "P" && key === "XBH") {
    if (stats.doubles == null && stats.triples == null && stats.hr == null) return NaN;
    return Number(stats.doubles ?? 0) + Number(stats.triples ?? 0) + Number(stats.hr ?? 0);
  }
  const k = (role === "H" ? HIT_VAL_KEY : role === "P" ? PITCH_VAL_KEY : VAL_KEY)[key];
  return k != null ? Number(stats[k]) : NaN;
}

/**
 * Fantasy points for a player's value lines under the league's weights, scored
 * exactly the way the season engine scores ledger totals (pointsScore): each
 * line's fields map to its own side's keys, a two-way player's hitter and
 * pitcher lines sum, and derived stats (1B, XBH, TB, NSB...) come from the sum.
 * Rounded to a tenth for display. A projection passes projectedLedgerLine as
 * `toLedger` (the room board, F4b), so a pitcher's WHIP counts as baserunners.
 */
export function valueLinePoints(lines: { stats: Record<string, any>; role: LineRole }[], weights: Record<string, number>, ctx?: ScoringContext | null, toLedger: (stats: Record<string, any>, role: LineRole) => LedgerLine = valueLedgerLine): number {
  if (!lines.length) return 0;
  const total = sumStatLines(lines.map((l) => toLedger(l.stats ?? {}, l.role)));
  return Math.round(pointsScore(total, weights ?? {}, ctx) * 10) / 10;
}

const RATE_CATS = new Set(["AVG", "OBP", "SLG", "OPS", "ERA", "WHIP", "K9"]);

/** valueStat's own keys for a side: the fields a value line names, plus the singles and extra-base hits it derives. */
export const valueLineOwns = (key: string, role: LineRole) => (role === "H" ? key === "1B" || key === "XBH" || HIT_VAL_KEY[key] != null : PITCH_VAL_KEY[key] != null);

/**
 * One league category off a player's value line, unrounded: a key the value line names (HR, ERA, SV: valueStat) reads
 * as it always has; any other category (K%, NSVH, BB/9, BAA, a league's own formula such as R+RBI) comes from the
 * scoring owner through the ledger lines' owner (valueLineCategory), blank where the line does not state what it reads
 *. Null when the line cannot say. The board, the Projected view, Who's Hot and the
 * player card all read a category this way.
 */
export function valueLineCat(stats: Record<string, any>, cat: string, role: LineRole, ctx?: ScoringContext | null): number | null {
  if (valueLineOwns(cat, role)) {
    const n = valueStat(stats, cat, role);
    return Number.isFinite(n) ? n : null;
  }
  return valueLineCategory(stats, cat, role, ctx);
}

/**
 * One league category off a player's season line, as the Players board shows it (valueLineCat), rounded: a key the
 * value line names keeps its old places (a 5x5 rate three, anything else a tenth); any other category rounds as fmtStat
 * prints it (roundStat). A box score stat the line does not carry (the 2027 feed stats on a 2026 line) is null, never
 * a zero.
 */
export function boardCatValue(stats: Record<string, any>, cat: string, role: LineRole, ctx?: ScoringContext | null): number | null {
  const v = valueLineCat(stats, cat, role, ctx);
  if (v == null) return null;
  if (valueLineOwns(cat, role)) return RATE_CATS.has(cat) ? Math.round(v * 1000) / 1000 : Math.round(v * 10) / 10;
  return roundStat(cat, v, ctx?.custom.get(cat)?.def.precision);
}

export interface DynastyBoardRow {
  id: string; name: string; team: string; positions: string[];
  /** Where a player no MLB club holds plays (his school, overseas club or level), shown in place of his team; null for everyone else (clubLabel). */
  club: string | null;
  rank: number | null; dollars: number | null;
  /** $/162: his line at a 162-game pace, priced like a full season. `dollars` is $ earned to date. */
  rate: number | null;
  /** Net: his line plus replacement production for the playing time he missed (shared/baseball/valueViews.ts). */
  net: number | null;
  /** His rank among his side on Rate and on Net (the Players tab's Gross, Rate or Net picker); null when that read has no price. */
  rateRank: number | null; netRank: number | null;
  /** His rank among hitters and pitchers together on each read (the Players tab's Overall column). */
  overallRank: number | null; overallRateRank: number | null; overallNetRank: number | null;
  /** True when the Player Values engine has no price for him (no line past the gate). */
  unpriced: boolean;
  consensusRank: number | null;
  prospect: boolean; age: number | null; eta: string | null; mlbamId: number | null;
  /** True when he has a current-season MLB line at all (any sample size). */
  hasLine: boolean;
  cats: Record<string, number | null>; seasonCats: Record<string, number | null>; ytd: Record<string, number | null>; points: number;
  /** With `tagPools`: the level pools he belongs to (MLB, Minors, IL), for filtering one cached board per request. */
  lv?: { mlb: boolean; minors: boolean; il: boolean };
  /** With `tagPools`: false when his club is outside the league's player pool (he shows only while rostered). */
  inLeaguePool?: boolean;
}

export interface BoardInputs {
  universe: UniversePlayer[];
  /** Ungated season actuals (the "display" basis). */
  lines: { hitters: StatLine[]; pitchers: StatLine[] };
  /** Player Values under the league's scoring, keyed by player id. */
  values: Map<string, { rank: number; dollars: number; rate?: number | null; net?: number | null; rateRank?: number | null; netRank?: number | null; overallRank?: number | null; overallRateRank?: number | null; overallNetRank?: number | null; kind?: "H" | "P" }>;
  /** Ranks for a site that prices nobody: a player with one shows it, with no dollars. */
  statRanks?: StatRanks | null;
  slot: "H" | "P";
  scope: "fa" | "all";
  pool: BoardPool;
  rostered: Set<string>;
  /** Player ids on the injured list today (drives the IL pool). */
  onIl?: Set<string>;
  /** The league's player pool. Unrostered players outside it never make the board; rostered ones stay visible in the "all" scope. */
  leaguePool?: PoolSettings | null;
  /** Players the commissioner moved in or out of the pool for this league. */
  poolMoves?: PoolMoves | null;
  cats: string[];
  weights: Record<string, number>;
  /** The league's two-way rule: under "one" the hitter record's points add his pitcher twin's line, as the season engine scores him. */
  twoWay?: TwoWayRule;
  /** The league's scoring context (custom categories), passed to the points scorer. */
  ctx?: ScoringContext | null;
  /**
   * Build the whole slot once: ignore scope, pool and the league pool, and
   * tag each row with `lv` and `inLeaguePool` instead, in the Everyone pool's order. The route caches this and
   * narrows it per request.
   */
  tagPools?: boolean;
}

/**
 * The board for one slot: universe LEFT JOIN lines LEFT JOIN values. Priced
 * players lead in value order; the unpriced tail follows in site consensus
 * order, then by name, so a star on the 60-day IL sits where a manager
 * expects him instead of nowhere.
 */
export function buildDynastyBoard(input: BoardInputs): DynastyBoardRow[] {
  const { universe, lines, values, slot, scope, pool, rostered } = input;
  const onIl = input.onIl ?? new Set<string>();
  const cats = input.cats.map((c) => String(c).toUpperCase());
  const weights = input.weights ?? {};
  const lineById = new Map<string, StatLine>();
  for (const l of slot === "H" ? lines.hitters : lines.pitchers) lineById.set(String(l.playerId), l);
  const otherSide = new Set<string>();
  for (const l of slot === "H" ? lines.pitchers : lines.hitters) otherSide.add(String(l.playerId));
  const hitById = new Map<string, StatLine>(), pitchById = new Map<string, StatLine>();
  for (const l of lines.hitters) hitById.set(String(l.playerId), l);
  for (const l of lines.pitchers) pitchById.set(String(l.playerId), l);
  /** Every value line that scores for this board row: his own on both sides, plus the pitcher twin's under the "one" rule. */
  const scoringLines = (id: string): { stats: Record<string, any>; role: LineRole }[] => {
    const out: { stats: Record<string, any>; role: LineRole }[] = [];
    const ids = [id];
    const partner = input.twoWay ? partnerOf(id, input.twoWay) : null;
    if (partner) ids.push(partner);
    for (const pid of ids) {
      const h = hitById.get(pid), pl = pitchById.get(pid);
      if (h) out.push({ stats: h.stats as Record<string, any>, role: "H" });
      if (pl) out.push({ stats: pl.stats as Record<string, any>, role: "P" });
    }
    return out;
  };
  const num = (v: unknown): number | null => { const x = Number(v); return v == null || !Number.isFinite(x) ? null : x; };

  const rows: DynastyBoardRow[] = [];
  const leaguePool = input.leaguePool ?? null;
  const tag = !!input.tagPools;
  // A site with no prospect list flags nobody, and its level says who is in the minors. With a list, a minor leaguer
  // it leaves out stays under the MLB chip.
  const byLevel = !universe.some((p) => p.isProspect);
  for (const p of universe) {
    if (!tag && scope === "fa" && rostered.has(p.id)) continue;
    if (!tag && (leaguePool || input.poolMoves) && !rostered.has(p.id) && !playerInLeaguePool(p, leaguePool, input.poolMoves)) continue;
    const line = lineById.get(p.id) ?? null;
    const hasLine = !!line || otherSide.has(p.id);
    // Slot membership: his positions, or a line on this side of the ball (a two-way record under the "two" rule).
    const elig = slotEligibility(p.positions);
    if (!(slot === "H" ? elig.H : elig.P) && !line) continue;
    // College, high school and overseas players sit with the prospects: the Minors chip, never the MLB one.
    const farm = p.isProspect || isOutsideLevel(p.level) || (byLevel && isMinorsLevel(p.level));
    if (!tag && pool === "mlb" && farm && !hasLine) continue;
    if (!tag && pool === "minors" && !farm) continue;
    if (!tag && pool === "il" && !onIl.has(p.id)) continue;

    const v = values.get(p.id);
    const priced = !!v && (!v.kind || v.kind === slot);
    const place = input.statRanks?.get(p.id);
    const placed = place?.kind === slot ? place : null;
    const stats: Record<string, any> = line?.stats ?? {};
    const cat: Record<string, number | null> = {};
    for (const c of cats) cat[c] = line ? boardCatValue(stats, c, slot, input.ctx) : null;
    const points = line ? valueLinePoints(scoringLines(p.id), weights, input.ctx) : 0;
    const g = line ? num(stats.games ?? stats.g ?? stats.gp ?? stats.G) : null;
    const lead: Record<string, number | null> = slot === "H" ? { H: line ? num(stats.hits) : null, AB: line ? num(stats.ab) : null } : { IP: line ? num(stats.ip) : null };
    rows.push({
      id: p.id, name: p.name, team: p.team, club: clubLabel(p), positions: p.positions,
      rank: priced ? v!.rank : placed?.rank ?? null, dollars: priced ? v!.dollars : null, rate: priced ? v!.rate ?? null : null, net: priced ? v!.net ?? null : null,
      rateRank: priced ? v!.rateRank ?? null : null, netRank: priced ? v!.netRank ?? null : null,
      overallRank: priced ? v!.overallRank ?? null : placed?.overallRank ?? null, overallRateRank: priced ? v!.overallRateRank ?? null : null, overallNetRank: priced ? v!.overallNetRank ?? null : null, unpriced: !priced,
      consensusRank: p.consensusRank, prospect: p.isProspect, age: p.age, eta: p.eta, mlbamId: p.mlbamId, hasLine,
      cats: cat, seasonCats: cat, ytd: { ...lead, ...cat, G: g }, points,
      ...(tag ? { lv: { mlb: !(farm && !hasLine), minors: !!farm, il: onIl.has(p.id) }, inLeaguePool: playerInLeaguePool(p, leaguePool, input.poolMoves) } : {}),
    });
  }
  const byConsensus = (a: DynastyBoardRow, b: DynastyBoardRow) => (a.consensusRank ?? 1e9) - (b.consensusRank ?? 1e9) || a.name.localeCompare(b.name);
  // The Minors pool reads like a prospect list: site consensus first, so the top prospect leads even when a
  // journeyman with a September cup of coffee carries a (negative) price. Every other pool leads with value.
  if (pool === "minors" && !tag) rows.sort((a, b) => byConsensus(a, b) || (a.rank ?? 1e9) - (b.rank ?? 1e9));
  else rows.sort((a, b) => (a.rank != null || b.rank != null ? (a.rank ?? 1e9) - (b.rank ?? 1e9) : 0) || byConsensus(a, b));
  return rows;
}
