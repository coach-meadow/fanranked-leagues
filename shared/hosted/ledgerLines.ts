/**
 * A player's value or projection line (the Player Values shape: ab, hits,
 * runs, ip, so, era, ...) turned into the ledger's stat keys (AB, H, R,
 * OUTS, K_P, ER, ...), so the baseball scoring owner
 * (`scoringFormats.ts`: pointsScore, rotoStandings, h2hCategories,
 * derivedStat) can score it. Pure. The server's team page, player card and
 * draft room stats read lines this way, and the mock draft room (client) and
 * its saved-draft recap (server) both build projected ledger lines with
 * `projectedLedgerLine`. The draft room's Last 3 Years combines several
 * seasons' lines per player with `combinedSeasonLedger`.
 */
import { categoryInputs, derivedStat, knownCategoryValue, sumStatLines, type ScoringContext, type StatLine } from "./scoringFormats";
import { STAT_CATALOG, STATCAST_KEYS, isKnownStat } from "./statCatalog";
import { finite } from "./jsonRead";

export type LineRole = "H" | "P";

type Vals = Record<string, number | null | undefined>;
const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** The ledger keys every value line fills, by side, and the value line field each reads (a missing field reads 0). */
const REQUIRED_HIT: Record<string, string> = {
  AB: "ab", H: "hits", "2B": "doubles", "3B": "triples", HR: "hr", R: "runs", RBI: "rbi", SB: "sb", CS_B: "cs", BB: "bb", K_B: "so", HBP: "hbp", SF: "sf",
};
/** OUTS reads the innings (a decimal in thirds) and keeps outs. */
const REQUIRED_PITCH: Record<string, string> = {
  OUTS: "ip", ER: "er", K_P: "so", W: "wins", L: "losses", SV: "saves", HLD: "holds", QS: "qs", BB_P: "bb", H_P: "h", HBP_P: "hbp",
};
/**
 * Ledger keys a value line carries only when it states them (P5: the season line from the statsapi split states
 * them, a projection usually does not). A key the line leaves out stays out, so a stat derived when absent (PA from
 * its parts) still derives.
 */
const OPTIONAL_HIT: Record<string, string> = {
  PA: "pa", IBB: "ibb", GIDP: "gidp", SAC: "sac", LOB: "lob",
  GO_B: "go", AO_B: "ao", MHG: "mhg", GSH: "gsh", WOH: "woh", E: "e", A: "a", PO: "po", CH: "ch", PB: "pb", SB_C: "sbc", CS_C: "csc",
};
const OPTIONAL_PITCH: Record<string, string> = {
  HR_P: "hra", BS: "bs", CG: "cg", SHO: "sho", G_P: "gp", GS: "gs", GF: "gf", SVO: "svo", R_P: "r", IBB_P: "ibb",
  WP: "wp", BK: "bk", TBF: "tbf", PC: "pc",
  // At-bats against (the statsapi split's atBats, as the box score ingest records AB_P): BAA (OAVG) is H_P over it.
  AB_P: "aba",
  IR: "ir", IRS: "irs", SB_P: "sba", CS_P: "csa", PKO_P: "pko", GO_P: "go", AO_P: "ao", STR: "str", RW: "rw", QA: "qa", QA3: "qa3",
  "2B_P": "d2a", "3B_P": "d3a", GIDP_P: "gidp",
};
/** One side's plain counts, ledger key to value line field; innings are not one (OUTS reads them in thirds). */
export const lineCounts = (role: LineRole): Record<string, string> => {
  const { OUTS: _innings, ...rest } = role === "H" ? { ...REQUIRED_HIT, ...OPTIONAL_HIT } : { ...REQUIRED_PITCH, ...OPTIONAL_PITCH };
  return rest;
};
const filled = (s: Vals, keys: Record<string, string>): StatLine => Object.fromEntries(Object.entries(keys).map(([key, field]) => [key, n(s[field])]));
const withStated = (line: StatLine, s: Vals, keys: Record<string, string>): StatLine => {
  for (const [key, field] of Object.entries(keys)) { const v = s[field]; if (finite(v)) line[key] = v; }
  return line;
};

/** A hitter's value line as ledger keys. */
export function hitterLedgerLine(s: Vals): StatLine {
  return withStated(filled(s, REQUIRED_HIT), s, OPTIONAL_HIT);
}

/** A pitcher's value line as ledger keys. IP arrives as a decimal in thirds (5.333); the ledger keeps outs. */
export function pitcherLedgerLine(s: Vals): StatLine {
  const line = filled(s, REQUIRED_PITCH);
  line.OUTS = Math.round(line.OUTS * 3);
  return withStated(line, s, OPTIONAL_PITCH);
}

/** One value line in the ledger's keys for its side, so the season engine's scorer reads it. */
export function valueLedgerLine(stats: Record<string, any>, role: LineRole): StatLine {
  return role === "H" ? hitterLedgerLine(stats) : pitcherLedgerLine(stats);
}

/**
 * The box score stats a side's value line has no field for at all: the rare feats, Statcast, and every
 * stat of the other side (a batting line states no wins, a pitching line no runs batted in).
 */
const BOX_STATS: readonly string[] = [...STAT_CATALOG.filter((s) => s.source === "feed").map((s) => s.key), ...STATCAST_KEYS];
const UNMAPPED: Record<LineRole, readonly string[]> = {
  H: BOX_STATS.filter((k) => !(k in REQUIRED_HIT) && !(k in OPTIONAL_HIT)),
  P: BOX_STATS.filter((k) => !(k in REQUIRED_PITCH) && !(k in OPTIONAL_PITCH)),
};

/**
 * The ledger keys a value line does not state, for its side: a field it leaves out (a projection's walks allowed and
 * blown saves, an older season's at-bats against) and every box score stat a value line never carries. valueLedgerLine
 * reads such a key as 0 or leaves it off, so a category that reads one has no value from this line (knownCategoryValue).
 */
export function unstatedKeys(stats: Record<string, unknown> | null | undefined, role: LineRole): string[] {
  const s = stats ?? {};
  const missing = (keys: Record<string, string>) => Object.entries(keys).filter(([, field]) => !finite(s[field])).map(([key]) => key);
  return role === "H"
    ? [...missing(REQUIRED_HIT), ...missing(OPTIONAL_HIT), ...UNMAPPED.H]
    : [...missing(REQUIRED_PITCH), ...missing(OPTIONAL_PITCH), ...UNMAPPED.P];
}

/** The value line fields a category names straight beyond the ledger maps: the rates (in lower case) and innings. */
const LINE_FIELDS: Record<LineRole, Record<string, string>> = {
  H: { AVG: "avg", OBP: "obp", SLG: "slg", OPS: "ops" },
  P: { ERA: "era", WHIP: "whip", K9: "k9", BB9: "bb9", HR9: "hr9", IP: "ip" },
};

/**
 * The value line field a league category reads straight off, for one side: R is runs, K_P (or a bare K) is a pitcher's
 * so, AVG is avg, IP is ip. The player page's tables (season stats, game log, splits) name their columns in these
 * fields, so the player card can mark the league's own columns on them. Null where the category is no
 * single field (NSB, TB, K%, a league's own formula) or is the other side's.
 */
export function categoryLineField(cat: string, role: LineRole): string | null {
  const up = String(cat).toUpperCase();
  const key = up === "K" ? "K_P" : up;
  const maps = role === "H" ? [REQUIRED_HIT, OPTIONAL_HIT, LINE_FIELDS.H] : [REQUIRED_PITCH, OPTIONAL_PITCH, LINE_FIELDS.P];
  for (const m of maps) if (m[key]) return m[key];
  return null;
}

/** The value line fields of every league category on one side (categoryLineField), for marking a table's columns. */
export function categoryLineFields(cats: readonly string[], role: LineRole): Set<string> {
  return new Set(cats.map((c) => categoryLineField(c, role)).filter((f): f is string => f != null));
}

/**
 * A ledger line (a range row of the player card: its counting stats in ledger keys) back in the value line's fields,
 * the season stats table's names: H is hits, K_B a hitter's so, OUTS a pitcher's innings in thirds. The rates come from
 * `rates`, keyed by category (AVG, ERA), as the card's row already states them; one it leaves blank stays out.
 */
export function ledgerValueLine(line: StatLine, rates: Record<string, number | null | undefined>, role: LineRole): Record<string, number> {
  const maps = role === "H" ? [REQUIRED_HIT, OPTIONAL_HIT] : [REQUIRED_PITCH, OPTIONAL_PITCH];
  const out: Record<string, number> = {};
  for (const m of maps) for (const [key, field] of Object.entries(m)) { const v = line[key]; if (finite(v)) out[field] = key === "OUTS" ? v / 3 : v; }
  for (const [cat, field] of Object.entries(LINE_FIELDS[role])) { const v = rates[cat]; if (finite(v)) out[field] = v; }
  return out;
}

/** The rates a value line states itself, keyed the way the league's categories are, so a row shows the player's real AVG/OBP/ERA even where a component (sac flies in the season table) is missing. */
export function statedRates(s: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  const pairs: [string, string][] = [["AVG", "avg"], ["OBP", "obp"], ["SLG", "slg"], ["OPS", "ops"], ["ERA", "era"], ["WHIP", "whip"]];
  for (const [cat, key] of pairs) { const v = s[key]; if (finite(v)) out[cat] = v; }
  return out;
}

/**
 * One player's line in the league's categories: a rate the source states (the season table has no sac flies
 * for OBP) wins, else the category is derived from the line. `unknown` names the stats a line built from a value line
 * does not state (unstatedKeys): a category reading one is blank, never a false zero. A ledger line passes none: a stat missing there did not happen. The team page's
 * stat columns, the trade table's roster rows and every value line read (valueLineCategory) read this.
 * No line at all (a projected period with no projection for him) leaves every category blank, never zero.
 */
export function catStats(cats: readonly string[], line: StatLine | null, rates: Record<string, number> | undefined, ctx: ScoringContext | null, unknown?: Iterable<string>): Record<string, number | null> {
  if (!line) return Object.fromEntries(cats.map((c) => [c, null]));
  const missing = new Set(unknown ?? []);
  return Object.fromEntries(cats.map((c) => [c, rates?.[c] ?? knownCategoryValue(c, line, missing, ctx)]));
}

/**
 * One league category off a player's value line (the Player Values shape: a season, a date range, a game or a
 * projection), as the scoring owner computes it from the line's ledger keys: K% off his strikeouts and plate
 * appearances, NSVH off saves, holds and blown saves, BAA off hits over at-bats against, a league's own formula
 * (R+RBI). A rate the line states wins (statedRates). Null when the line does not state what the category reads.
 */
export function valueLineCategory(stats: Record<string, any>, cat: string, role: LineRole, ctx?: ScoringContext | null): number | null {
  // A key that is neither a stat nor one of the league's formulas (a custom category read without the league's
  // settings) has nothing to read.
  if (!ctx?.custom.has(cat) && !isKnownStat(cat)) return null;
  return catStats([cat], valueLedgerLine(stats, role), statedRates(stats), ctx ?? null, unstatedKeys(stats, role))[cat];
}

const FIELD_OF: Record<LineRole, Record<string, string>> = { H: { ...REQUIRED_HIT, ...OPTIONAL_HIT }, P: { ...REQUIRED_PITCH, ...OPTIONAL_PITCH } };
/** The value line fields a category is worked out from (BB/9: bb and ip), whether or not a line has them. */
export const categoryLineInputs = (cat: string, role: LineRole): string[] => categoryInputs(cat).map((k) => FIELD_OF[role][k]).filter(Boolean);
/**
 * Several categories off one value line, each the value valueLineCategory gives. It asks only about the stats those
 * categories read, not every stat a line can leave out: the season simulator reads a line for every team in each of
 * 10,000 seasons.
 */
export function valueLineCategories(stats: Record<string, any>, cats: readonly string[], role: LineRole): Record<string, number | null> {
  const line = valueLedgerLine(stats, role), rates = statedRates(stats), fields = FIELD_OF[role];
  return Object.fromEntries(cats.map((c) => [c, rates[c] ?? (categoryInputs(c).every((k) => finite(stats[fields[k]])) ? derivedStat(c, line) : null)]));
}

/**
 * One side's lines from several seasons as one line. Every counting stat is summed (sumStatLines) and every rate
 * derives afterwards from the summed parts (derivedStat: AVG = H/AB, OBP and SLG from the summed hits, walks and
 * bases, ERA = 27·ER/OUTS, WHIP from BB_P + H_P over OUTS), never as an average of the seasons' rates. A key that
 * only some lines state (PA, IBB, HR_P: the stated-only keys above) is left out unless every line states it, so a
 * partial sum never reads as the whole. Null with no lines.
 */
export function combineLedgerLines(lines: readonly StatLine[]): StatLine | null {
  if (lines.length === 0) return null;
  const sum = sumStatLines([...lines]);
  for (const k of Object.keys(sum)) if (!lines.every((l) => k in l)) delete sum[k];
  return sum;
}

/** A value line as a season read answers it (getValueLines: the Player Values shape, by pool id). */
export interface ValueLineLike { playerId: string; stats: Record<string, unknown> | null | undefined }
/** One season's value lines, a side each. */
export interface SeasonValueLines { hitters: readonly ValueLineLike[]; pitchers: readonly ValueLineLike[] }
/** Combined lines in ledger keys by player id, a side each. */
export interface CombinedLedger { hitters: Record<string, StatLine>; pitchers: Record<string, StatLine> }

/**
 * Several seasons' value lines combined per player and side, in ledger keys (the draft room's Last 3 Years, Nov
 * 2026): a player's batting seasons into one hitter line and his pitching seasons into one pitcher line
 * (combineLedgerLines), never one side into the other. A two-way player's records already sit apart by id
 * (routeTwoWayRecord), so each record keeps its own side. A player keeps the seasons he has (two of three combine
 * two); a player with none has no line. A season that lists a player twice on one side reads his last line there,
 * as one season's book does.
 */
export function combinedSeasonLedger(seasons: readonly SeasonValueLines[]): CombinedLedger {
  const side = (lists: readonly (readonly ValueLineLike[])[], role: LineRole): Record<string, StatLine> => {
    const byId = new Map<string, StatLine[]>();
    for (const list of lists) {
      const season = new Map<string, StatLine>();
      for (const l of list) if (l?.playerId && l.stats) season.set(l.playerId, valueLedgerLine(l.stats, role));
      for (const [id, line] of season) byId.set(id, [...(byId.get(id) ?? []), line]);
    }
    const out: Record<string, StatLine> = {};
    for (const [id, lines] of byId) out[id] = combineLedgerLines(lines)!;
    return out;
  };
  return { hitters: side(seasons.map((s) => s.hitters), "H"), pitchers: side(seasons.map((s) => s.pitchers), "P") };
}

/** Walks' share of a pitcher's baserunners (BB / (BB + H)) when his line has none to read: about the league rate. */
export const DEFAULT_WALK_SHARE = 0.27;

const num = (v: unknown): number | null => { const x = Number(v); return v == null || !Number.isFinite(x) ? null : x; };

/**
 * One projected line with its rates recomputed from projected components:
 * AVG = H/AB, OBP = (H+BB+HBP)/(AB+BB+HBP+SF), SLG = TB/AB, OPS; a pitcher's ER
 * from the projected ERA at the projected innings, ERA = ER*9/IP, K/9. A
 * hitter without a season mix (under 60 PA) keeps the engine's stated AVG and
 * leaves OBP and SLG blank rather than invent them.
 */
export function enrichProjected(stats: Record<string, any>, role: LineRole): Record<string, number | null> {
  const s: Record<string, number | null> = {};
  for (const [k, v] of Object.entries(stats ?? {})) s[k] = num(v);
  if (role === "H") {
    const ab = s.ab, h = s.hits;
    if (ab != null && ab > 0 && h != null) {
      const d2 = s.doubles ?? 0, d3 = s.triples ?? 0, hr = s.hr ?? 0, bb = s.bb ?? 0, hbp = s.hbp ?? 0;
      const singles = Math.max(0, h - d2 - d3 - hr);
      const tb = singles + 2 * d2 + 3 * d3 + 4 * hr;
      s.singles = singles; s.tb = tb;
      s.avg = h / ab;
      s.slg = tb / ab;
      if (s.bb != null) {
        const den = ab + bb + hbp + (s.sf ?? 0);
        s.obp = den > 0 ? (h + bb + hbp) / den : null;
        s.ops = s.obp != null ? s.obp + s.slg : null;
      }
    } else {
      s.obp = null; s.slg = null; s.ops = null;
    }
  } else {
    const ip = s.ip;
    if (ip != null && ip > 0) {
      if (s.era != null) { s.er = (s.era * ip) / 9; s.era = (s.er * 9) / ip; }
      if (s.so != null) s.k9 = (s.so * 9) / ip;
    } else {
      s.era = null; s.whip = null; s.k9 = null;
    }
    if (s.saves != null || s.holds != null) s.svhld = (s.saves ?? 0) + (s.holds ?? 0);
    if (s.wins != null || s.qs != null) s.wqs = (s.wins ?? 0) + (s.qs ?? 0);
  }
  return s;
}

/**
 * One projected line in ledger keys, ready for the scoring owner
 * (pointsScore / rotoStandings / h2hCategories): enrichProjected, then the
 * side's ledger mapping. Frank projects a pitcher's WHIP but not his walks
 * and hits, so when the line has only the rate its baserunners (WHIP x IP)
 * split into BB_P and H_P at the default walk share; WHIP then derives back
 * exactly from the components. Used by the mock draft recap (P1 item 2) and
 * the mock draft room's Pick Impact.
 */
export function projectedLedgerLine(stats: Record<string, any>, role: LineRole): StatLine {
  const s = enrichProjected(stats, role);
  if (role === "P" && s.bb == null && s.h == null && s.whip != null && s.ip != null && s.ip > 0) {
    const baserunners = s.whip * s.ip;
    s.bb = baserunners * DEFAULT_WALK_SHARE;
    s.h = baserunners - s.bb;
  }
  return valueLedgerLine(s, role);
}
