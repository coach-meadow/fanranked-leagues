/**
 * Best Ball leagues. A redraft league picked as the Best Ball type when it is created: draft and
 * hold. The best legal lineup is set for every team each day (the best ball rule, rules.bestBall), the league scores
 * by points (season points or head-to-head points), and there are no adds, drops, waiver claims or trades all season.
 * A public Best Ball 40 room picks it once per Monday-to-Sunday week instead (bestBallLeague.period).
 *
 * It is saved like a guillotine league: league_type = redraft plus settings.bestBallLeague.enabled, set by the create
 * route and never changed after (bestBallLeague is not a settings section, so no settings write reaches it). The best ball rule and the points format are fixed with it
 * (bestBallLeagueProblem). The moves close through Off-Season Mode's gates (seasonMode.ts: addsOpen, dropsOpen and
 * tradesOpen read false), so every add, claim, drop and trade path that already respects them refuses in one place.
 * The commissioner can still fix a team (the gates skip the commissioner, as they do for Off-Season Mode).
 *
 * Pure module shared by server and client.
 */
import { BEST_BALL_FORMATS, BEST_BALL_SLOTS, rosterPresetOf } from "./setup";
import { weeksBetween, type WeekWindow } from "./scoringPeriods";
import { capsOn, resolveRules, type SavedRules } from "./rules";
import { isH2HFormat } from "./scoringFormats";
import type { LeagueCalendar } from "./calendar";
import { reserveSpotsOn } from "./reserveSpots";
import { activeCount, assignSlots, isReserveSlot, isScoringSlot, normalizeCustomSlots, type RosterSlots } from "./rosterSlots";
import type { PickRule } from "./draftLegality";
import { fmtDaySpan, fmtIsoMonthDay } from "./etTime";
import { fieldAt, spreadOf } from "./jsonRead";

/** settings.rules as it is saved: untyped JSON that resolveRules reads field by field. */
const savedRules = (settings: unknown) => fieldAt(settings, "rules") as SavedRules | null | undefined;

export { BEST_BALL_FORMATS };

/** Whether a league is a best ball league (the type fixed at creation). */
export const bestBallLeagueOn = (settings: unknown): boolean => fieldAt(settings, "bestBallLeague", "enabled") === true;

/** A best ball league in one short line, where a summary lists a league's waivers and trades (E1). */
export const BEST_BALL_SUMMARY = "Draft and hold. No adds, drops or trades.";

/** The refusal for an add, drop, claim or trade in a best ball league. */
export const BEST_BALL_MOVES_CLOSED = "This is a best ball league: draft and hold. There are no adds, drops, claims or trades, and your best lineup is set for you.";

/**
 * How often a best ball league picks each team's best lineup (Best Ball 40 plan F8, Oct 15 2026): every day, or once
 * per Monday-to-Sunday week. It is set at creation only (bestBallLeague is not a settings section): a public room and a
 * new season-points league pick weekly (newBestBallLeague), and a league made before Oct 26 2026 reads daily.
 */
export const BEST_BALL_PERIODS = ["day", "week"] as const;
export type BestBallPeriod = (typeof BEST_BALL_PERIODS)[number];
export const bestBallPeriodOf = (settings: unknown): BestBallPeriod => (bestBallLeagueOn(settings) && fieldAt(settings, "bestBallLeague", "period") === "week" ? "week" : "day");

/**
 * A weekly best ball season's scoring periods: Monday-to-Sunday weeks from Opening Day through Season End, the short
 * opening and closing weeks kept (periodWindows drops them). 2027 gives 27: Mar 24 to 28, then 26 full weeks to Sep 26.
 */
export function bestBallPeriods(cal: Pick<Required<LeagueCalendar>, "openingDay" | "seasonEnd">): WeekWindow[] {
  return weeksBetween(cal.openingDay, cal.seasonEnd).map((w, i) => ({ week: i + 1, startsOn: w.from, endsOn: w.to }));
}

/**
 * Why a best ball league's merged settings break its type (a non-points format, best ball turned off), or null. A
 * weekly one also scores season points with no games, starts or innings caps: its lineup is picked from a week of
 * results, and neither a head-to-head week nor a cap is defined for that pick.
 */
export function bestBallLeagueProblem(settings: unknown): string | null {
  if (!bestBallLeagueOn(settings)) return null;
  const format = String(fieldAt(settings, "scoring", "format") ?? "roto_5x5");
  if (!(BEST_BALL_FORMATS as readonly string[]).includes(format)) return "A best ball league scores by points: season points or head-to-head points.";
  if (!resolveRules(savedRules(settings)).bestBall) return "A best ball league always sets the best lineup for every team, so Auto-Set Best Lineup can't be turned off.";
  const period = fieldAt(settings, "bestBallLeague", "period");
  if (period != null && !(BEST_BALL_PERIODS as readonly unknown[]).includes(period)) return "A best ball league sets its best lineup every day or every week.";
  if (period === "week" && isH2HFormat(format)) return "A weekly best ball league scores season points, not head-to-head.";
  if (period === "week" && capsOn(resolveRules(savedRules(settings)))) return "A weekly best ball league has no games, starts or innings caps.";
  if (draftCapsProblem(fieldAt(settings, "bestBallLeague", "draftCaps"))) return "Draft caps are whole numbers above zero for C, 1B, 2B, 3B, SS, OF and P.";
  return null;
}

/**
 * Draft caps (Best Ball 40 plan F7, Oct 15 2026): the most players at one position a team may draft, saved as
 * settings.bestBallLeague.draftCaps. They are set at creation only (bestBallLeague is not a settings section): a public
 * room and every new best ball league get BEST_BALL_DRAFT_CAPS (newBestBallLeague), and a league made before Oct 26 2026
 * drafts freely. A player counts at his first position (the standard plays One Position per Player, so that is his only
 * one): LF, CF and RF count as OF, SP and RP as P, and a DH has no cap.
 */
export const DRAFT_CAP_GROUPS = ["C", "1B", "2B", "3B", "SS", "OF", "P"] as const;
export type DraftCapGroup = (typeof DRAFT_CAP_GROUPS)[number];
export type DraftCaps = Partial<Record<DraftCapGroup, number>>;
/** The standard draft caps (F7): of its 40 picks, a team takes at most 5 at each infield spot, 13 outfielders and 22 pitchers. */
export const BEST_BALL_DRAFT_CAPS: Readonly<DraftCaps> = Object.freeze({ C: 5, "1B": 5, "2B": 5, "3B": 5, SS: 5, OF: 13, P: 22 });

const CAP_GROUP_OF: Record<string, DraftCapGroup> = { C: "C", "1B": "1B", "2B": "2B", "3B": "3B", SS: "SS", OF: "OF", LF: "OF", CF: "OF", RF: "OF", P: "P", SP: "P", RP: "P" };
const CAP_NOUNS: Record<DraftCapGroup, readonly [string, string]> = {
  C: ["catcher", "catchers"], "1B": ["first baseman", "first basemen"], "2B": ["second baseman", "second basemen"], "3B": ["third baseman", "third basemen"],
  SS: ["shortstop", "shortstops"], OF: ["outfielder", "outfielders"], P: ["pitcher", "pitchers"],
};

/** The cap a player counts against: his first position's, or null for a DH or a player with no position. */
export const draftCapGroupOf = (positions: readonly string[]): DraftCapGroup | null => CAP_GROUP_OF[String(positions[0] ?? "").toUpperCase()] ?? null;

function draftCapsProblem(caps: unknown): boolean {
  if (caps == null) return false;
  if (typeof caps !== "object" || Array.isArray(caps)) return true;
  return Object.entries(caps).some(([k, v]) => !(DRAFT_CAP_GROUPS as readonly string[]).includes(k) || !Number.isInteger(v) || (v as number) < 1);
}

/** A best ball league's draft caps, or null when its drafts have none. */
export function bestBallDraftCaps(settings: unknown): DraftCaps | null {
  const saved = fieldAt(settings, "bestBallLeague", "draftCaps");
  if (!bestBallLeagueOn(settings) || saved == null || draftCapsProblem(saved)) return null;
  // draftCapsProblem has passed it: an object of whole numbers keyed by cap group.
  const caps = saved as DraftCaps;
  const out: DraftCaps = {};
  for (const g of DRAFT_CAP_GROUPS) if (caps[g] != null) out[g] = caps[g];
  return Object.keys(out).length ? out : null;
}

/** The pick rule a best ball league's drafts play under (its draft caps), or null when it has none. Read through pickRuleFor. */
export function bestBallPickRule(settings: unknown): PickRule | null {
  const caps = bestBallDraftCaps(settings);
  if (!caps) return null;
  return (roster, next) => {
    const group = draftCapGroupOf(next.positions);
    const cap = group ? caps[group] : undefined;
    if (!group || cap == null) return null;
    const held = roster.filter((f) => draftCapGroupOf(f.positions) === group).length;
    return held >= cap ? `This team already has ${cap} ${CAP_NOUNS[group][cap === 1 ? 0 : 1]}, the most a team may draft` : null;
  };
}

/**
 * The order an autopick takes a team's players in: `ids` (the ones it may draft, best first on the board) given the
 * positions of the players the team already has.
 */
export type AutopickOrder = (rosterPositions: readonly (readonly string[])[], ids: readonly string[], positionsOf: (id: string) => readonly string[]) => string[];

/**
 * Need-aware autopick (Best Ball 40 plan E6, Oct 15 2026). In a best ball league with draft caps (a public room), an
 * autopick takes the best player on the board who fills one of the team's empty counted slots, and takes a bench
 * player, in board order, only once no player it may draft can fill one. The counted slots are the starting slots (the
 * standard's C, 1B, 2B, 3B, SS, IF, six OF, three UTIL and nine P). A player fills one when the team seats one more player in
 * them with him than without him, by the same matching the lineup uses, so UTIL takes any hitter and P any pitcher.
 * Counted slots come first however far down the board the best one for an open slot sits: an empty counted slot
 * scores zero every week, while a bench player counts only in a week he outscores a starter.
 * Every autopick reads it through server/hosted/draftLegality.ts after the caps, so it never takes a player the caps
 * refuse; it orders the board only, and a team's queue still goes first. Null for every other league, whose autopick
 * keeps the board's order.
 */
export function bestBallAutopickOrder(settings: unknown): AutopickOrder | null {
  if (!bestBallDraftCaps(settings)) return null;
  const slots = (fieldAt(settings, "roster", "slots") ?? {}) as RosterSlots;
  const custom = normalizeCustomSlots(fieldAt(settings, "roster", "customSlots"));
  if (activeCount(slots, custom) === 0) return null;
  const counted = (roster: readonly (readonly string[])[]) =>
    Object.values(assignSlots(roster.map((positions, i) => ({ id: String(i), positions })), slots, custom).slotOf).filter((s) => isScoringSlot(s, custom)).length;
  return (roster, ids, positionsOf) => {
    const before = counted(roster);
    // Players at the same positions fill the same slots, so each set of positions is seated once.
    const fillsBy = new Map<string, boolean>();
    const fills = (positions: readonly string[]) => {
      const key = positions.join(",").toUpperCase();
      if (!fillsBy.has(key)) fillsBy.set(key, counted([...roster, positions]) > before);
      return fillsBy.get(key)!;
    };
    const need: string[] = [];
    const bench: string[] = [];
    for (const id of ids) (fills(positionsOf(id)) ? need : bench).push(id);
    return [...need, ...bench];
  };
}

/** The caps for the rules text: a short list ("5 C, ..., 22 P") and the sentence under it, or null when there are none. */
export function bestBallCapsText(settings: unknown): { short: string; full: string } | null {
  const caps = bestBallDraftCaps(settings);
  if (!caps) return null;
  const short = DRAFT_CAP_GROUPS.filter((g) => caps[g] != null).map((g) => `${caps[g]} ${g}`).join(", ");
  return { short, full: `The most players a team may draft at each position: ${short}. A player counts at his first position, and a DH has no cap.` };
}

/**
 * Where the best ball rule's own switch, Auto-Set Best Lineup (rules.bestBall, W023), is offered: every format but roto,
 * which ignores the flag, and never in a best ball league, where the type forces it on.
 */
export const autoSetLineupOffered = (format: string | null | undefined, draftAndHold: boolean): boolean => format !== "roto_5x5" && !draftAndHold;

/** A best ball roster has no reserve spots (W082): nobody can move a player in or out of one. Null when it has none. */
export function bestBallRosterProblem(slots: Record<string, number> | null | undefined): string | null {
  const on = reserveSpotsOn(slots ?? {});
  return on.il || on.minors || on.na || on.taxi ? "A best ball league has no IL, NA, taxi or minors spots: nobody can make a move, so the bench is the depth." : null;
}

/**
 * The slot keys a best ball roster's slot grid shows, out of `keys` (W082): every starter and the bench, and a reserve
 * spot only while `slots` still holds one, so it can be cleared but never added.
 */
export const bestBallSlotKeys = (keys: readonly string[], slots: Record<string, number> | null | undefined): string[] =>
  keys.filter((k) => !isReserveSlot(k) || (Number(slots?.[k]) || 0) > 0);

/**
 * The rule parts a draft-and-hold league uses (W018, W083): nobody moves a player, so no IL, minors, rookie, offseason
 * or add-limit rules apply. Position eligibility and the lineup caps still do.
 */
export const BEST_BALL_RULE_PARTS = ["eligibility", "lineups"] as const;

/** A league's settings with the best ball type on: the two sections withBestBallLeague always writes, the rest as given. */
export type BestBallSettings = Record<string, unknown> & { bestBallLeague: Record<string, unknown>; rules: Record<string, unknown> };

/**
 * A new best ball league's settings: the type on, and the best ball rule on in its rules. It makes no moves (W018), so
 * no waiver, FAAB or trade section is kept (a template's or an API caller's included); the defaults still resolve.
 */
export function withBestBallLeague(settings: Record<string, unknown>): BestBallSettings {
  const { waivers: _w, faab: _f, trades: _t, ...rest } = settings;
  return { ...rest, bestBallLeague: { ...spreadOf(settings.bestBallLeague), enabled: true }, rules: { ...spreadOf(settings.rules), bestBall: true } };
}

/**
 * A best ball league as it is created: the type on
 * (withBestBallLeague), the best lineup picked once a week and, on the standard 40-man roster, the standard draft caps
 * (a roster of its own may need more of a position than they allow). A head-to-head points league, or one with games,
 * starts or innings caps, picks daily instead, since a weekly pick has neither (bestBallLeagueProblem). A period or caps
 * the settings already carry (a public room's) win.
 */
export function newBestBallLeague(settings: Record<string, unknown>): BestBallSettings {
  const out = withBestBallLeague(settings);
  const weekly = !isH2HFormat(String(fieldAt(out.scoring, "format") ?? "")) && !capsOn(resolveRules(savedRules(out)));
  const slots = fieldAt(out.roster, "slots") as Record<string, number> | null | undefined;
  const standardRoster = rosterPresetOf(slots, [{ key: "best_ball", slots: { ...BEST_BALL_SLOTS } }]) != null && !normalizeCustomSlots(fieldAt(out.roster, "customSlots")).length;
  return { ...out, bestBallLeague: { period: weekly ? "week" : "day", ...(standardRoster ? { draftCaps: { ...BEST_BALL_DRAFT_CAPS } } : {}), ...spreadOf(out.bestBallLeague) } };
}

const PERIOD_WORDS: Record<BestBallPeriod, { every: string; each: string }> = {
  day: { every: "Every day", each: "each day" },
  week: { every: "Every week, Monday to Sunday", each: "each week, Monday to Sunday," },
};

/** What draft and hold rules out, in words. */
export const BEST_BALL_NO_MOVES = "no adds, drops, waiver claims or trades";

/** The Rules tab and rules summary line for a best ball league. */
export const bestBallRulesLine = (settings: unknown): string =>
  `Draft and hold: ${BEST_BALL_NO_MOVES}. ${PERIOD_WORDS[bestBallPeriodOf(settings)].every}, the highest-scoring legal lineup on each roster counts.`;

/** The Rules tab's Auto-Set Best Lineup line: when the best lineup is picked. */
export const bestBallLineupLine = (settings: unknown): string =>
  `The best legal lineup is set for every team ${PERIOD_WORDS[bestBallPeriodOf(settings)].each} from the whole active roster, so lineups never lock.`;

/** The invite page's lineup words for a best ball league: what a joiner sets (nothing), and how often it is picked. */
export const bestBallInviteLines = (period: BestBallPeriod): { lineup: string; season: string } => ({
  lineup: `${PERIOD_WORDS[period].every}, the highest-scoring legal lineup on your roster counts. There is nothing to set.`,
  season: period === "week" ? "Weekly best ball, Monday to Sunday" : "Daily best ball",
});

/** A best ball period's name on the counted lineup: "Week 3, Apr 12 to 18" in a weekly league, else the day ("Apr 14"). */
export const bestBallPeriodLabel = (p: { kind: BestBallPeriod; number: number | null; startsOn: string; endsOn: string }): string =>
  p.kind === "week" ? `Week ${p.number}, ${fmtDaySpan(p.startsOn, p.endsOn)}` : fmtIsoMonthDay(p.startsOn);

/** The counted lineup's title: what best ball counted this period. */
export const BEST_BALL_COUNTED_TITLE = "Counted Lineup";
/** The counted lineup with nobody in it yet: no stats in the period so far, or a day outside the season. */
export const BEST_BALL_COUNTED_EMPTY = "Nobody has counted yet. The best lineup is picked from the players' stats as they come in.";
