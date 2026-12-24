/**
 * The invite page's rules: the league's rules drawn the way League
 * Setup draws them, a table per setup step with the setting's name and the league's answer on one line, and the
 * longer words moved off the page into an info tip, with a small picture where one helps (a sample week, every
 * roster spot, the lineup week, the waiver order, the calendar, the bracket, the keepers on a draft board).
 *
 * The words are the Rules tab's (rulesSummary.ts): this module only files each line under its setup step, says which
 * help entry and picture go with it, and builds the pictures' plain values from the settings. A league in its first
 * season (nobody has a roster yet) has no keepers to set, so its keeper line says when keepers start. Pure.
 */
import { rulesSummary, shortDay, type RuleLine } from "./rulesSummary";
import { SETTINGS_HELP, type SettingsHelpKey } from "./settingsHelp";
import { settingsStepLabel } from "./settingsSteps";
import { titleCase } from "./titleCase";
import { categoryLabel } from "./setup";
import { periodOf } from "./scoringPeriods";
import { isLowerBetter, isPitcherStat, isPointsFormat, scoringContext } from "./scoringFormats";
import { h2hModeOf, byeCount } from "./standings";
import { resolveRules, dailyLineupChanges, type SavedRules } from "./rules";
import { resolveWaiverSettings, runScheduleLine } from "./waivers";
import { orderAllCats, pointValueRows } from "./categoryOrder";
import { PAYOUTS_LABEL, payoutsLine, resolvePayouts } from "./payouts";
import { resolveReviewPolicy, reviewModeName } from "./transactions";
import { playoffRoundName, effectiveSideOptions } from "./bracket";
import { bracketPlayed } from "./playoffEligibility";
import { addDays } from "./sideGames";
import { usesKeepers } from "./keeperRules";
import { resolveKeeperSettings, keepersFillLastPicks } from "./keeperCost";
import { contractModeOn } from "./keeperSalaryCap";
import { ACTIVE_SLOTS, HITTER_ACTIVE_SLOTS, draftableCount, normalizeCustomSlots } from "./rosterSlots";
import { BASEBALL_PITCHER_SLOTS } from "../constants/sports";
import { DAY_NAMES } from "./etTime";
import { fieldAt } from "./jsonRead";

/** The tables, in the order the invite shows them. Each is one setup step or two that sit side by side in the wizard. */
export type InviteRuleGroup = "scoring" | "rosters" | "season" | "draft" | "moves" | "money" | "more";
const GROUP_ORDER: readonly InviteRuleGroup[] = ["scoring", "rosters", "season", "draft", "moves", "money", "more"];

/** A small picture in a tip. Plain values only; the page draws them. */
export type InviteRuleGraphic =
  | { kind: "categories"; groups: { label: string; cats: { label: string; lower: boolean; result: "win" | "loss" | "tie" | null }[] }[]; line: string | null }
  | { kind: "slots"; groups: { label: string; slots: { label: string; tone: "hitter" | "pitcher" | "bench" | "il" | "minors" }[] }[] }
  | { kind: "week"; days: { label: string; lock: boolean }[] }
  | { kind: "minimum"; rows: { label: string; pct: number; ok: boolean; text: string }[]; markPct: number }
  | { kind: "queue"; rows: { n: number; text: string; win: boolean }[] }
  | { kind: "flow"; steps: { label: string; done: boolean }[] }
  | { kind: "calendar"; segments: { left: number; width: number; tone: "season" | "playoffs" }[]; pin: number | null; legend: { day: string; label: string; tone: "season" | "deadline" | "playoffs" }[] }
  | { kind: "bracket"; rounds: { label: string; day: string | null; lines: string[] }[] }
  | { kind: "board"; label: string; cells: ("pick" | "keeper")[]; line: string };

export interface InviteRuleRow {
  key: string;
  /** Title Case, the setting's name as setup says it. */
  label: string;
  /** Title Case, the league's answer. */
  value: string;
  /** What the tip says about this league's answer, in sentences; empty when the answer says it all. */
  more: string;
  /** The setting's help entry: the tip's title and its general words. */
  help: SettingsHelpKey | null;
  graphic: InviteRuleGraphic | null;
  /** In a points league, what each stat is worth, for the desktop page to draw; the phone keeps the row and its tip. */
  points?: { label: string; stats: { label: string; points: string }[] }[];
  /** Answers the desktop page lists on rows of their own: when claims run, how the pot is split. */
  also?: { label: string; value: string }[];
}
export interface InviteRuleSection { key: InviteRuleGroup; label: string; rows: InviteRuleRow[] }

/** What the invite knows beyond the settings: the league, its calendar as resolved, and whether anyone has a roster yet. */
export interface InviteRulesInput {
  leagueType: string | null;
  teamCount: number;
  seasonYear: number;
  calendar: { opens: string; seasonEnd: string; tradeDeadline: string | null; playoffsStart: string | null };
  /** Nobody in the league has a player yet: the first draft is still ahead, so there is nothing to keep. */
  firstSeason: boolean;
  /** Lines the invite adds beyond the Rules tab's (the draft's options). */
  extra?: readonly RuleLine[];
}

/** Each Rules tab line by its label: the table it goes in and its help entry. Lines not listed go in More Rules. */
const LINE_SPECS: Readonly<Record<string, { group: InviteRuleGroup; help: SettingsHelpKey | null }>> = {
  Scoring: { group: "scoring", help: "scoringFormat" },
  Guillotine: { group: "scoring", help: null },
  "Best Ball": { group: "scoring", help: null },
  "Innings Minimum": { group: "scoring", help: "ipMinimum" },
  [SETTINGS_HELP.guillotineIpPerWeek.label]: { group: "scoring", help: "guillotineIpPerWeek" },
  [SETTINGS_HELP.gamesMinimum.label]: { group: "scoring", help: "gamesMinimum" },
  [SETTINGS_HELP.minGamePoints.label]: { group: "scoring", help: "minGamePoints" },
  [SETTINGS_HELP.matchupTiebreakers.label]: { group: "scoring", help: "matchupTiebreakers" },
  [SETTINGS_HELP.countZeroZero.label]: { group: "scoring", help: "countZeroZero" },
  [SETTINGS_HELP.medianGame.label]: { group: "scoring", help: "medianGame" },
  [SETTINGS_HELP.ipMax.label]: { group: "scoring", help: "ipMax" },
  Roster: { group: "rosters", help: "rosterSlots" },
  "Lineup and Roster Rules": { group: "rosters", help: null },
  "NA Spots": { group: "rosters", help: null },
  "Taxi Spots": { group: "rosters", help: null },
  "Player Pool": { group: "rosters", help: "playerPool" },
  "Copies of Each Player": { group: "rosters", help: null },
  Lineups: { group: "rosters", help: "lineupCadence" },
  [SETTINGS_HELP.gamesCapPerSlot.label]: { group: "rosters", help: "gamesCapPerSlot" },
  [SETTINGS_HELP.illegalRosterMode.label]: { group: "rosters", help: "illegalRosterMode" },
  "Scoring Period": { group: "season", help: null },
  "Season Calendar": { group: "season", help: "seasonCalendar" },
  Playoffs: { group: "season", help: "playoffTeams" },
  Divisions: { group: "season", help: "divisionNames" },
  "Draft Caps": { group: "draft", help: null },
  Draft: { group: "draft", help: null },
  "Keepers per Team": { group: "draft", help: "keepersPerTeam" },
  Keepers: { group: "draft", help: null },
  "Team Salary Cap": { group: "draft", help: "capTotal" },
  "Waiver Mode": { group: "moves", help: "waiverMode" },
  [SETTINGS_HELP.freeAgentSystem.label]: { group: "moves", help: "freeAgentSystem" },
  [SETTINGS_HELP.openPickups.label]: { group: "moves", help: "openPickups" },
  "Trade Review": { group: "moves", help: "tradeReview" },
  [SETTINGS_HELP.multiTeamManagers.label]: { group: "moves", help: "multiTeamManagers" },
  Dues: { group: "money", help: "duesPerTeam" },
  Prizes: { group: "money", help: null },
};
/** Said by the page's header already. */
const SKIP = new Set(["League Type"]);

function groupLabel(g: InviteRuleGroup, league: { leagueType: string | null; settings: unknown }): string {
  switch (g) {
    case "scoring": return settingsStepLabel("scoring", league);
    case "rosters": return `${settingsStepLabel("rosters", league)} and ${settingsStepLabel("lineups", league)}`;
    case "season": return settingsStepLabel("season", league);
    case "draft": return `${settingsStepLabel("draft", league)} and ${settingsStepLabel("keepers", league)}`;
    case "moves": return `${settingsStepLabel("freeagents", league)} and ${settingsStepLabel("trades", league)}`;
    case "money": return settingsStepLabel("money", league);
    default: return "More Rules";
  }
}

/** The invite's rule tables. */
export function inviteRuleSections(settings: unknown, input: InviteRulesInput): InviteRuleSection[] {
  const s = settings ?? {};
  const lines = [...rulesSummary(s, { leagueType: input.leagueType, teamCount: input.teamCount }), ...(input.extra ?? [])];
  // A league with no season plan has no calendar line; the invite still says when the season runs.
  if (!lines.some((l) => l.label === "Season Calendar") && input.calendar.opens && input.calendar.seasonEnd) {
    lines.push({ label: "Season Calendar", value: titleCase(`${shortDay(input.calendar.opens)} to ${shortDay(input.calendar.seasonEnd)}`), detail: "" });
  }
  const groups = new Map<InviteRuleGroup, InviteRuleRow[]>();
  for (const line of lines) {
    if (SKIP.has(line.label)) continue;
    const spec = LINE_SPECS[line.label] ?? { group: "more" as const, help: null };
    let value = line.value;
    let more = line.detail ? `${line.detail.replace(/\.$/, "")}.` : "";
    // A first season: keepers start next year.
    if (line.label === "Keepers per Team" && input.firstSeason) {
      const count = resolveKeeperSettings(s).count;
      if (count > 0) {
        value = titleCase(`${count} per team, starting ${input.seasonYear + 1}`);
        more = `No keepers this season: every team drafts a full roster. After the season each team keeps up to ${count}.${more ? ` ${more}` : ""}`;
      }
    }
    const row: InviteRuleRow = { key: line.label, label: line.label, value, more, help: spec.help, graphic: graphicFor(line.label, s, input), ...deskExtras(line.label, s) };
    groups.set(spec.group, [...(groups.get(spec.group) ?? []), row]);
  }
  const league = { leagueType: input.leagueType, settings: s };
  return GROUP_ORDER.filter((g) => groups.get(g)?.length).map((g) => ({ key: g, label: groupLabel(g, league), rows: groups.get(g)! }));
}

/** What the desktop page draws beyond the row itself. */
function deskExtras(label: string, s: unknown): Pick<InviteRuleRow, "points" | "also"> {
  if (label === "Scoring" && isPointsFormat(String(fieldAt(s, "scoring", "format") ?? ""))) {
    const ctx = scoringContext(fieldAt(s, "scoring") ?? {});
    const rows = pointValueRows(fieldAt(s, "scoring", "weights") as Parameters<typeof pointValueRows>[0], ctx);
    const side = (pitcher: boolean) => rows.filter((r) => isPitcherStat(r.key, ctx) === pitcher).map((r) => ({ label: r.label, points: r.points }));
    const points = [{ label: "Hitting", stats: side(false) }, { label: "Pitching", stats: side(true) }].filter((g) => g.stats.length);
    return points.length ? { points } : {};
  }
  if (label === "Waiver Mode") {
    const ws = resolveWaiverSettings(s, "dynasty");
    return ws.mode === "continual" ? {} : { also: [{ label: "Claims Run", value: runScheduleLine(ws).replace(/^Claims run (on )?/, "").replace(/\.$/, "").replace(/^e/, "E") }] };
  }
  if (label === "Dues") {
    const line = payoutsLine(resolvePayouts(s));
    return line ? { also: [{ label: PAYOUTS_LABEL, value: line.charAt(0).toUpperCase() + line.slice(1) }] } : {};
  }
  return {};
}

/** settings.rules as saved, for resolveRules, which fills in whatever it leaves out. */
const savedRulesOf = (s: unknown) => fieldAt(s, "rules") as SavedRules | null | undefined;

function graphicFor(label: string, s: unknown, input: InviteRulesInput): InviteRuleGraphic | null {
  switch (label) {
    case "Scoring": return categoriesGraphic(s);
    case "Roster": return slotsGraphic(s);
    case "Lineups": return weekGraphic(s);
    case "Innings Minimum": return minimumGraphic(resolveRules(savedRulesOf(s)).ipMinimum, "IP");
    case "Waiver Mode": return queueGraphic(s, input.teamCount);
    case "Trade Review": return flowGraphic(s);
    case "Season Calendar": return calendarGraphic(input.calendar);
    case "Playoffs": return bracketGraphic(s, input.calendar.playoffsStart, input.teamCount);
    case "Keepers per Team": return boardGraphic(s, input);
    default: return null;
  }
}

/** The categories by side; a head-to-head league also shows a sample week, won and lost by category. */
function categoriesGraphic(s: unknown): InviteRuleGraphic | null {
  const format = String(fieldAt(s, "scoring", "format") ?? "roto_5x5");
  const catsRaw = fieldAt(s, "scoring", "categories");
  const cats: string[] = Array.isArray(catsRaw) ? orderAllCats(catsRaw.map(String), scoringContext(fieldAt(s, "scoring") ?? {})) : [];
  if (isPointsFormat(format) || !cats.length) return null;
  const ctx = scoringContext(fieldAt(s, "scoring") ?? {});
  const h2h = format === "h2h_categories";
  // A made-up week: a loss every third category and a tie in the last, so the week is a clear win.
  const results = new Map(cats.map((c, i) => [c, !h2h ? null : i === cats.length - 1 && cats.length > 2 ? "tie" as const : i % 3 === 2 ? "loss" as const : "win" as const]));
  const side = (pitcher: boolean) => cats.filter((c) => isPitcherStat(c, ctx) === pitcher).map((c) => ({ label: categoryLabel(c, ctx), lower: isLowerBetter(c, ctx), result: results.get(c) ?? null }));
  const groups = [{ label: "Hitting", cats: side(false) }, { label: "Pitching", cats: side(true) }].filter((g) => g.cats.length);
  let line: string | null = null;
  if (h2h) {
    const count = (r: string) => cats.filter((c) => results.get(c) === r).length;
    const [w, l, t] = [count("win"), count("loss"), count("tie")];
    const tally = `Win ${w}, lose ${l}${t ? `, tie ${t}` : ""}`;
    line = h2hModeOf(s) === "most_categories" ? `${tally}: one win for the week` : `${tally}: a ${w}-${l}${t ? `-${t}` : ""} week in the standings`;
  }
  return { kind: "categories", groups, line };
}

const SLOT_SHORT: Record<string, string> = { UTIL: "UT", IR: "IL", IL: "IL", IR60: "IL60", IL60: "IL60", MiLB: "MIN", BN: "BN", NA: "NA", TAXI: "TAXI" };
const RESERVE_ORDER: readonly { key: string; tone: "bench" | "il" | "minors" }[] = [
  { key: "BN", tone: "bench" }, { key: "IR", tone: "il" }, { key: "IL", tone: "il" }, { key: "IR60", tone: "il" }, { key: "IL60", tone: "il" },
  { key: "MiLB", tone: "minors" }, { key: "NA", tone: "minors" }, { key: "TAXI", tone: "minors" },
];
const PITCHER_SET = new Set<string>(BASEBALL_PITCHER_SLOTS);

/** Every roster spot, starters then the rest. */
function slotsGraphic(s: unknown): InviteRuleGraphic | null {
  const slots = (fieldAt(s, "roster", "slots") ?? null) as Record<string, number> | null;
  if (!slots) return null;
  const many = (key: string) => Math.max(0, Math.min(15, Number(slots[key]) || 0));
  const custom = normalizeCustomSlots(fieldAt(s, "roster", "customSlots") ?? fieldAt(s, "customSlots")).filter((c) => c.count > 0);
  type Slot = { label: string; tone: "hitter" | "pitcher" | "bench" | "il" | "minors" };
  const starters: Slot[] = [];
  for (const key of HITTER_ACTIVE_SLOTS) for (let i = 0; i < many(key); i++) starters.push({ label: SLOT_SHORT[key] ?? key, tone: "hitter" });
  for (const c of custom) for (let i = 0; i < Math.min(15, c.count); i++) starters.push({ label: c.label, tone: c.eligible.every((k) => PITCHER_SET.has(k)) ? "pitcher" : "hitter" });
  for (const key of ACTIVE_SLOTS.filter((k) => PITCHER_SET.has(k))) for (let i = 0; i < many(key); i++) starters.push({ label: key, tone: "pitcher" });
  const rest: Slot[] = [];
  for (const r of RESERVE_ORDER) for (let i = 0; i < many(r.key); i++) rest.push({ label: SLOT_SHORT[r.key] ?? r.key, tone: r.tone });
  const groups = [{ label: "Starters", slots: starters }, { label: "Bench and Reserve", slots: rest }].filter((g) => g.slots.length);
  return groups.length ? { kind: "slots", groups } : null;
}

/** A weekly lineup's week: it locks on the first day and holds through the last. */
function weekGraphic(s: unknown): InviteRuleGraphic | null {
  const rules = resolveRules(savedRulesOf(s));
  if (rules.bestBall || rules.lineups.cadence !== "weekly" || dailyLineupChanges(rules)) return null;
  const p = periodOf(s);
  if (p.kind !== "weekly") return null;
  return { kind: "week", days: Array.from({ length: 7 }, (_, i) => ({ label: DAY_NAMES[(p.startDay + i) % 7].slice(0, 3), lock: i === 0 })) };
}

/** Two made-up staffs against the minimum: one short of it, one past it. */
function minimumGraphic(min: number, unit: string): InviteRuleGraphic | null {
  if (!(min > 0)) return null;
  const scale = min * 1.25;
  const row = (label: string, share: number) => {
    const n = Math.round(min * share);
    return { label, pct: Math.round((n / scale) * 100), ok: n >= min, text: `${n.toLocaleString("en-US")} ${unit}, ${n >= min ? "counts" : "short"}` };
  };
  return { kind: "minimum", rows: [row("Team A", 0.75), row("Team B", 1.2)], markPct: Math.round((min / scale) * 100) };
}

/** The claim order: rolling priority sends the winner to the end, reverse standings starts from last place. */
function queueGraphic(s: unknown, teamCount: number): InviteRuleGraphic | null {
  const ws = resolveWaiverSettings(s, "dynasty");
  if (ws.mode === "rolling") {
    return { kind: "queue", rows: [{ n: 1, text: "Team A claims the player first", win: true }, { n: 2, text: "Team B", win: false }, { n: 3, text: "Team C", win: false }, { n: Math.max(4, teamCount), text: "Team A, now at the end", win: false }] };
  }
  if (ws.mode === "reverse_standings") {
    return { kind: "queue", rows: [{ n: 1, text: "Last place gets the first claim", win: true }, { n: 2, text: "Next to last", win: false }, { n: 3, text: "And so on up the standings", win: false }] };
  }
  return null;
}

/** What an accepted trade goes through. */
function flowGraphic(s: unknown): InviteRuleGraphic {
  const rp = resolveReviewPolicy(s);
  const middle = rp.mode === "none" ? [] : [{ label: titleCase(reviewModeName(rp)), done: false }];
  return { kind: "flow", steps: [{ label: "Offer", done: true }, { label: "Accepted", done: true }, ...middle, { label: "Next Day", done: false }] };
}

const dayOf = (iso: string) => Date.parse(`${iso}T12:00:00Z`) / 86_400_000;

/** The season as a bar: the regular season, the playoffs, and the trade deadline as a pin. */
function calendarGraphic(c: InviteRulesInput["calendar"]): InviteRuleGraphic | null {
  if (!c.opens || !c.seasonEnd) return null;
  const start = dayOf(c.opens), span = dayOf(c.seasonEnd) - start;
  if (!(span > 0)) return null;
  const at = (iso: string | null) => (iso ? Math.max(0, Math.min(100, Math.round(((dayOf(iso) - start) / span) * 1000) / 10)) : null);
  const po = at(c.playoffsStart);
  const segments = po != null && po > 0 && po < 100
    ? [{ left: 0, width: po, tone: "season" as const }, { left: po, width: Math.round((100 - po) * 10) / 10, tone: "playoffs" as const }]
    : [{ left: 0, width: 100, tone: "season" as const }];
  const legend: { day: string; label: string; tone: "season" | "deadline" | "playoffs" }[] = [{ day: shortDay(c.opens), label: "Opening Day", tone: "season" }];
  if (c.tradeDeadline) legend.push({ day: shortDay(c.tradeDeadline), label: "Trade Deadline", tone: "deadline" });
  if (po != null && po < 100) legend.push({ day: shortDay(c.playoffsStart), label: "Playoffs Start", tone: "playoffs" });
  legend.push({ day: shortDay(c.seasonEnd), label: "Last Day", tone: "season" });
  return { kind: "calendar", segments, pin: at(c.tradeDeadline), legend };
}

/** The bracket round by round: the first round's games and byes, then how many games each later round plays. */
function bracketGraphic(s: unknown, playoffsStart: string | null, teamCount: number): InviteRuleGraphic | null {
  const format = String(fieldAt(s, "scoring", "format") ?? "roto_5x5");
  const pt = Number(fieldAt(s, "playoffs", "teams") ?? 0);
  if (!bracketPlayed(format, pt) || pt > 16) return null;
  const total = Math.ceil(Math.log2(pt));
  const byes = byeCount(pt);
  const wpr = Math.max(1, Number(fieldAt(s, "playoffs", "weeksPerRound") ?? 1));
  const roundWeeks = fieldAt(s, "playoffs", "roundWeeks");
  const custom = Array.isArray(roundWeeks) && roundWeeks.length > 0;
  const third = effectiveSideOptions(fieldAt(s, "playoffs") as Parameters<typeof effectiveSideOptions>[0], { teamCount }).placement === "third";
  const rounds = Array.from({ length: total }, (_, i) => {
    const r = i + 1;
    const day = playoffsStart && !custom ? shortDay(addDays(playoffsStart, i * wpr * 7)) : null;
    let lines: string[];
    if (r === 1) {
      lines = Array.from({ length: byes }, (_, k) => `${k + 1} seed: bye`);
      for (let a = byes + 1, b = pt; a < b; a++, b--) lines.push(`${a} seed v ${b} seed`);
    } else {
      const games = 2 ** (total - r);
      lines = [games === 1 ? "The final" : `${games} games`];
      if (r === total && third) lines.push("Third-place game");
    }
    return { label: playoffRoundName(r, pt), day, lines };
  });
  return { kind: "bracket", rounds };
}

/** A team's next draft with its keepers in the picks they use, where the keeper rule says which picks. */
function boardGraphic(s: unknown, input: InviteRulesInput): InviteRuleGraphic | null {
  if (!usesKeepers({ leagueType: input.leagueType, settings: s }) || contractModeOn(s) || !fieldAt(s, "roster", "slots")) return null;
  const k = resolveKeeperSettings(s);
  const rounds = draftableCount(fieldAt(s, "roster", "slots") as Parameters<typeof draftableCount>[0], normalizeCustomSlots(fieldAt(s, "roster", "customSlots") ?? fieldAt(s, "customSlots")));
  if (!(k.count > 0) || rounds <= k.count || rounds > 60) return null;
  let kept: Set<number>;
  let line: string;
  if (keepersFillLastPicks(s)) { kept = new Set(Array.from({ length: k.count }, (_, i) => rounds - i)); line = `Keepers use your last ${k.count} picks, so you draft ${rounds - k.count} new players.`; }
  else if (k.cost.model === "flat_rounds") { kept = new Set(Array.from({ length: k.count }, (_, i) => i + 1)); line = `Keepers use your first ${k.count} picks, so you draft ${rounds - k.count} new players.`; }
  else if (k.cost.model === "forfeit_pick" && k.cost.rounds.length) { kept = new Set(k.cost.rounds.slice(0, k.count)); line = `Each keeper uses one of the named picks.`; }
  else return null;
  const year = input.firstSeason ? `${input.seasonYear + 1} ` : "";
  return { kind: "board", label: titleCase(`Your ${year}draft with ${k.count} keepers`), cells: Array.from({ length: rounds }, (_, i) => (kept.has(i + 1) ? "keeper" : "pick")), line };
}
