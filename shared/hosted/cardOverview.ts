/**
 * The league player card's Overview tab. Every rule and every word the Overview prints lives here; the card (client/src/pages/hosted/fun/cardOverview)
 * draws what these return. Pure: no React, no I/O. The in-season half (Right Now, Stats by Range, This Week, Recent
 * Games) is cardOverviewInSeason.ts.
 *
 * The Overview reads the player page's public reads beside the card's own profile, each on its own (a failed read shows
 * in its own section and never blocks the card): GET /api/players/page/:id (staff, dynasty and redraft ranks), /seven-year
 * (his age each season), /board-history?mode=dynasty (every board's rank now and its line), /stats and
 * /stat-percentiles (his last season and its MLB percentiles), /news, /api/blog/by-player/:id, /in-my-leagues and
 * /market-adp; and one league read, the card's /seven-year. Every board rank it prints carries the board's name, and the card links the name to the board's own page
 * (shared/rankings/sourceCredit.ts).
 */
import { isMlbOffseason, lastCompletedMlbSeason } from "./calendar";
import { ET_ZONE } from "./etTime";
import { fmtValue } from "./money";
import { fmtStat } from "./numberFormats";
import { countWord } from "./ordinal";
import { isPitcherStat, statShort, derivedStat, knownCategoryValue, type ScoringContext } from "./scoringFormats";
import { unstatedKeys, valueLedgerLine } from "./ledgerLines";
import { boxHasSide, type SeasonBox } from "./seasonBox";
import { LOWER_IS_BETTER, num, percentileBand, percentileTone, type PercentileBand, type StatSeason } from "../playerStatsCard";
import { shownOnLeagueCard, sourcePageUrl } from "../rankings/sourceCredit";
import type { BoardHistory, PlayerInMyLeagues, PlayerPagePayload } from "../baseball/playerPage";
import type { PlayerSevenYear } from "../baseball/sevenYearSeasons";
import type { PlayerNewsItem } from "../models/playerNews";
import type { ArticleHit } from "../blog/articlePlayers";
import { andList, capFirst } from "../words";

/* ------------------------------------------------------------------ the view ---- */

/** Which Overview shows: in season from Opening Day through the last regular-season game, the offseason view otherwise. */
export type OverviewView = "offseason" | "in_season";
export function overviewView(today: string): OverviewView {
  return isMlbOffseason(today) ? "offseason" : "in_season";
}
/** The MLB season the Overview's line, Statcast and percentiles are of: the last one played in the offseason, this one in season. */
export function overviewStatSeason(today: string): number {
  return overviewView(today) === "offseason" ? lastCompletedMlbSeason(today) : Number(today.slice(0, 4));
}

/* ---------------------------------------------------------------- the tiles ---- */

export type Tone = "good" | "bad" | null;
/** One tile: a label, the big value, the line under it and the value's tone. */
export interface OverviewTile { label: string; value: string; sub: string | null; tone: Tone }

/** /api/players/:id/market-adp: his market ADP off the ADP board (server/baseball/adpHistory.ts playerMarketAdp). */
export interface PlayerMarketAdp {
  /** The board's blend: NFBC's when it has one, else the mean of the rest. */
  adp: number;
  /** Each counted feed's own ADP, by feed name (NFBC, Fantrax, ESPN, CBS). */
  bySite: Record<string, number>;
  /** The same feeds in the ADP site menu's order (NFBC, Fantrax, ESPN, CBS) with the day each feed was last read: the
   *  card's Rankings tab, ADP by Site.
   */
  sites: { site: string; adp: number; asOf: string | null }[];
}

/** The feeds in the order the Market ADP tile names them; NFBC is the sharpest market, so it leads and keeps two places. */
const ADP_SITES = ["NFBC", "Fantrax", "ESPN", "CBS"] as const;
const adpSiteText = (site: string, v: number) => `${site} ${site === "NFBC" ? v.toFixed(2) : v.toFixed(1)}`;

const ord = (n: number | null | undefined): string => (n == null || !Number.isFinite(n) ? "-" : `#${Math.round(n)}`);
const thousands = (n: number) => Math.round(n).toLocaleString("en-US");

/**
 * The six rank tiles across the top of the offseason Overview: Staff Board, Dynasty Consensus, Redraft Consensus,
 * Market ADP, This League (his season value and rank in this league's own pool) and Frank Seven-Year. A read that has
 * not come back (null) leaves its tile at a dash with no line under it, so the row keeps its shape while it loads.
 */
export function rankTiles(o: {
  page: PlayerPagePayload | null | undefined;
  adp: PlayerMarketAdp | null | undefined;
  /** The card's `values` (his season Player Values in this league) and the season they are of. */
  league: { dollars: number; rank: number | null } | null | undefined;
  leagueSeason: number | null | undefined;
  /** Frank's seven seasons in this league's settings (the card's league read). */
  seven: CardSevenYear | null | undefined;
  /** False while a read is still out: its tile reads a dash with no line. */
  loaded: { page: boolean; adp: boolean; seven: boolean };
}): OverviewTile[] {
  const h = o.page?.header;
  const staff = h?.staff ?? null;
  const pos = o.page?.summary?.primaryPos ?? null;
  const vs = staff?.vsConsensus ?? null;
  const staffTile: OverviewTile = !o.loaded.page ? { label: "Staff Board", value: "-", sub: null, tone: null }
    : staff ? {
      label: "Staff Board",
      value: ord(staff.rank),
      sub: [staff.posRank != null && pos ? `${pos} #${staff.posRank}` : null, vs ? (vs.direction === "even" ? "Even with consensus" : `${vs.spots} ${vs.spots === 1 ? "spot" : "spots"} ${vs.direction} consensus`) : null].filter(Boolean).join(" · ") || null,
      tone: vs?.direction === "above" ? "good" : null,
    } : { label: "Staff Board", value: "-", sub: "Not on the staff board", tone: null };
  const dyn = h?.dynasty;
  const dynTile: OverviewTile = {
    label: "Dynasty Consensus",
    value: ord(o.page?.comparison?.ordinalDynasty),
    sub: !o.loaded.page ? null : dyn && dyn.boards > 0
      ? [dyn.averageRank != null ? `Avg ${dyn.averageRank.toFixed(1)}` : null, `${dyn.boards} ${dyn.boards === 1 ? "board" : "boards"}`, dyn.range ? `range ${dyn.range.min} to ${dyn.range.max}` : null].filter(Boolean).join(" · ")
      : "No dynasty board ranks him",
    tone: null,
  };
  const live = o.page?.summary?.redraftLive ?? null;
  const liveBoards = h?.redraft?.redraftLiveMedian?.liveBoards ?? live?.boardsRanking ?? 0;
  const redraftTile: OverviewTile = {
    label: "Redraft Consensus",
    value: ord(live?.rank ?? h?.redraft?.redraftLiveMedian?.median),
    sub: !o.loaded.page ? null : liveBoards > 0 ? `Median of ${liveBoards} live ${liveBoards === 1 ? "board" : "boards"}` : "No live redraft board ranks him",
    tone: null,
  };
  const sites = o.adp ? ADP_SITES.filter((s) => o.adp!.bySite[s] != null).map((s) => adpSiteText(s, o.adp!.bySite[s])) : [];
  const adpTile: OverviewTile = {
    label: "Market ADP",
    value: o.adp ? o.adp.adp.toFixed(1) : "-",
    sub: !o.loaded.adp ? null : o.adp ? (sites.join(" · ") || null) : "Not in the draft market yet",
    tone: null,
  };
  const leagueTile: OverviewTile = {
    label: o.leagueSeason ? `This League, ${o.leagueSeason}` : "This League",
    value: o.league ? fmtValue(o.league.dollars) : "-",
    sub: o.league?.rank != null ? `#${o.league.rank} of all players here` : "No value in this league yet",
    tone: null,
  };
  const s = o.seven;
  const has = !!s?.seasons.length;
  const sevenTile: OverviewTile = {
    label: "Frank Seven-Year",
    value: has ? `$${Math.round(sevenTotal(s!))}` : "-",
    sub: !o.loaded.seven ? null : has ? SEVEN_BASIS_WORDS[s!.basis] : "Not in Frank's seven-year set",
    tone: null,
  };
  return [staffTile, dynTile, redraftTile, adpTile, leagueTile, sevenTile];
}

/* ------------------------------------------------- his season in the league's categories ---- */

/** The stats-payload field a league category reads, where the two name it differently (percentiles share these keys). */
const CAT_FIELD: Record<string, string> = {
  R: "runs", HR: "hr", RBI: "rbi", SB: "sb", H: "hits", "2B": "doubles", "3B": "triples", BB: "bb", K_B: "so", CS_B: "cs",
  AVG: "avg", OBP: "obp", SLG: "slg", OPS: "ops", ISO: "iso",
  W: "wins", L: "losses", SV: "saves", HLD: "holds", QS: "qs", K_P: "so", BB_P: "bb", ERA: "era", WHIP: "whip", K9: "k9", IP: "ip",
};

/**
 * His MLB percentile in one league category (0 to 100, already flipped where lower is better), off one season's
 * percentiles: the field the stats payload names the category by. Null for a category with no such field (a league's
 * own) or with no percentile that season.
 */
export function categoryPercentile(cat: string, pct: Record<string, number> | null | undefined): number | null {
  const field = CAT_FIELD[cat];
  const v = field != null ? pct?.[field] : undefined;
  return v != null && Number.isFinite(v) ? v : null;
}

/** His MLB percentile in each category given that has one (categoryPercentile); one with none is left out. */
export function categoryPercentiles(cats: readonly string[], pct: Record<string, number> | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const cat of cats) { const v = categoryPercentile(cat, pct); if (v != null) out[cat] = v; }
  return out;
}

/** One tile of the season line: the category, his value, and its MLB percentile band (null: unshaded). */
export interface SeasonCatTile { cat: string; label: string; value: string; band: PercentileBand | null }

/** His categories in this league, his side only (a hitter's hitting categories, a pitcher's pitching ones), in the league's order. */
export function sideCategories(cats: readonly string[], pitcher: boolean, sctx?: ScoringContext | null): string[] {
  return cats.filter((c) => isPitcherStat(c, sctx) === pitcher);
}

/**
 * His last season in this league's categories, each shaded by its MLB percentile that season (percentileBand, the stats
 * table's bands). Every category reads FanRanked's own box score ledger for the season;
 * where the ledger has no line for him or never recorded a category's inputs that season, the stats payload's season
 * row. A category neither holds reads "-", never a 0 the row did not state (knownCategoryValue). Null when he has no
 * season at all.
 */
export function seasonCategoryLine(o: {
  cats: readonly string[];
  pitcher: boolean;
  sctx?: ScoringContext | null;
  season: number;
  rows: readonly StatSeason[] | null | undefined;
  percentiles: Record<string, Record<string, number>> | null | undefined;
  box?: SeasonBox | null;
}): { tiles: SeasonCatTile[]; playingTime: string } | null {
  const row = (o.rows ?? []).find((r) => Number(r.season) === o.season);
  const box = o.box && Number(o.box.season) === o.season && boxHasSide(o.box.line, o.pitcher) ? o.box : null;
  if (!row && !box) return null;
  const pct = o.percentiles?.[String(o.season)] ?? {};
  const role = o.pitcher ? "P" : "H";
  const ledger = row ? valueLedgerLine(row as Record<string, unknown>, role) : null;
  const rowUnknown = row ? unstatedKeys(row as Record<string, unknown>, role) : [];
  const fromRow = (cat: string): number | null => {
    if (!row || !ledger) return null;
    const field = CAT_FIELD[cat];
    return field != null && row[field] != null ? num(row[field]) : knownCategoryValue(cat, ledger, rowUnknown, o.sctx);
  };
  const tiles = sideCategories(o.cats, o.pitcher, o.sctx).map((cat) => {
    const v = (box ? knownCategoryValue(cat, box.line, box.unknown, o.sctx) : null) ?? fromRow(cat);
    return { cat, label: statShort(cat, o.sctx), value: fmtStat(cat, v), band: percentileBand(categoryPercentile(cat, pct)) };
  });
  const pt = o.pitcher
    ? `${fmtStat("IP", row ? num(row.ip) : derivedStat("IP", box!.line, o.sctx))} IP`
    : `${thousands((row ? num(row.pa) : derivedStat("PA", box!.line, o.sctx)) ?? 0)} PA`;
  return { tiles, playingTime: pt };
}

/* ---------------------------------------------------------------- Statcast ---- */

export type StatcastUnit = "rate3" | "pct" | "frac" | "f1" | "f2";
type Unit = StatcastUnit;
const fmtUnit = (u: Unit, v: number): string =>
  u === "rate3" ? v.toFixed(3).replace(/^0/, "") : u === "pct" ? `${v.toFixed(1)}%` : u === "frac" ? `${(v * 100).toFixed(1)}%` : u === "f1" ? v.toFixed(1) : v.toFixed(2);
/** The Statcast Profile's bars (the payload's units: K % and BB % arrive as fractions, Barrel % and the rest as percents). */
const STATCAST_FULL: Record<"hitter" | "pitcher", [label: string, key: string, unit: Unit][]> = {
  hitter: [["xwOBA", "xwoba", "rate3"], ["Barrel %", "barrelPct", "pct"], ["Hard-Hit %", "hardHitPct", "pct"], ["Sprint Speed", "sprintSpeed", "f1"], ["BB %", "bbPct", "frac"], ["K %", "kPct", "frac"], ["Chase %", "chaseRate", "pct"]],
  pitcher: [["xERA", "xera", "f2"], ["xwOBA", "xwoba", "rate3"], ["K %", "kPct", "frac"], ["BB %", "bbPct", "frac"], ["Whiff %", "whiffPct", "pct"], ["Chase %", "chaseRate", "pct"], ["Hard-Hit %", "hardHitPct", "pct"]],
};
/** In season the right column keeps five. */
const STATCAST_SHORT: Record<"hitter" | "pitcher", string[]> = {
  hitter: ["xwoba", "barrelPct", "sprintSpeed", "bbPct", "kPct"],
  pitcher: ["xera", "xwoba", "kPct", "bbPct", "whiffPct"],
};

/** One Statcast bar: the stat, his value, his MLB percentile (already flipped where lower is better) and its tone. */
export interface StatcastBar { label: string; value: string; pct: number; tone: Tone }

/**
 * One stat of his Statcast Profile as data: the payload's key and unit, the label, whether lower is better (the player
 * page's LOWER_IS_BETTER), his value in the payload's unit and his MLB percentile (already flipped), each null when he
 * has none.
 */
export interface StatcastStat { key: string; label: string; unit: StatcastUnit; lowerIsBetter: boolean; value: number | null; pct: number | null }

/**
 * His full Statcast Profile for one season, every stat in the card's order whether or not he has it: the offseason
 * Overview's seven (the app's card prints the same). Null when he has no MLB row that season.
 */
export function statcastProfile(o: { pitcher: boolean; season: number; rows: readonly StatSeason[] | null | undefined; percentiles: Record<string, Record<string, number>> | null | undefined }): StatcastStat[] | null {
  const kind = o.pitcher ? "pitcher" : "hitter";
  const row = (o.rows ?? []).find((r) => Number(r.season) === o.season);
  if (!row) return null;
  const pct = o.percentiles?.[String(o.season)] ?? {};
  return STATCAST_FULL[kind].map(([label, key, unit]) => {
    const p = pct[key];
    return { key, label, unit, lowerIsBetter: LOWER_IS_BETTER[kind].has(key), value: num(row[key]), pct: p != null && Number.isFinite(p) ? p : null };
  });
}

/**
 * His Statcast bars for one season: the full profile (seven) in the offseason, five in season. A stat with no value or no
 * percentile is left out. The tone is the player page's (percentileTone: 70th and up good, 30th and down bad).
 */
export function statcastBars(o: { pitcher: boolean; season: number; rows: readonly StatSeason[] | null | undefined; percentiles: Record<string, Record<string, number>> | null | undefined; short?: boolean }): StatcastBar[] {
  const kind = o.pitcher ? "pitcher" : "hitter";
  if (!o.percentiles?.[String(o.season)]) return [];
  const stats = (statcastProfile(o) ?? []).filter((s) => !o.short || STATCAST_SHORT[kind].includes(s.key));
  const out: StatcastBar[] = [];
  for (const s of stats) {
    if (s.value == null || s.pct == null) continue;
    out.push({ label: s.label, value: fmtUnit(s.unit, s.value), pct: Math.round(s.pct), tone: percentileTone(s.pct) });
  }
  return out;
}

/* ------------------------------------------------------ Where the Boards Have Him ---- */

/**
 * One board's dot: its name, its own page (null: none to link), his rank there, whether it is stale, where it sits on
 * the axis (percent from the left) and how many dots of the same rank sit under it (`level`, capped at the strip's top).
 */
export interface BoardDot { sourceId: string; name: string; url: string | null; rank: number; stale: boolean; pos: number; level: number }
export interface BoardStrip {
  dots: BoardDot[];
  /** The strip runs 1 to `axisMax`; `ticks` are its labels and where each sits (percent from the left). */
  axisMax: number;
  ticks: { value: number; pos: number }[];
  /** The consensus ordinal's marker and where it sits, or null when the consensus has no rank for him. */
  consensus: { rank: number; pos: number } | null;
  /** The one line under the strip; null when there is nothing to say. */
  read: string | null;
}

/** Dots of one rank stack this high at most. */
export const STRIP_LEVELS = 6;
/** Axis lengths the strip picks from: the shortest that holds every board's rank. */
const AXES = [30, 50, 100, 150, 200, 300, 500] as const;
const tickSet = (max: number): number[] => {
  const step = max <= 30 ? 5 : max <= 50 ? 10 : max <= 100 ? 20 : max <= 200 ? 50 : 100;
  return [1, ...Array.from({ length: Math.floor(max / step) }, (_, i) => (i + 1) * step)];
};
/** The cutoffs the read counts boards inside ("top 2", "top 10"), smallest first. */
const TOP_CUTS = [1, 2, 3, 5, 10, 25, 50, 100] as const;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The last day a board's line has a rank for him (its last live sample). */
const lastRankedDay = (history: readonly { date: string; rank: number | null }[]): string | null => {
  for (let i = history.length - 1; i >= 0; i--) if (history[i].rank != null) return history[i].date;
  return null;
};

/**
 * The dynasty boards as dots on one axis, the consensus marker, and the line under it: how many boards have him inside the
 * smallest cutoff that holds a third of them ("Five boards have him top 2."), then the stale boards, named with their
 * ranks, and which way they pull the average ("The three gray ones (CBS #23, The Athletic #25) were last updated in
 * February and March and pull the average down."). Each board's page comes from the player page's own board list
 * (comparison.dynastyRankings), joined on the source id. A source held off the league card (shownOnLeagueCard,
 * shared/rankings/sourceCredit.ts) is not drawn or counted.
 */
export function boardStrip(o: { history: BoardHistory | null | undefined; page: PlayerPagePayload | null | undefined }): BoardStrip | null {
  const lines = o.history?.boards ?? [];
  const urls = new Map<string, string | null>((o.page?.comparison?.dynastyRankings ?? []).map((r) => [String(r.source.id), sourcePageUrl(r.source.url)]));
  const dots: Omit<BoardDot, "pos" | "level">[] = [];
  const lastDay = new Map<string, string | null>();
  for (const b of lines) {
    const rank = b.extremes?.now?.rank;
    if (rank == null || !Number.isFinite(rank) || !shownOnLeagueCard({ name: b.source, url: urls.get(String(b.sourceId)) })) continue;
    dots.push({ sourceId: b.sourceId, name: b.source, url: urls.get(String(b.sourceId)) ?? null, rank, stale: b.stale });
    lastDay.set(b.sourceId, lastRankedDay(b.history ?? []));
  }
  if (!dots.length) return null;
  dots.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  const worst = dots[dots.length - 1].rank;
  const axisMax = AXES.find((a) => a >= worst) ?? Math.ceil(worst / 100) * 100;
  const at = (rank: number) => Math.round(((Math.min(Math.max(rank, 1), axisMax) - 1) / (axisMax - 1)) * 1000) / 10;
  const ordinal = o.page?.comparison?.ordinalDynasty ?? null;
  const consensus = ordinal != null ? { rank: ordinal, pos: at(ordinal) } : null;
  const levels = new Map<number, number>();
  const placed: BoardDot[] = dots.map((d) => { const level = levels.get(d.rank) ?? 0; levels.set(d.rank, level + 1); return { ...d, pos: at(d.rank), level: Math.min(level, STRIP_LEVELS - 1) }; });

  const sentences: string[] = [];
  const cut = TOP_CUTS.find((c) => dots.filter((d) => d.rank <= c).length * 3 >= dots.length);
  if (cut != null) {
    const n = dots.filter((d) => d.rank <= cut).length;
    sentences.push(`${capFirst(countWord(n))} ${n === 1 ? "board has" : "boards have"} him ${cut === 1 ? "#1" : `top ${cut}`}.`);
  }
  const stale = dots.filter((d) => d.stale);
  const avg = o.page?.header?.dynasty?.averageRank ?? null;
  if (stale.length && avg != null) {
    const below = stale.filter((d) => d.rank > avg);
    const above = stale.filter((d) => d.rank < avg);
    const pull = below.length > above.length ? "down" : above.length > below.length ? "up" : null;
    const months = Array.from(new Set(stale.map((d) => lastDay.get(d.sourceId)).filter((x): x is string => !!x).sort().map((d) => MONTHS[Number(d.slice(5, 7)) - 1])));
    const named = andList(stale.map((d) => `${d.name} #${d.rank}`));
    const who = stale.length === 1 ? `The gray one (${named}) was` : `The ${countWord(stale.length)} gray ones (${named}) were`;
    sentences.push(`${who} last updated in ${andList(months) || "an earlier month"}${pull ? ` and ${stale.length === 1 ? "pulls" : "pull"} the average ${pull}` : ""}.`);
  }
  return { dots: placed, axisMax, ticks: tickSet(axisMax).map((value) => ({ value, pos: at(value) })), consensus, read: sentences.length ? sentences.join(" ") : null };
}

/* ------------------------------------------------------- Frank Seven-Year Window ---- */

/**
 * Frank's seven seasons for one player as the card's league read returns them: priced in this league's settings
 * (`league`; a strictly points league's in dollars at its own rate), or Frank's standard 12-team dollars where the
 * league's settings cannot be read (`standard`, which the tile and the window say).
 */
export interface CardSevenYear { basis: "league" | "standard"; seasons: { season: number; dollars: number }[] }

/** What the tile says the dollars are. */
export const SEVEN_BASIS_WORDS: Record<CardSevenYear["basis"], string> = {
  league: "Seven seasons in this league's settings",
  standard: "Standard 12-team dollars",
};

/** The league read's answer from Frank's seasons already priced (leagueFrank.frankSeasonsFor): in season order, a season with no dollars left out. */
export function cardSevenYear(rows: readonly { season: number; dollars: number | null }[], basis: CardSevenYear["basis"]): CardSevenYear {
  return {
    basis,
    seasons: rows.filter((r) => r.dollars != null && Number.isFinite(r.dollars)).map((r) => ({ season: r.season, dollars: Math.round(r.dollars! * 10) / 10 })).sort((a, b) => a.season - b.season),
  };
}

const sevenTotal = (s: CardSevenYear): number => s.seasons.reduce((t, y) => t + y.dollars, 0);

/** One season's bar: its height as a share of the tallest (0 to 1), the value on top, the season and his age under it. */
export interface SevenBar { season: number; age: string | null; value: string; share: number; peak: boolean }
export interface SevenWindow { bars: SevenBar[]; note: string }

/**
 * Frank's seven seasons in this league's settings as bars (his best season darker), with the head's note: the total, the
 * share in the first two seasons, and "standard 12-team dollars" where the league's settings could not be read. His age
 * each season comes from Frank's public set (`ages`), which may still be loading.
 */
export function sevenWindow(s: CardSevenYear | null | undefined, ages?: PlayerSevenYear | null): SevenWindow | null {
  if (!s?.seasons.length) return null;
  const years = s.seasons;
  const max = Math.max(1, ...years.map((y) => y.dollars));
  const total = sevenTotal(s);
  const best = years.reduce((b, y) => (y.dollars > b.dollars ? y : b), years[0]);
  const ageOf = new Map(ages?.available ? ages.years.map((y) => [y.season, y.age] as const) : []);
  const first = years[0].season;
  const share = total > 0 ? Math.round(((years[0]?.dollars ?? 0) + (years[1]?.dollars ?? 0)) / total * 100) : 0;
  return {
    bars: years.map((y) => {
      const age = ageOf.get(y.season);
      return { season: y.season, age: age != null ? `age ${Math.floor(age)}` : null, value: `$${Math.round(y.dollars)}`, share: Math.max(0, y.dollars) / max, peak: y === best && y.dollars > 0 };
    }),
    note: `$${Math.round(total)} total · ${share}% in ${first}-${String(first + 1).slice(2)}${s.basis === "standard" ? " · standard 12-team dollars" : ""}`,
  };
}

/* ---------------------------------------------------------------- Latest ---- */

export type LatestKind = "game" | "article" | "rank" | "move";
/** The tag each kind wears. */
export const LATEST_TAGS: Record<LatestKind, string> = { game: "Game Line", article: "Article", rank: "Rankings", move: "Transaction" };
/** One Latest line. A ranking move names its board (`source`, linked to `url`) inside the line. */
export interface LatestItem {
  kind: LatestKind;
  /** YYYY-MM-DD */
  date: string;
  title: string;
  /** Where the line links: an article's page, a news item's source; null for none. */
  href: string | null;
  /** A ranking move's board: the name printed at the start of the line and its own page. */
  source?: { name: string; url: string | null };
}
/** A board's latest move counts once it is at least this many spots. */
export const RANK_MOVE_MIN = 5;

/**
 * Each board's latest move on him: the last day his rank on that board changed, from what to what, when the change is
 * RANK_MOVE_MIN spots or more. A stale board is left out (its last move is old news by definition), and so is a source
 * held off the league card (shownOnLeagueCard).
 */
export function boardMoves(history: BoardHistory | null | undefined, page: PlayerPagePayload | null | undefined): LatestItem[] {
  const urls = new Map<string, string | null>((page?.comparison?.dynastyRankings ?? []).map((r) => [String(r.source.id), sourcePageUrl(r.source.url)]));
  const out: LatestItem[] = [];
  for (const b of history?.boards ?? []) {
    if (b.stale || !shownOnLeagueCard({ name: b.source, url: urls.get(String(b.sourceId)) })) continue;
    const h = (b.history ?? []).filter((p): p is { date: string; rank: number } => p.rank != null);
    for (let i = h.length - 1; i > 0; i--) {
      if (h[i].rank === h[i - 1].rank) continue;
      if (Math.abs(h[i].rank - h[i - 1].rank) >= RANK_MOVE_MIN) {
        out.push({ kind: "rank", date: h[i].date, title: `moved him from #${h[i - 1].rank} to #${h[i].rank} in its dynasty board`, href: null, source: { name: b.source, url: urls.get(String(b.sourceId)) ?? null } });
      }
      break;
    }
  }
  return out;
}

/** The newest `n` items across his news (MLB game lines and moves), the articles that name him and the boards' moves. */
export function latestItems(o: { news: readonly PlayerNewsItem[] | null | undefined; articles: readonly ArticleHit[] | null | undefined; moves: readonly LatestItem[]; n?: number }): LatestItem[] {
  const news: LatestItem[] = (o.news ?? []).map((x) => ({ kind: x.kind === "game_line" || x.kind === "probable_start" ? "game" : "move", date: String(x.eventDate).slice(0, 10), title: x.headline, href: x.url ?? null }));
  const arts: LatestItem[] = (o.articles ?? []).filter((a) => a.sport !== "football").map((a) => ({ kind: "article", date: String(a.date).slice(0, 10), title: a.title, href: `/blog/${a.slug}` }));
  return [...news, ...arts, ...o.moves].sort((a, b) => b.date.localeCompare(a.date)).slice(0, o.n ?? 3);
}

/** A Latest date as the list prints it: "Dec 3". */
export function latestDate(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/* ---------------------------------------------------------- In Your Leagues ---- */

export interface LeagueRow { league: string; on: string; value: string; href: string | null; mine: boolean }

/**
 * This league first (who has him or his draft status, his season value here), then the reader's synced leagues that have
 * him from the player page's In Your League read, leaving this league out when it is one of them (a synced league's card).
 * The Value column is this league's dollars only; another league's row shows who has him there.
 */
export function leagueRows(o: { leagueId: string; status: string; dollars: number | null | undefined; mine: PlayerInMyLeagues | null | undefined }): LeagueRow[] {
  const here: LeagueRow = { league: "This League", on: o.status, value: o.dollars != null ? fmtValue(o.dollars) : "-", href: null, mine: true };
  const others = (o.mine?.leagues ?? []).filter((l) => l.leagueId !== o.leagueId).map((l) => ({
    league: l.leagueName,
    on: l.rosteredBy ? `${l.rosteredBy.teamName}${l.rosteredBy.isYourTeam ? " (you)" : ""}` : "Free Agent",
    // Another league's value is on its own board's scale (League Value), not dollars: one column never mixes the two (card review on BBM, Dec 11 2026).
    value: "-",
    href: `/leagues/${l.leagueId}`,
    mine: false,
  }));
  return [here, ...others];
}

/* ------------------------------------------------------------------ times ---- */

/** A first pitch on the Eastern clock: "7:40 PM". */
export function etClock(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: ET_ZONE });
}
