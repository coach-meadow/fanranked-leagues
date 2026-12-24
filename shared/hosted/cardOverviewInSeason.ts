/**
 * The league player card's Overview in season, from Opening Day through
 * the last regular-season game (cardOverview.ts overviewView). Every rule and word here; the card draws what these
 * return. Everything reads the card's own profile (server/hosted/fun/playerProfile.ts): his ranges (Last 7, 14 and 30
 * and the season, his MLB line priced in this league), his MLB game log for the last 30 days, his club's next seven
 * days with each probable starter, his season splits and who holds him here. Pure.
 */
import { seasonFrame } from "./calendar";
import { DAY_SHORT, shiftIsoDay, daysBetween, isoWeekday } from "./etTime";
import { fmtValue } from "./money";
import { fmtStat } from "./numberFormats";
import { isLowerBetter, statShort, type ScoringContext, type StatLine } from "./scoringFormats";
import { isRateCategory } from "./rules";
import { isIlSlot } from "./rosterSlots";
import { sideCategories, etClock, type OverviewTile } from "./cardOverview";
import { andList } from "../words";

/** A range row as the profile sends it (server/hosted/fun/playerProfile.ts RangeRow). */
export interface OverviewRange { key: string; label: string; g: number | null; box: StatLine; stats: Record<string, number | null>; value: number | null; rank: number | null }
/** One game of the profile's 30-day log, newest first. */
export interface OverviewLogGame { date: string; opp: string | null; home: boolean; box: StatLine }
/** One game of the profile's next seven days for his club. */
export interface OverviewScheduleGame { date: string; home: boolean; opp: string | null; start: string | null; status?: string | null; probable: string | null }
/** One split as the profile sends it (server/lib/hitterSplits.ts SeasonSplit). */
export interface OverviewSplit { slash: string | null; ops: string | null; pa: number | null }

export type Shade = "g1" | "g2" | "r1" | "r2";

const g = (b: StatLine, k: string) => (Number.isFinite(Number(b[k])) ? Number(b[k]) : 0);
/** Plate appearances in a box: the stated count, else its parts. */
export const plateAppearances = (b: StatLine): number => g(b, "PA") > 0 ? g(b, "PA") : g(b, "AB") + g(b, "BB") + g(b, "HBP") + g(b, "SF") + g(b, "SAC");

/* ------------------------------------------------------------ Stats by Range ---- */

/** A counting stat's pace (per plate appearance, per out for a pitcher) against his season's: this far ahead or behind shades. */
export const PACE_COUNT = { g2: 1.5, g1: 1.15, r1: 0.85, r2: 0.6 } as const;
/** A rate stat's ratio to his season's (flipped where lower is better). */
export const PACE_RATE = { g2: 1.25, g1: 1.08, r1: 0.92, r2: 0.8 } as const;

function shadeOf(ratio: number | null, cut: { g2: number; g1: number; r1: number; r2: number }): Shade | null {
  if (ratio == null || !Number.isFinite(ratio)) return null;
  if (ratio >= cut.g2) return "g2";
  if (ratio >= cut.g1) return "g1";
  if (ratio <= cut.r2) return "r2";
  if (ratio <= cut.r1) return "r1";
  return null;
}

/**
 * One range's cell shaded against his own season pace: green ahead, red behind. A counting category compares its rate
 * per plate appearance (per out for a pitcher), a rate category its value; where lower wins the ratio flips.
 */
export function paceShade(o: { cat: string; range: OverviewRange; season: OverviewRange; pitcher: boolean; sctx?: ScoringContext | null }): Shade | null {
  const rv = o.range.stats[o.cat], sv = o.season.stats[o.cat];
  if (rv == null || sv == null) return null;
  const lower = isLowerBetter(o.cat, o.sctx);
  const rate = o.cat === "OPS" || isRateCategory(o.cat, o.sctx);
  if (rate) {
    if (sv === 0 || rv === 0) return null;
    return shadeOf(lower ? sv / rv : rv / sv, PACE_RATE);
  }
  const use = (r: OverviewRange) => (o.pitcher ? g(r.box, "OUTS") : plateAppearances(r.box));
  const ru = use(o.range), su = use(o.season);
  if (ru <= 0 || su <= 0) return null;
  const rp = rv / ru, sp = sv / su;
  if (sp === 0) return rp > 0 ? (lower ? "r2" : "g2") : null;
  return shadeOf(lower ? sp / rp : rp / sp, PACE_COUNT);
}

/** Stats by Range's columns: his side of the league's categories, then OPS for a hitter or ERA and WHIP for a pitcher where the league has none. */
export function rangeColumns(cats: readonly string[], pitcher: boolean, sctx?: ScoringContext | null): { key: string; label: string; league: boolean }[] {
  const mine = sideCategories(cats, pitcher, sctx);
  const extra = (pitcher ? ["ERA", "WHIP"] : ["OPS"]).filter((k) => !mine.includes(k));
  return [...mine.map((k) => ({ key: k, label: statShort(k, sctx), league: true })), ...extra.map((k) => ({ key: k, label: k, league: false }))];
}

const RANGE_KEYS = ["7", "14", "30", "season"] as const;
const RANGE_LABELS: Record<string, string> = { "7": "Last 7", "14": "Last 14", "30": "Last 30", season: "Season" };

export interface RangeCell { key: string; text: string; shade: Shade | null }
export interface RangeLine { key: string; label: string; games: string; cells: RangeCell[]; season: boolean }

/** Last 7, 14 and 30 and the season, each cell shaded against the season's pace (the season row itself unshaded). */
export function rangeLines(o: { ranges: readonly OverviewRange[]; cats: readonly string[]; pitcher: boolean; sctx?: ScoringContext | null }): RangeLine[] {
  const season = o.ranges.find((r) => r.key === "season") ?? null;
  const cols = rangeColumns(o.cats, o.pitcher, o.sctx);
  return RANGE_KEYS.flatMap((k) => {
    const r = o.ranges.find((x) => x.key === k);
    if (!r) return [];
    return [{
      key: k,
      label: RANGE_LABELS[k],
      games: r.g == null ? "" : String(r.g),
      season: k === "season",
      cells: cols.map((c) => ({ key: c.key, text: fmtStat(c.key, r.stats[c.key]), shade: k === "season" || !season ? null : paceShade({ cat: c.key, range: r, season, pitcher: o.pitcher, sctx: o.sctx }) })),
    }];
  });
}

/* ------------------------------------------------------------- Right Now ---- */

/** Last 7 against his season: this far ahead is Hot, this far behind Cold (OPS for a hitter, ERA flipped for a pitcher). */
export const FORM_CUT = { hot: 1.15, cold: 0.85 } as const;
/** Playing time the last seven days need before they read as a form at all. */
export const FORM_MIN = { pa: 10, outs: 9 } as const;

export function formTile(o: { ranges: readonly OverviewRange[]; pitcher: boolean }): OverviewTile {
  const label = "Form, Last 7 Days";
  const l7 = o.ranges.find((r) => r.key === "7");
  const season = o.ranges.find((r) => r.key === "season");
  if (!l7 || !l7.g || !season) return { label, value: "Idle", sub: "No games in the last 7 days", tone: null };
  const games = `${l7.g} ${l7.g === 1 ? "game" : "games"}`;
  if (o.pitcher) {
    const e7 = l7.stats.ERA, es = season.stats.ERA;
    const enough = g(l7.box, "OUTS") >= FORM_MIN.outs;
    const ratio = enough && e7 != null && es != null ? (e7 === 0 ? Infinity : es / e7) : null;
    const value = ratio == null ? "Steady" : ratio >= FORM_CUT.hot ? "Hot" : ratio <= FORM_CUT.cold ? "Cold" : "Steady";
    return { label, value, sub: `${fmtStat("ERA", e7)} ERA in his last ${games} · ${fmtStat("ERA", es)} season`, tone: value === "Hot" ? "good" : value === "Cold" ? "bad" : null };
  }
  const o7 = l7.stats.OPS, os = season.stats.OPS;
  const enough = plateAppearances(l7.box) >= FORM_MIN.pa;
  const ratio = enough && o7 != null && os ? o7 / os : null;
  const value = ratio == null ? "Steady" : ratio >= FORM_CUT.hot ? "Hot" : ratio <= FORM_CUT.cold ? "Cold" : "Steady";
  const hr = g(l7.box, "HR");
  return { label, value, sub: `${hr} HR in his last ${games} · ${fmtStat("OPS", o7)} OPS vs ${fmtStat("OPS", os)} season`, tone: value === "Hot" ? "good" : value === "Cold" ? "bad" : null };
}

const dayShort = (iso: string) => DAY_SHORT[isoWeekday(iso)];
const monthDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const at = (gm: OverviewScheduleGame) => `${gm.home ? "v" : "@"} ${gm.opp ?? ""}`.trim();

/** The This Week table's games: today's and later, in the schedule's order. */
export function weekGames<T extends OverviewScheduleGame>(schedule: readonly T[], today: string): T[] {
  return schedule.filter((s) => s.date >= today);
}

/** His next game: the day and opponent, then the Eastern first pitch and the probable starter he faces. */
export function nextGameTile(schedule: readonly OverviewScheduleGame[], today: string): OverviewTile {
  const next = schedule.find((s) => s.date >= today && !/final|game over|completed/i.test(s.status ?? ""));
  if (!next) return { label: "Next Game", value: "None", sub: "No games in the next 7 days", tone: null };
  const time = etClock(next.start);
  return { label: "Next Game", value: `${dayShort(next.date)} ${at(next)}`, sub: [time ? `${time} ET` : null, next.probable ?? "Probable not announced"].filter(Boolean).join(" · "), tone: null };
}

/** The seven days the schedule covers (today and the next six): the games, the doubleheaders and the off days. */
export function thisWeekTile(schedule: readonly OverviewScheduleGame[], today: string): OverviewTile {
  const end = shiftIsoDay(today, 6);
  const span = today.slice(0, 7) === end.slice(0, 7) ? `${monthDay(today)} to ${Number(end.slice(8, 10))}` : `${monthDay(today)} to ${monthDay(end)}`;
  const games = schedule.filter((s) => s.date >= today && s.date <= end);
  const byDay = new Map<string, OverviewScheduleGame[]>();
  for (const gm of games) byDay.set(gm.date, [...(byDay.get(gm.date) ?? []), gm]);
  const days = Array.from({ length: 7 }, (_, i) => shiftIsoDay(today, i));
  const doubles = days.filter((d) => (byDay.get(d)?.length ?? 0) > 1).map((d) => { const gm = byDay.get(d)![0]; return `Doubleheader ${dayShort(d)} ${gm.home ? "vs" : "at"} ${gm.opp ?? ""}`.trim(); });
  const off = days.filter((d) => !byDay.has(d)).map(dayShort);
  const parts = [...doubles, off.length === 7 ? null : off.length ? `off ${andList(off)}` : "no off days"].filter((x): x is string => !!x);
  return { label: `This Week, ${span}`, value: `${games.length} ${games.length === 1 ? "Game" : "Games"}`, sub: parts.join(" · ") || null, tone: null };
}

/** The power-speed clubs the fourth tile watches, and how close to one both counts must be before it does (85%). */
export const CLUBS = [50, 40, 30] as const;
export const CLUB_NEAR = 0.85;

/**
 * The fourth tile: a milestone in reach when one applies (a hitter near a 30/30, 40/40 or 50/50 season: both counts at
 * 85% of the mark and at least one short of it), else his season line. The games left are his club's when the season
 * ends inside the schedule's seven days, else the days left in the regular season.
 */
export function fourthTile(o: { ranges: readonly OverviewRange[]; pitcher: boolean; schedule: readonly OverviewScheduleGame[]; today: string }): OverviewTile {
  const season = o.ranges.find((r) => r.key === "season");
  if (!season) return { label: "Season", value: "-", sub: "No MLB line yet this season", tone: null };
  const b = season.box;
  if (!o.pitcher) {
    const hr = g(b, "HR"), sb = g(b, "SB");
    const club = CLUBS.find((t) => hr >= t * CLUB_NEAR && sb >= t * CLUB_NEAR && (hr < t || sb < t) && Math.min(hr, sb) < t);
    const last = seasonFrame(Number(o.today.slice(0, 4))).lastGame;
    if (club != null && o.today <= last) {
      const need = [hr < club ? `${club - hr} ${club - hr === 1 ? "homer" : "homers"}` : null, sb < club ? `${club - sb} ${club - sb === 1 ? "steal" : "steals"}` : null].filter(Boolean).join(" and ");
      const endsThisWeek = last <= shiftIsoDay(o.today, 6);
      const left = endsThisWeek ? o.schedule.filter((s) => s.date >= o.today && s.date <= last).length : daysBetween(o.today, last) + 1;
      return { label: `${club}/${club} Watch`, value: `${hr} HR · ${sb} SB`, sub: `${need} from ${club}/${club} with ${left} ${endsThisWeek ? (left === 1 ? "game" : "games") : left === 1 ? "day" : "days"} left`, tone: null };
    }
    return { label: "Season", value: `${fmtStat("OPS", season.stats.OPS)} OPS`, sub: `${g(b, "HR")} HR · ${g(b, "RBI")} RBI · ${g(b, "SB")} SB`, tone: null };
  }
  return { label: "Season", value: `${fmtStat("ERA", season.stats.ERA)} ERA`, sub: `${fmtStat("WHIP", season.stats.WHIP)} WHIP · ${g(b, "K_P")} K in ${fmtStat("IP", g(b, "OUTS") / 3)} IP`, tone: null };
}

/* ------------------------------------------------------------ Splits ---- */

/** His split against right-handers, against left-handers, and home and road (hitters only), with the week's home and road games. */
export function splitTiles(o: { splits: { vl: OverviewSplit | null; vr: OverviewSplit | null; h: OverviewSplit | null; a: OverviewSplit | null } | null | undefined; schedule: readonly OverviewScheduleGame[]; today: string }): OverviewTile[] {
  const s = o.splits;
  if (!s || (!s.vr?.ops && !s.vl?.ops && !s.h?.ops && !s.a?.ops)) return [];
  const opsN = (x: OverviewSplit | null) => (x?.ops ? Number(x.ops) : null);
  const vr = opsN(s.vr), vl = opsN(s.vl);
  const better = vr != null && vl != null && vr !== vl ? (vr > vl ? "vr" : "vl") : null;
  const pa = (x: OverviewSplit | null) => (x?.pa != null ? `${x.pa} PA` : null);
  const end = shiftIsoDay(o.today, 6);
  const week = o.schedule.filter((gm) => gm.date >= o.today && gm.date <= end);
  const home = week.filter((gm) => gm.home).length;
  return [
    { label: "vs RHP", value: s.vr?.ops ?? "-", sub: [s.vr?.slash, pa(s.vr)].filter(Boolean).join(" · ") || null, tone: better === "vr" ? "good" : null },
    { label: "vs LHP", value: s.vl?.ops ?? "-", sub: [s.vl?.slash, pa(s.vl)].filter(Boolean).join(" · ") || null, tone: better === "vl" ? "good" : null },
    { label: `Home ${home} · Road ${week.length - home}`, value: `${s.h?.ops ?? "-"} / ${s.a?.ops ?? "-"}`, sub: "OPS at home, then on the road", tone: null },
  ];
}

/* ------------------------------------------------------------ Recent Games ---- */

export interface RecentColumn { key: string; label: string; league: boolean }
/** Recent Games' columns after Date and Opp: H-AB (IP for a pitcher), his side's counting categories, then K (ER for a pitcher). */
export function recentColumns(cats: readonly string[], pitcher: boolean, sctx?: ScoringContext | null): RecentColumn[] {
  const counting = sideCategories(cats, pitcher, sctx).filter((c) => !isRateCategory(c, sctx) && c !== "OPS" && c !== "H" && c !== "AB" && c !== "IP" && c !== "K_B" && c !== "ER");
  return pitcher
    ? [{ key: "IP", label: "IP", league: false }, ...counting.map((c) => ({ key: c, label: statShort(c, sctx), league: true })), { key: "ER", label: "ER", league: false }]
    : [{ key: "HAB", label: "H-AB", league: false }, ...counting.map((c) => ({ key: c, label: statShort(c, sctx), league: true })), { key: "K_B", label: "K", league: false }];
}

export interface RecentGame { date: string; opp: string; lead: string; shade: "g1" | "r1" | null; cells: { key: string; text: string }[] }

/**
 * His last ten games, newest first. A hitter's H-AB cell shades green on a home run, three hits or a steal and red on a
 * game with no hit and no walk; a pitcher's IP cell green on five or more scoreless innings and red on five earned runs.
 */
export function recentGames(o: { log: readonly OverviewLogGame[]; cats: readonly string[]; pitcher: boolean; sctx?: ScoringContext | null; n?: number }): RecentGame[] {
  const cols = recentColumns(o.cats, o.pitcher, o.sctx);
  return o.log.slice(0, o.n ?? 10).map((gm) => {
    const b = gm.box;
    const shade = o.pitcher
      ? (g(b, "OUTS") >= 15 && g(b, "ER") === 0 ? "g1" : g(b, "ER") >= 5 ? "r1" : null)
      : (g(b, "HR") > 0 || g(b, "H") >= 3 || g(b, "SB") > 0 ? "g1" : g(b, "H") === 0 && g(b, "BB") === 0 ? "r1" : null);
    return {
      date: monthDay(gm.date),
      opp: `${gm.home ? "v" : "@"} ${gm.opp ?? ""}`.trim(),
      lead: cols[0].key,
      shade,
      cells: cols.map((c) => ({ key: c.key, text: c.key === "HAB" ? `${g(b, "H")}-${g(b, "AB")}` : c.key === "IP" ? fmtStat("IP", g(b, "OUTS") / 3) : String(g(b, c.key)) })),
    };
  });
}

/* ------------------------------------------------------------ In This League ---- */

interface LeagueSpot { ownerText: string | null; slot: string | null | undefined; values: { dollars: number; rank: number | null } | null | undefined; ranges: readonly OverviewRange[] }
/** Where he plays for the team that has him ("Starting at C", "On the IL"); "Free to add" for a free agent. */
function lineupWords(o: Pick<LeagueSpot, "ownerText" | "slot">): string | null {
  const slot = o.slot ?? null;
  return !o.ownerText ? "Free to add" : !slot ? null : isIlSlot(slot) ? "On the IL" : slot === "bench" || slot === "BN" ? "On the bench" : slot === "minors" || slot === "MiLB" ? "In the minors" : `Starting at ${slot}`;
}

/** Who has him here and where he plays for them, and his season value and rank with his last 30 days' value. */
export function leagueTiles(o: LeagueSpot): OverviewTile[] {
  const r30 = o.ranges.find((r) => r.key === "30");
  return [
    { label: "On", value: o.ownerText ?? "Free Agent", sub: lineupWords(o), tone: null },
    { label: "Season Value", value: o.values ? `${fmtValue(o.values.dollars)}${o.values.rank != null ? ` · #${o.values.rank}` : ""}` : "-", sub: r30?.value != null ? `Last 30 days: ${fmtValue(r30.value)}` : null, tone: null },
  ];
}

/** The same facts as a list of label and value (the desktop hosted card, Dec 24 2026); a line it has no word for reads "-". */
export function leagueFacts(o: LeagueSpot): { label: string; value: string }[] {
  const r30 = o.ranges.find((r) => r.key === "30");
  return [
    { label: "On", value: o.ownerText ?? "Free Agent" },
    { label: "Lineup", value: lineupWords(o) ?? "-" },
    { label: "Season Value", value: o.values ? `${fmtValue(o.values.dollars)}${o.values.rank != null ? `, #${o.values.rank}` : ""}` : "-" },
    { label: "Last 30 Days", value: r30?.value != null ? fmtValue(r30.value) : "-" },
  ];
}

/** The Rankings line's dynasty change: "▲46 since Jun 22" (up is a better rank); null without one. */
export function dynastyMoveText(move: { delta: number; sinceDate: string } | null | undefined): { text: string; tone: "good" | "bad" } | null {
  if (!move || !move.delta) return null;
  return { text: `${move.delta > 0 ? "▲" : "▼"}${Math.abs(move.delta)} since ${monthDay(move.sinceDate)}`, tone: move.delta > 0 ? "good" : "bad" };
}
