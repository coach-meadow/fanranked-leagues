import { siteName, onNameChange } from "../../league-site/identity";
/**
 * Which season the League tab shows.
 * Pure, shared by the league shells' hook and its tests.
 *
 * The tab opens on the newest past season only while the league has no season under way: before its draft (setup,
 * predraft). A head-to-head league that already has this season's schedule opens on it. Roto and season-points leagues never have a schedule, so in those states the state alone
 * decides. Before the Oct 13 2026 fix "no matchups loaded" decided: roto and points leagues opened on last season all
 * year, and head-to-head leagues showed last season while their matchups loaded or after the read failed.
 *
 * The decision waits (null) for the reads it needs: the season list, and a head-to-head league's matchups. It never
 * guesses from a read still in flight, and a failed matchups read keeps the league's own season.
 */
import { type HostedFormat, isH2HFormat } from "./scoringFormats";
import type { SeasonSource } from "./archivedSeason";
import { andList } from "../words";
import type { AwardRow } from "./seasonAwards";
import type { RecordLine, RecordLineKey } from "./recordBook";
import type { HistoryStandingRow } from "./historyShapes";

/** League states with no season under way (hosted_leagues.state: setup, predraft, drafting, in_season, offseason).
 *  A running draft (drafting) is the season starting, so it opens on the league's own season. The offseason state
 *  keeps the season just completed as the league's own (seasonYear advances only on offseason -> predraft), so it
 *  opens on that season too; the newest past season would be the one before it.
 */
export const NO_SEASON_STATES: ReadonlySet<string> = new Set(["setup", "predraft"]);

/** A past season by its year, or the league's own season. */
export type SeasonPick = number | "current";

/** A season year from a route param, query value or link param ("2025"); null for anything else. */
export function parseSeasonYear(v: unknown): number | null {
  const s = String(v ?? "");
  return /^\d{4}$/.test(s) ? Number(s) : null;
}

/** Where a season sits against the league's own (League History PR 7c): its current season, a past one, or one not
 *  played yet. A league with no readable season of its own reads every season as current, so nothing is read as past. */
export function seasonScope(season: number, seasonYear: number | string | null | undefined): "current" | "past" | "future" {
  const own = seasonYear == null || seasonYear === "" ? NaN : Number(seasonYear);
  if (!Number.isFinite(own) || season === own) return "current";
  return season < own ? "past" : "future";
}

export interface SeasonViewFacts {
  /** hosted_leagues.state. */
  state: string;
  /** A head-to-head league (isH2HLeague): the only kind with a schedule. */
  h2h: boolean;
  /** This season's matchup rows: "loading" while the read is in flight, "failed" when it failed, else how many came back. */
  schedule: "loading" | "failed" | number;
  /** The past seasons the picker lists (pastSeasonChoices); null while the season list is loading. */
  past: readonly number[] | null;
}

/** The season the tab opens on before the member picks one; null until the reads it needs have landed. */
export function defaultSeasonView(f: SeasonViewFacts): SeasonPick | null {
  if (!NO_SEASON_STATES.has(f.state)) return "current";
  if (f.past == null) return null;
  if (!f.past.length) return "current";
  const newest = Math.max(...f.past);
  if (!f.h2h) return newest;
  if (f.schedule === "loading") return null;
  if (f.schedule === "failed") return "current";
  return f.schedule > 0 ? "current" : newest;
}

/** What the League tab knows before the season list lands: whether the reader is a member (the list is members-only,
 *  so a visitor always lands on the league's own season) and the league's settings. */
export interface SeasonViewHint { member: boolean; settings: any }

/** An import that brought in at least one finished season (settings.yahooImport, settings.fantraxImport). */
const importedFinished = (imp: any): boolean => Array.isArray(imp?.seasons) && imp.seasons.some((s: any) => s?.finished);

/**
 * While defaultSeasonView waits (null), whether the tab will most likely open on a past season, so its placeholder
 * takes that season's podium's shape instead of today's cards. Once the season list lands, the list
 * says. Before that, the settings: a league that rolled over (history.lastRollover) or imported a finished season from
 * Yahoo or Fantrax has a past season; a new league has none. Only the placeholder reads this, never the decision
 * itself: a wrong guess costs one redraw, never the wrong season.
 */
export function placeholderShowsPast(past: readonly number[] | null, hint: SeasonViewHint): boolean {
  if (past) return past.length > 0;
  if (!hint.member) return false;
  const s = hint.settings;
  return !!s?.history?.lastRollover || importedFinished(s?.yahooImport) || importedFinished(s?.fantraxImport);
}

/** One row of the season list (GET /history, seasonHistory): `detail` names what the season read can show. */
export interface SeasonListRow { season: number | string; detail?: readonly string[] | null; inProgress?: boolean }

/** A season the season read has something to show for: imported detail, or what it builds from the league's own
 *  archive row and final matchups (seasonHistory lists both). */
export function seasonHasDetail(s: SeasonListRow): boolean {
  return Array.isArray(s.detail) && s.detail.length > 0;
}

/** A past season the picker lists. `detail` is what its season read shows (the season list's kinds). */
export interface SeasonChoice { season: number; label: string; inProgress: boolean; detail: string[] }

/** The picker's label for the league's own season, "2027 (This Season)", so the way back from a past season reads as
 *  the way back. Past seasons keep their bare year.
 */
export function currentSeasonLabel(season: number): string {
  return `${season} (This Season)`;
}

/** The picker's past seasons, newest first: every season before the league's own that has something to show. */
export function pastSeasonChoices(seasons: readonly SeasonListRow[], currentSeason: number): SeasonChoice[] {
  return seasons
    .filter((s) => Number(s.season) < currentSeason && seasonHasDetail(s))
    .map((s) => ({ season: Number(s.season), label: String(s.season), inProgress: !!s.inProgress, detail: [...(s.detail ?? [])] }))
    .sort((a, b) => b.season - a.season);
}

/** The note under every list of past seasons' finishes. */
export const SEASON_FINISH_NOTE = "Each finish is credited to the manager's current team.";

/** The line when no past season is in the books: the League History hub's Seasons view and the League tab's League
 *  History card. */
export const NO_SEASONS_LINE = "No seasons are in the books yet. The first rollover writes one.";

type StoredFormat = { format?: HostedFormat | string | null } | null | undefined;

/**
 * Whether a past season was played head to head, by the format it stored. Only a
 * stored format counts: imported standings' format, else the matchups' (an import's, or the league's own finals,
 * which are always head to head). Standings the season read built from the archive's lines (`fromArchive`) carry a
 * guessed format (standingsFromArchive reads a record line, or one it cannot read, as head-to-head categories), so
 * they count for nothing. Null when the season stored no format: the caller falls back to the league's
 * (seasonShowsMatchups, the Oct 9 rule).
 */
export function seasonPlayedH2H(d: { standings?: StoredFormat; matchups?: StoredFormat; fromArchive?: readonly string[] | null }): boolean | null {
  const imported = d.fromArchive?.includes("standings") ? null : d.standings?.format;
  const format = imported || d.matchups?.format;
  return format ? isH2HFormat(format) : null;
}

/**
 * Whether a season's matchups show: the League tab's matchup card and module for the league's own season, and the
 * season summary's (the Season Viewer's tab). The League tab shows a past season's podium only. The league's own season follows the league's format. A past season follows the format it stored, so a season played head
 * to head shows its matchups after the league moved to roto, and a roto season shows none in a league that plays head
 * to head now. With no stored format, or until its read lands, the league's format decides.
 */
export function seasonShowsMatchups(f: { past: boolean; leagueH2H: boolean; pastH2H: boolean | null }): boolean {
  return f.past ? f.pastH2H ?? f.leagueH2H : f.leagueH2H;
}

/** The Season Viewer's tabs, in the approved design's order. */
export type SeasonTab = "final" | "standings" | "matchups" | "draft" | "moves" | "rosters";
export const SEASON_TABS: readonly SeasonTab[] = ["final", "standings", "matchups", "draft", "moves", "rosters"];

/** The Season Viewer's tabs for one season, in order: each view the season stores. Matchups show only when `h2h`
 * and the season stores some.
 */
export function seasonTabs(f: { standings: boolean; matchups: boolean; draft: boolean; moves: boolean; rosters: boolean; h2h: boolean }): SeasonTab[] {
  const on: Record<SeasonTab, boolean> = { final: true, standings: f.standings, matchups: f.h2h && f.matchups, draft: f.draft, moves: f.moves, rosters: f.rosters };
  return SEASON_TABS.filter((t) => on[t]);
}

/** A past season's source as the League History list's chip names it (the hub shows no chip for a season played here). */
export let SEASON_SOURCE_LABEL: Record<SeasonSource, string> = { here: `Played on ${siteName()}`, yahoo: "From Yahoo", fantrax: "From Fantrax", espn: "From ESPN", pasted: "Pasted Standings" }; onNameChange(() => { SEASON_SOURCE_LABEL = { here: `Played on ${siteName()}`, yahoo: "From Yahoo", fantrax: "From Fantrax", espn: "From ESPN", pasted: "Pasted Standings" }; });

/** A past season's source as the Season Viewer's facts line says it. */
export let SEASON_SOURCE_NOTE: Record<SeasonSource, string> = { here: `Played on ${siteName()}.`, yahoo: "Imported from Yahoo.", fantrax: "Imported from Fantrax.", espn: "Imported from ESPN.", pasted: "Standings pasted in by the commissioner." }; onNameChange(() => { SEASON_SOURCE_NOTE = { here: `Played on ${siteName()}.`, yahoo: "Imported from Yahoo.", fantrax: "Imported from Fantrax.", espn: "Imported from ESPN.", pasted: "Standings pasted in by the commissioner." }; });

/** The same as the desktop's Seasons table prints it in its Source column. */
export let SEASON_SOURCE_SHORT: Record<SeasonSource, string> = { here: `${siteName()}`, yahoo: "Yahoo", fantrax: "Fantrax", espn: "ESPN", pasted: "Pasted In" }; onNameChange(() => { SEASON_SOURCE_SHORT = { here: `${siteName()}`, yahoo: "Yahoo", fantrax: "Fantrax", espn: "ESPN", pasted: "Pasted In" }; });

/** The views a past season can hold beyond Final and Standings, as Final's "Not stored" line words them (tab order). */
export type GapView = "matchups" | "draft" | "moves" | "rosters";
const GAP_VIEWS: readonly GapView[] = ["matchups", "draft", "moves", "rosters"];
const GAP_WORD: Record<GapView, string> = { matchups: "matchups", draft: "the draft", moves: "moves", rosters: "closing rosters" };

/** The views a season does not store, in tab order. Matchups count only for a season played head to head: a roto or season points season never had any. Standings are left to Final's own line.
 */
export function missingSeasonViews(f: { has: { matchups: boolean; draft: boolean; moves: boolean; rosters: boolean }; h2h: boolean }): GapView[] {
  return GAP_VIEWS.filter((v) => !f.has[v] && (v !== "matchups" || f.h2h));
}

/** Why a source stores less, where one reason covers it. Yahoo and Fantrax store what the provider returned, and a
 *  season played here stores no draft, moves or rosters of its own, so those name no reason. */
export const SEASON_GAP_REASON: Partial<Record<SeasonSource, string>> = {
  pasted: "Pasted seasons bring standings only.",
  espn: "Seasons pulled from ESPN bring standings only.",
};

/** Final's line naming what the season does not store, or null when it stores every view. */
export function seasonGapNote(season: number, source: SeasonSource | null, missing: readonly GapView[]): string | null {
  if (!missing.length) return null;
  const reason = source ? SEASON_GAP_REASON[source] : undefined;
  return `Not stored for ${season}: ${andList(missing.map((v) => GAP_WORD[v]))}.${reason ? ` ${reason}` : ""}`;
}

/** The League History list's row for the league's own season: its chip and the line under it, by the league's state.
 *  The offseason holds the season just completed until the commissioner rolls the league over.
 */
export function liveSeasonText(state: string): { chip: string; note: string } {
  return state === "offseason"
    ? { chip: "Season Over", note: "It goes in the books when the commissioner rolls the league over." }
    : { chip: "In Progress", note: "This season's standings and matchups are on the League tab." };
}

/** The season the desktop Season Viewer opens on when the link names none: the newest finished season in the list
 *  (newest first), else the newest season, else none. */
export function defaultHubSeason(rows: readonly { season: number; inProgress: boolean }[]): number | null {
  return (rows.find((r) => !r.inProgress) ?? rows[0])?.season ?? null;
}

/** One item of Final's Season Awards strip (League History PR 7c). Award items carry no value or week: the archive
 *  stores the team, not the number. */
export interface SeasonStripItem { key: "bestRecord" | "mostPoints" | "toiletBowl" | "topWeek"; label: string; name: string; franchiseId: string | null; value: string | null; week: number | null }

const STRIP_AWARDS: readonly ("bestRecord" | "mostPoints" | "toiletBowl")[] = ["bestRecord", "mostPoints", "toiletBowl"];

/** Final's Season Awards strip, in order: Best Record, Most Points and Toilet Bowl Loser from the award rows (the podium
 *  already names the champion, runner-up and third), then Top Week, the season's best single week (its "best" record
 *  line, with that line's value and week). An item with no team drops out. */
export function seasonStrip(awards: readonly AwardRow[], lines: readonly RecordLine[]): SeasonStripItem[] {
  const out: SeasonStripItem[] = [];
  for (const key of STRIP_AWARDS) {
    const a = awards.find((r) => r.key === key);
    if (a?.name) out.push({ key, label: a.label, name: a.name, franchiseId: a.franchiseId, value: null, week: null });
  }
  const best = lines.find((l) => l.key === "best");
  if (best?.name) out.push({ key: "topWeek", label: "Top Week", name: best.name, franchiseId: best.franchiseId, value: best.value, week: best.week ?? null });
  return out;
}

/** One row of the desktop Final's Season Awards rail: the award, its team and what it won it with. */
export interface SeasonAwardItem { key: AwardRow["key"] | "topWeek"; label: string; name: string; franchiseId: string | null; value: string | null; week: number | null }

const RAIL_AWARDS: readonly AwardRow["key"][] = ["champion", "runnerUp", "bestRecord", "mostPoints", "toiletBowl"];

/**
 * The desktop Final's Season Awards: Champion, Runner-Up, Best Record, Most Points, Top Week and
 * Toilet Bowl Loser, each with its number where the season's standings hold one. The first three show the team's value
 * in the standings (`valueOf`, its record or its points); Most Points shows what `pointsOf` finds, points or category
 * wins, and names the team alone when the season kept neither. Third place and below stay on the podium and the standings.
 */
export function seasonAwardItems(awards: readonly AwardRow[], lines: readonly RecordLine[], rows: readonly HistoryStandingRow[], valueOf: (r: HistoryStandingRow) => string, pointsOf: (r: HistoryStandingRow) => string | null): SeasonAwardItem[] {
  const row = (a: AwardRow) => rows.find((r) => !!a.franchiseId && r.franchiseId === a.franchiseId) ?? rows.find((r) => r.name === a.name);
  const out: SeasonAwardItem[] = [];
  for (const key of RAIL_AWARDS) {
    const a = awards.find((r) => r.key === key);
    if (!a?.name) continue;
    const r = row(a);
    const value = !r || key === "toiletBowl" ? null : key === "mostPoints" ? pointsOf(r) : valueOf(r);
    out.push({ key, label: a.label, name: a.name, franchiseId: a.franchiseId, value, week: null });
  }
  const best = lines.find((l) => l.key === "best");
  if (best?.name) {
    const item: SeasonAwardItem = { key: "topWeek", label: "Top Week", name: best.name, franchiseId: best.franchiseId, value: best.value, week: best.week ?? null };
    const at = out.findIndex((i) => i.key === "toiletBowl");
    out.splice(at < 0 ? out.length : at, 0, item);
  }
  return out;
}

/** The matchup marks Final lists under the strip. The best week is the strip's Top Week, so it is not listed twice. */
export const SEASON_MARKS: readonly RecordLineKey[] = ["rout", "streak"];

/** Final's Season Marks: the lines named in SEASON_MARKS, in the record book's order. */
export function seasonMarks(lines: readonly RecordLine[]): RecordLine[] {
  return lines.filter((l) => SEASON_MARKS.includes(l.key));
}

// ── The Records view's Season control (League History PR 8b) ────────────────

export const ALL_TIME_LABEL = "All Time";
export const THIS_SEASON_AWARDS = "This Season's Awards";

/** One option of the Records view's Season control. `season` null is All Time. */
export interface RecordSeasonChoice { value: string; label: string; season: number | null }

/** What the Season control reads from the season list. SeasonsListResponse (historyParts.ts) fits; structural,
 *  because historyParts.ts imports this module. */
export interface RecordSeasonList { seasonYear: number; live: { season: number } | null; seasons: readonly SeasonListRow[] }

/** The finished past seasons with something to show, newest first (pastSeasonChoices without its in-progress rows). */
const finishedChoices = (list: RecordSeasonList) => pastSeasonChoices(list.seasons, list.seasonYear).filter((c) => !c.inProgress);

/**
 * The Records view's Season control, in order:
 * 1. All Time;
 * 2. the league's own season while one is under way (`live`), labelled currentSeasonLabel;
 * 3. every finished past season with something to show, newest first: pastSeasonChoices without its in-progress rows.
 * `season` is `wanted` when a choice offers it, else null (All Time). `value` is the select's value: "all" for All
 * Time, else the year. `open` is the past season "See full season" opens: `season` when it is a past choice, else null.
 */
export function recordSeasonPicker(list: RecordSeasonList, wanted: number | null): { choices: RecordSeasonChoice[]; season: number | null; value: string; open: number | null } {
  const past = finishedChoices(list);
  const choices: RecordSeasonChoice[] = [
    { value: "all", label: ALL_TIME_LABEL, season: null },
    ...(list.live ? [{ value: String(list.live.season), label: currentSeasonLabel(list.live.season), season: list.live.season }] : []),
    ...past.map((c) => ({ value: String(c.season), label: c.label, season: c.season })),
  ];
  const picked = wanted == null ? undefined : choices.find((c) => c.season === wanted);
  const season = picked?.season ?? null;
  return { choices, season, value: picked?.value ?? "all", open: season != null && past.some((c) => c.season === season) ? season : null };
}

/**
 * Whose awards sit beside the book, and their head. `season` undefined means the league's own season, as awardsKey and
 * AwardsPanel read it.
 * - A past season: that season's, "{year} Awards".
 * - The live season: "This Season's Awards".
 * - All Time: the live season while one is under way. Otherwise the newest finished season, picked by
 *   defaultHubSeason over the picker's past choices; else null.
 */
export function recordsAwards(season: number | null, list: RecordSeasonList): { season: number | undefined; title: string } | null {
  const thisSeason = { season: undefined, title: THIS_SEASON_AWARDS };
  const pastOf = (y: number) => ({ season: y, title: `${y} Awards` });
  if (season != null) return season === list.live?.season || season === list.seasonYear ? thisSeason : pastOf(season);
  if (list.live) return thisSeason;
  const newest = defaultHubSeason(finishedChoices(list));
  return newest != null ? pastOf(newest) : null;
}
