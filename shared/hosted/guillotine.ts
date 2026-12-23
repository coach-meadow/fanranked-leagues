/**
 * Guillotine leagues. A redraft league where every team plays the whole league each scoring
 * period, the lowest team at the end of the period is cut, and its roster goes to waivers for the survivors, claimed
 * in the league's own waiver mode (guillotineCutLine). The last team standing is the champion.
 *
 *   periods   one per cut: a league of N teams has N-1 periods covering the whole season, so every period ends in a
 *             cut and no team is ever safe. Most are two weeks in a 12-team league; the weeks left over go to the
 *             first period (which also takes Opening Day weekend), the last, the one over the All-Star break and
 *             then the second to last. The commissioner may type the dates instead (settings.guillotine.ranges).
 *   scoring   roto inside each period by default (the league's categories, 5x5 unless the commissioner picks
 *             others): the survivors are ranked on the period's totals only; earlier periods only break a tie
 *             for last. A points league ranks on the period's points. A staff under the innings minimum for the
 *             period reads null in every pitching rate category the league scores, its own included (ratePitchingCats).
 *   ties      for the lowest score, in order: the most categories won head to head among the tied teams (roto only),
 *             then the most points over the earlier periods, then a coin flip seeded by the league and period so a
 *             re-run picks the same team.
 *
 * League type: Guillotine is picked as the league type when the league is created and never changes
 * after. It is saved as a redraft league with settings.guillotine.enabled set by the create route; no settings write
 * may turn it on or off (guillotineTypeChange). The commissioner still edits the innings minimum and the period dates.
 * The cuts are the engine's own (settings.guillotineCuts), never a settings section, so no settings write can change
 * who is out. Pure module shared by server and client.
 */
import { h2hCategories, scoringContext, statShort, DEFAULT_ROTO_CATS, type ScoringContext, type StatLine } from "./scoringFormats";
import { fmtIsoMonthDay, shiftIsoDay, isoWeekday, daysInSpan } from "./etTime";
import { ratePitchingCats } from "./rules";
import { andList } from "../words";
import { teamCountRange, GUILLOTINE_FORMATS, LEAGUE_TYPE_FIXED } from "./setup";
import { validatePeriodRanges, type DateRange } from "./scoringPeriods";
import { resolveCalendar, mlbSeasonDates, seasonYearChoices, type LeagueCalendar } from "./calendar";
import { defaultWaiverSettings, resolveWaiverSettings, type WaiverSettings } from "./waivers";
import { fnv1a } from "../hash";
import { fieldAt } from "./jsonRead";

export { GUILLOTINE_FORMATS };
/** settings.teamLocks-style "by" for the lock an eliminated team carries (leagueGuards.teamLockOf). */
export const GUILLOTINE_LOCK_BY = "guillotine";
/** Default innings minimum per week of a period; a two-week period asks for 30. */
export const DEFAULT_IP_PER_WEEK = 15;
/** The most innings per week a guillotine league may ask for. */
export const GUILLOTINE_IP_PER_WEEK_MAX = 100;

/**
 * Days a cut team's players sit on waivers (X05): the league's post-drop hold, or the standard 2 days when it keeps
 * none, so in every mode they are claimed through the league's waiver order (in First Come the earliest claim wins
 * when the hold clears) instead of added at once.
 */
export function cutHoldDays(ws: Pick<WaiverSettings, "postDropDays">): number {
  return ws.postDropDays > 0 ? ws.postDropDays : defaultWaiverSettings("dynasty").postDropDays;
}

/** The longest any player this league lets go sits on waivers: a manager's drop, or a guillotine cut (cutHoldDays). */
export function longestHoldDays(ws: Pick<WaiverSettings, "postDropDays">, settings: unknown): number {
  return Math.max(ws.postDropDays, guillotineOn(settings) ? cutHoldDays(ws) : 0);
}

export interface GuillotineSettings {
  enabled: boolean;
  /** The commissioner's own period dates, one per cut; empty = built from the calendar. */
  ranges: DateRange[];
  /** Innings a staff needs per week of a period to count in the pitching rate categories; 0 = no minimum. */
  ipPerWeek: number;
}

export interface GuillotineScore { franchiseId: string; points: number }

export interface GuillotineCut {
  franchiseId: string;
  /** 1-based period number. */
  period: number;
  startsOn: string;
  endsOn: string;
  /** The cut team's score for the period. */
  points: number;
  /** Every survivor's score that period, best first. */
  scores: GuillotineScore[];
  /** How a tie for last was broken, when there was one. */
  tieBreak: TieBreak | null;
  cutAt: string;
  /** Players released to waivers. */
  released: number;
}

export type TieBreak = "categories" | "history" | "coin";

export const TIE_BREAK_LABELS: Record<TieBreak, string> = {
  categories: "most categories won among the tied teams",
  history: "most points over the earlier periods",
  coin: "coin flip",
};

const isDateRange = (r: unknown): r is DateRange => !!r && typeof fieldAt(r, "startsOn") === "string" && typeof fieldAt(r, "endsOn") === "string";

export function resolveGuillotine(settings: unknown): GuillotineSettings {
  const g = fieldAt(settings, "guillotine");
  const saved = fieldAt(g, "ranges");
  const ranges = Array.isArray(saved) ? (saved as unknown[]).filter(isDateRange).map((r) => ({ startsOn: r.startsOn, endsOn: r.endsOn })) : [];
  const ip = Number(fieldAt(g, "ipPerWeek"));
  return { enabled: fieldAt(g, "enabled") === true, ranges, ipPerWeek: Number.isFinite(ip) && ip >= 0 ? Math.min(GUILLOTINE_IP_PER_WEEK_MAX, ip) : DEFAULT_IP_PER_WEEK };
}

export const guillotineOn = (settings: unknown): boolean => resolveGuillotine(settings).enabled;

export const GUILLOTINE_TYPE_FIXED = `${LEAGUE_TYPE_FIXED} A guillotine league stays a guillotine league, and another league can't become one.`;
/** A settings patch that would turn the guillotine on or off: refused, since the league type never changes. */
export function guillotineTypeChange(before: unknown, patch: unknown): string | null {
  const section = fieldAt(patch, "guillotine");
  if (section == null || typeof section !== "object" || !("enabled" in section)) return null;
  return (section.enabled === true) === guillotineOn(before) ? null : GUILLOTINE_TYPE_FIXED;
}

/** Validate settings.guillotine on its own (the section check). */
export function validateGuillotine(section: unknown): string | null {
  if (section == null) return null;
  if (typeof section !== "object" || Array.isArray(section)) return "guillotine must be an object";
  const v = section as Record<string, unknown>;
  if (v.enabled != null && typeof v.enabled !== "boolean") return "guillotine.enabled must be true or false";
  if (v.ipPerWeek != null && !(Number.isFinite(Number(v.ipPerWeek)) && Number(v.ipPerWeek) >= 0 && Number(v.ipPerWeek) <= GUILLOTINE_IP_PER_WEEK_MAX)) return `Innings Minimum per Week must be a number from 0 to ${GUILLOTINE_IP_PER_WEEK_MAX}.`;
  if (v.ranges != null) {
    if (!Array.isArray(v.ranges)) return "guillotine.ranges must be a list of date ranges";
    if (v.ranges.length > 0) return validatePeriodRanges(v.ranges);
  }
  return null;
}

/**
 * The checks that need the whole league (run on the merged settings): a guillotine league is a redraft league
 * scored by roto or points, with one period per cut that fits the season.
 */
export function guillotineProblem(settings: unknown, league: { leagueType?: string | null; teamCount: number; calendar: { openingDay: string; seasonEnd: string }; allStarGame?: string | null }): string | null {
  const g = resolveGuillotine(settings);
  if (!g.enabled) return null;
  if (league.leagueType && league.leagueType !== "redraft") return "A guillotine league is a redraft league: every roster is released by the end of the season.";
  const format = String(fieldAt(settings, "scoring", "format") ?? "roto_5x5");
  if (!(GUILLOTINE_FORMATS as readonly string[]).includes(format)) return "A guillotine league scores by roto or points inside each period. Head-to-head formats have no matchups to play.";
  if (league.teamCount < 2) return "A guillotine league needs at least two teams.";
  const cuts = league.teamCount - 1;
  if (g.ranges.length > 0) {
    if (g.ranges.length !== cuts) return `A ${league.teamCount}-team guillotine league needs ${cuts} periods, one per cut (${g.ranges.length} given).`;
    return validatePeriodRanges(g.ranges, league.calendar.openingDay, league.calendar.seasonEnd);
  }
  const max = guillotineMaxTeams(league.calendar);
  if (league.teamCount > max) return `The season has ${max - 1} full weeks, so a guillotine league can have at most ${max} teams.`;
  return null;
}
/** The most teams a guillotine season holds: one full week per cut. */
export const guillotineMaxTeams = (calendar: { openingDay: string; seasonEnd: string }): number => fullWeeks(calendar.openingDay, calendar.seasonEnd) + 1;
/** Why a guillotine league's team list stops short of the usual maximum (W058). */
export const GUILLOTINE_TEAMS_NOTE = "A guillotine league needs a full week of season for each cut.";
/** A saved league's team range (W058): its kind's range, capped for a guillotine league by its own season. */
export const leagueTeamRange = (league: { kind?: string | null; leagueType?: string | null; teamCount: number; seasonYear: number; settings: unknown }): { min: number; max: number } =>
  teamCountRange(league.kind, guillotineOn(league.settings) ? guillotineMaxTeams(guillotineFacts(league, league.settings).calendar) : null);

/**
 * The season a new guillotine league defaults to: the first offered season (seasonYearChoices) whose calendar holds
 * every cut for `teamCount` teams by the league check above, else the first offered. `calendarOf` gives the calendar a
 * season's league would be built on (one under way starts from today), so a league set up late in a season does not
 * open too short for its cuts. The shorter season stays offered; picked, it keeps the check's problem.
 */
export function guillotineSeasonYear(today: string, teamCount: number, calendarOf: (seasonYear: number) => { openingDay: string; seasonEnd: string }): number {
  const years = seasonYearChoices(today);
  const fits = (seasonYear: number) => newGuillotineProblem({ guillotine: { enabled: true }, calendar: calendarOf(seasonYear) }, { teamCount, seasonYear }) === null;
  return years.find(fits) ?? years[0];
}

/**
 * The league check above for a guillotine league not made yet, which is stored as a redraft league: the create
 * path's (withLeagueTypeFormat), the setup wizard's (wizardGuillotineProblem) and the season default's
 * (guillotineSeasonYear), over the settings given.
 */
export function newGuillotineProblem(settings: Record<string, unknown>, league: { teamCount: number; seasonYear: number }): string | null {
  return guillotineProblem(settings, guillotineFacts({ leagueType: "redraft", teamCount: league.teamCount, seasonYear: league.seasonYear }, settings));
}

/** The first Monday on or after a day. */
const mondayOnOrAfter = (iso: string) => shiftIsoDay(iso, (8 - isoWeekday(iso)) % 7);
/** The last Sunday on or before a day. */
const sundayOnOrBefore = (iso: string) => shiftIsoDay(iso, -isoWeekday(iso));

/** Monday-to-Sunday weeks that fit inside the season. */
export function fullWeeks(openingDay: string, seasonEnd: string): number {
  const first = mondayOnOrAfter(openingDay);
  const last = sundayOnOrBefore(seasonEnd);
  if (last < first) return 0;
  return daysInSpan(first, last) / 7;
}

/**
 * One period per cut over the season's full weeks. Each period gets an even share of the weeks; the weeks left over
 * go one each to the first period, the last, the All-Star period, the second to last, and then inward from both
 * ends. The All-Star period is read from the final layout (the one that, with every leftover week handed out, takes
 * in the week before the All-Star Game and the game itself, else the one holding the game), so a week given to an
 * earlier period never hands the break a second week. Opening Day weekend joins the first period and any days after
 * the last Sunday join the last, so the periods cover Opening Day through Season Ends. Empty when the season is too
 * short for the cuts.
 */
export function guillotinePeriods(calendar: { openingDay: string; seasonEnd: string }, teamCount: number, allStarGame?: string | null): DateRange[] {
  const cuts = teamCount - 1;
  const weeks = fullWeeks(calendar.openingDay, calendar.seasonEnd);
  if (cuts < 1 || weeks < cuts) return [];
  const base = Math.floor(weeks / cuts);
  const extra = weeks - base * cuts;
  const firstMonday = mondayOnOrAfter(calendar.openingDay);
  const inward: number[] = [];
  for (let lo = 1, hi = cuts - 3; lo <= hi; lo++, hi--) { inward.push(lo); if (hi !== lo) inward.push(hi); }
  // Monday-to-Sunday periods; the leftover weeks go one each to the first period, the last, the All-Star period, the
  // second to last and then inward, as far as they go. A period never gets two.
  const layout = (allStar: number | null): DateRange[] => {
    const given = new Set<number>();
    for (const i of [0, cuts - 1, allStar, cuts - 2, ...inward]) if (given.size < extra && i != null && i >= 0 && i < cuts) given.add(i);
    const periods: DateRange[] = [];
    let start = firstMonday;
    for (let i = 0; i < cuts; i++) {
      const end = shiftIsoDay(start, (base + (given.has(i) ? 1 : 0)) * 7 - 1);
      periods.push({ startsOn: start, endsOn: end });
      start = shiftIsoDay(end, 1);
    }
    return periods;
  };
  // The All-Star period (X07): the one that, once every leftover week is handed out, spans the week before the All-Star
  // Game and the game itself, so its extra week takes in the whole break, else
  // the one holding the game. Read from the final layout because a week given to an earlier period moves the break.
  const holds = (r: DateRange, day: string) => day >= r.startsOn && day <= r.endsOn;
  const candidates = Array.from({ length: cuts }, (_, i) => i);
  const allStar = !allStarGame ? null
    : candidates.find((a) => { const p = layout(a)[a]; return holds(p, shiftIsoDay(allStarGame, -7)) && holds(p, allStarGame); })
      ?? candidates.find((a) => holds(layout(a)[a], allStarGame)) ?? null;
  const out = layout(allStar);
  out[0].startsOn = calendar.openingDay < out[0].startsOn ? calendar.openingDay : out[0].startsOn;
  out[cuts - 1].endsOn = calendar.seasonEnd > out[cuts - 1].endsOn ? calendar.seasonEnd : out[cuts - 1].endsOn;
  return out;
}

/** What guillotineProblem and the period builder need to know about a league. */
export function guillotineFacts(league: { leagueType?: string | null; teamCount: number; seasonYear: number }, settings: unknown) {
  return {
    leagueType: league.leagueType ?? null,
    teamCount: Number(league.teamCount),
    calendar: resolveCalendar(fieldAt(settings, "calendar") as LeagueCalendar | null | undefined, Number(league.seasonYear), "season"),
    allStarGame: mlbSeasonDates(Number(league.seasonYear))?.allStarGame ?? null,
  };
}

/** A league's periods from its own settings. */
export function leaguePeriods(league: { leagueType?: string | null; teamCount: number; seasonYear: number; settings: unknown }): DateRange[] {
  const f = guillotineFacts(league, league.settings);
  return periodsFor(league.settings, f.teamCount, f.calendar, f.allStarGame);
}

/** The league's periods: the commissioner's dates when given, else built from the calendar. */
export function periodsFor(settings: unknown, teamCount: number, calendar: { openingDay: string; seasonEnd: string }, allStarGame?: string | null): DateRange[] {
  const g = resolveGuillotine(settings);
  return g.ranges.length === teamCount - 1 ? g.ranges : guillotinePeriods(calendar, teamCount, allStarGame);
}

/**
 * The guillotine section carried into another season (rollover, or a clone into a new year): typed period dates name
 * the old season's days, so they clear and the new season's periods are built from its own calendar (X04). Kept, they
 * failed the new season's check and the first night of the new season cut every period at once.
 */
export function guillotineForNewSeason(section: unknown): unknown {
  if (section == null || typeof section !== "object" || Array.isArray(section) || !("ranges" in section)) return section;
  const { ranges: _lastSeason, ...rest } = section as Record<string, unknown>;
  return rest;
}

/** The innings a staff needs in a period: the weekly minimum times the period's length in weeks, rounded. */
export function periodIpMinimum(settings: unknown, period: DateRange): number {
  const days = daysInSpan(period.startsOn, period.endsOn);
  return Math.round(resolveGuillotine(settings).ipPerWeek * days / 7);
}

/**
 * The league's categories a staff under Innings per Week loses for the period, by their short names: the engine voids
 * every pitching rate the league scores (guillotineEngine.ts, ratePitchingCats), its own rate categories included, so
 * ERA and WHIP for the standard 5x5. `ctx` carries the league's own categories (scoringContext).
 */
export function guillotineRateCats(categories: readonly string[], ctx?: ScoringContext | null): string[] {
  const rates = ratePitchingCats(ctx);
  return categories.filter((c) => rates.includes(c)).map((c) => statShort(c, ctx));
}

/** "15 innings per week of a period to count in ERA and WHIP"; null with no minimum or no rate category to lose. */
export function guillotineIpPhrase(ipPerWeek: number, categories: readonly string[], ctx?: ScoringContext | null): string | null {
  const named = guillotineRateCats(categories, ctx);
  if (!(ipPerWeek > 0) || !named.length) return null;
  return `${ipPerWeek} innings per week of a period to count in ${andList(named)}`;
}

/** The Innings per Week rule as a sentence ("A staff needs 15 innings per week of a period to count in ERA and WHIP."), or null. */
export function guillotineIpSentence(ipPerWeek: number, categories: readonly string[], ctx?: ScoringContext | null): string | null {
  const phrase = guillotineIpPhrase(ipPerWeek, categories, ctx);
  return phrase ? `A staff needs ${phrase}.` : null;
}

/** The Innings per Week field's hint, in the wizard and League Settings. */
export const GUILLOTINE_IP_HINT = "A staff under this many innings per week of a period is last in every pitching rate category, such as ERA and WHIP, for that period. 0 = no limit.";

/** The engine's cuts, in period order. */
const isCut = (c: unknown): c is GuillotineCut => !!c && typeof fieldAt(c, "franchiseId") === "string" && Number.isInteger(fieldAt(c, "period"));

export function guillotineCuts(settings: unknown): GuillotineCut[] {
  const list = fieldAt(settings, "guillotineCuts");
  return Array.isArray(list) ? (list as unknown[]).filter(isCut).sort((a, b) => a.period - b.period) : [];
}

export function cutOf(settings: unknown, franchiseId: string | null | undefined): GuillotineCut | null {
  if (!franchiseId || !guillotineOn(settings)) return null;
  return guillotineCuts(settings).find((c) => c.franchiseId === franchiseId) ?? null;
}

/** Teams still alive, in the order given. */
export function survivorsOf(settings: unknown, franchiseIds: readonly string[]): string[] {
  const out = new Set(guillotineCuts(settings).map((c) => c.franchiseId));
  return franchiseIds.filter((id) => !out.has(id));
}

/** The 1-based period a day falls in, or null before the first and after the last. */
export function periodIndexOn(periods: readonly DateRange[], day: string): number | null {
  const i = periods.findIndex((p) => day >= p.startsOn && day <= p.endsOn);
  return i < 0 ? null : i + 1;
}

/** Final places: the survivors first (the champion once one is left), then the cut teams, the latest cut first. */
export function guillotineOrder(settings: unknown, franchiseIds: readonly string[]): string[] {
  const cuts = guillotineCuts(settings).filter((c) => franchiseIds.includes(c.franchiseId));
  return [...survivorsOf(settings, franchiseIds), ...cuts.reverse().map((c) => c.franchiseId)];
}

/** The champion once every cut is made. */
export function championOf(settings: unknown, franchiseIds: readonly string[]): string | null {
  const alive = survivorsOf(settings, franchiseIds);
  return alive.length === 1 ? alive[0] : null;
}

/** Points each team has scored over the cuts already made (the second tie-break). */
export function historyPoints(cuts: readonly GuillotineCut[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of cuts) for (const s of c.scores ?? []) out.set(s.franchiseId, (out.get(s.franchiseId) ?? 0) + Number(s.points ?? 0));
  return out;
}

export interface CutInput {
  scores: GuillotineScore[];
  /** Roto leagues: each team's period totals and the categories, for the head-to-head tie-break. */
  totals?: Map<string, StatLine>;
  categories?: string[];
  voids?: Map<string, readonly string[] | undefined>;
  ctx?: ScoringContext | null;
  /** Points over earlier periods. */
  history?: Map<string, number>;
  /** League id and period, so a re-run flips the same coin. */
  seed: string;
}

/** Who is cut: the lowest score, ties broken as the module header says. Null with no teams. */
export function pickCut(input: CutInput): { franchiseId: string; tieBreak: TieBreak | null } | null {
  if (input.scores.length === 0) return null;
  const low = Math.min(...input.scores.map((s) => s.points));
  let tied = input.scores.filter((s) => Math.abs(s.points - low) < 1e-9).map((s) => s.franchiseId);
  if (tied.length === 1) return { franchiseId: tied[0], tieBreak: null };
  const narrow = (scoreOf: (id: string) => number): boolean => {
    const vals = tied.map(scoreOf);
    const min = Math.min(...vals);
    const next = tied.filter((_, i) => Math.abs(vals[i] - min) < 1e-9);
    const changed = next.length < tied.length;
    tied = next;
    return changed;
  };
  if (input.totals && input.categories?.length) {
    // Each pair plays the categories the way a head-to-head week does (h2hCategories: categoryValue, so a K/BB with
    // strikeouts and no walks is the best ratio, not no value; R7), each side's voids applied.
    const line = (id: string) => input.totals!.get(id) ?? {};
    const wins = (id: string) => tied.reduce((n, other) => other === id ? n : n + h2hCategories(line(id), line(other), input.categories!, input.ctx, { a: input.voids?.get(id), b: input.voids?.get(other) }).wins, 0);
    const before = [...tied];
    const w = new Map(before.map((id) => [id, wins(id)]));
    if (narrow((id) => w.get(id)!) && tied.length === 1) return { franchiseId: tied[0], tieBreak: "categories" };
  }
  if (input.history && narrow((id) => input.history!.get(id) ?? 0) && tied.length === 1) return { franchiseId: tied[0], tieBreak: "history" };
  const flip = [...tied].sort((a, b) => fnv1a(`${input.seed}|${a}`) - fnv1a(`${input.seed}|${b}`) || a.localeCompare(b));
  return { franchiseId: flip[0], tieBreak: "coin" };
}

/** How a guillotine period is scored, one line per format (the Rules tab and the setup wizard's cards). */
export const GUILLOTINE_FORMAT_LINE: Record<typeof GUILLOTINE_FORMATS[number], string> = {
  roto_5x5: "Each period is its own roto league: teams are ranked in each category on that period's totals only. Earlier periods count only to break a tie for last.",
  points: "Each period counts only that period's points. Earlier periods count only to break a tie for last.",
};
/** How a tie for last is broken, for a guillotine league's format: categories won count only in roto. */
export function guillotineTieLine(format: string | null | undefined): string {
  return format === "points"
    ? "Ties for last go to the most points over the earlier periods, then a coin flip."
    : "Ties for last go to the most categories won among the tied teams, then the most points over the earlier periods, then a coin flip.";
}

/**
 * What happens to a cut team's players, in the league's waiver mode (W022): only FAAB promises bids, and First Come
 * names the hold the cut players sit through (cutHoldDays). The rules lines and the setup wizard's Transactions step.
 */
export function guillotineCutLine(ws: Pick<WaiverSettings, "mode" | "postDropDays">): string {
  const cut = "The lowest team at the end of each period is cut.";
  if (ws.mode === "faab") return `${cut} Its players go to waivers the same night, and the survivors bid on them with FAAB that does not refill.`;
  if (ws.mode === "rolling") return `${cut} Its players go to waivers the same night, and the survivors claim them in waiver priority order.`;
  if (ws.mode === "reverse_standings") return `${cut} Its players go to waivers the same night, and the survivors claim them in reverse standings order.`;
  const days = cutHoldDays(ws);
  return `${cut} Its players go to waivers the same night for ${days} day${days === 1 ? "" : "s"}, and the first survivor to claim each one gets him.`;
}

/** Rules text for the Rules tab and the setup preview, one sentence per line. */
export function guillotineRulesLines(settings: unknown, periods: readonly DateRange[]): string[] {
  const g = resolveGuillotine(settings);
  const format = String(fieldAt(settings, "scoring", "format") ?? "roto_5x5");
  const roto = format !== "points";
  const lines = [
    "Every team plays the whole league each period. There are no matchups.",
    GUILLOTINE_FORMAT_LINE[roto ? "roto_5x5" : "points"],
    guillotineCutLine(resolveWaiverSettings(settings, "dynasty")),
    `There are ${periods.length} periods, so a cut ends every one and the last team standing is the champion.`,
    guillotineTieLine(format),
  ];
  const ipLine = roto ? guillotineIpSentence(g.ipPerWeek, (fieldAt(settings, "scoring", "categories") ?? DEFAULT_ROTO_CATS) as readonly string[], scoringContext(settings)) : null;
  if (ipLine) lines.push(ipLine);
  return lines;
}

// ── The Chopping Block's words (the website's ChoppingBlock.tsx and the app's GET /leagues/:id/guillotine) ──────────

/** After the champion's name at the top of the Chopping Block. */
export const GUILLOTINE_CHAMPION_TAIL = " is the last team standing and wins the league.";

/** What the Chopping Block's top line needs to know. */
export interface ChoppingBlockHeadlineInput {
  champion: { name: string } | null;
  teams: number;
  alive: number;
  live: { period: number; startsOn: string; endsOn: string; final: boolean } | null;
  /** The first period's first day, when the league has periods. */
  firstStartsOn: string | null;
}

/** The line at the top of the Chopping Block: the champion, the period under way, or when the first one starts. */
export function choppingBlockHeadline(b: ChoppingBlockHeadlineInput): string {
  if (b.champion) return `${b.champion.name}${GUILLOTINE_CHAMPION_TAIL}`;
  if (b.live) {
    const cut = b.live.final ? "The period is over; the cut is made once its last games are final." : "The lowest team when the period ends is cut.";
    return `Period ${b.live.period}, ${fmtIsoMonthDay(b.live.startsOn)} to ${fmtIsoMonthDay(b.live.endsOn)}. ${b.alive} of ${b.teams} teams are still alive. ${cut}`;
  }
  return `The first period starts ${b.firstStartsOn ? fmtIsoMonthDay(b.firstStartsOn) : "on Opening Day"}. The lowest team at the end of each period is cut.`;
}

/** The Chopping Block's score column: roto points, or points in a points league. */
export const guillotineUnit = (format: "roto" | "points" | undefined | null): string => (format === "points" ? "Pts" : "Roto Pts");

/** Beside a period in the schedule: the last one, played by two teams, before its cut. */
export const guillotinePeriodNote = (teams: number, cut: boolean): string | null => (!cut && teams === 2 ? "Final two" : null);

/** Under a team that missed the period's innings minimum. */
export const underIpNote = (ipMinimum: number): string => `Under the ${ipMinimum}-inning minimum: last in the pitching rate stats`;

/** Under a cut decided by a tie-break (`label` from TIE_BREAK_LABELS). */
export const tieBrokenNote = (label: string): string => `Tie broken by ${label}`;

/**
 * The cut line in the period under way (who is in danger): `line` is the score the team on the block has to pass to
 * be safe (the lowest score of the rest), and each team's margin is its distance from the cut: the team on the block
 * reads how far it trails that line (zero or less), every other team how far it sits above the team on the block.
 * `rows` are the survivors' scores; null line and no margins with nobody on the block or fewer than two teams.
 */
export function cutLineOf(rows: readonly GuillotineScore[], onTheBlock: string | null): { line: number | null; margins: Map<string, number> } {
  const block = rows.find((r) => r.franchiseId === onTheBlock);
  const rest = rows.filter((r) => r.franchiseId !== onTheBlock);
  const margins = new Map<string, number>();
  if (!block || rest.length === 0) return { line: null, margins };
  const line = Math.min(...rest.map((r) => r.points));
  margins.set(block.franchiseId, block.points - line);
  for (const r of rest) margins.set(r.franchiseId, r.points - block.points);
  return { line, margins };
}

/** Where a team stands in a guillotine league: still alive, cut, or the champion. */
export type GuillotineStatus = "alive" | "cut" | "champion";
export function guillotineStatusOf(settings: unknown, franchiseIds: readonly string[], franchiseId: string): GuillotineStatus {
  if (championOf(settings, franchiseIds) === franchiseId) return "champion";
  return guillotineCuts(settings).some((c) => c.franchiseId === franchiseId) ? "cut" : "alive";
}
