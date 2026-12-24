/**
 * A season's awards, pure. The one home for the played and projected rules: standingsSnapshot
 * (server/hosted/rollover.ts) feeds it the standings, and the trophy case, the prize board, the rollover archive
 * and the Awards table read the `state` it returns instead of deciding again.
 */
import { placeTitle } from "./playoffBracket";
import { importedLeadersPatch, type DetailStandingRow } from "./pastStandings";

/**
 * Where a season's awards stand. `unplayed`: no game is final, so nothing is an award (an untouched table ranks by
 * last season's finish or draft position). `in_progress`: games are final but the season runs and the bracket has not
 * decided it, so the champion and runner-up are only the standings leaders. `final`: the bracket decided it, or the
 * season is no longer running.
 */
export type AwardsState = "unplayed" | "in_progress" | "final";

/** `played`: a final result stands behind the standings order (rankedFranchiseIds source "standings").
 *  `decided`: the bracket named a champion. `leagueState`: the league row's state; only "in_season" leaves the
 *  champion a projection. */
export function awardsState(f: { played: boolean; decided: boolean; leagueState: string | null | undefined }): AwardsState {
  if (!f.played && !f.decided) return "unplayed";
  return f.decided || f.leagueState !== "in_season" ? "final" : "in_progress";
}

/**
 * The league state a season being archived is read under: an archived season is over, so its awards
 * read "final" and its prizes "won" even when the archive is written while the league row still says in season (a
 * rollover forced before the last scored day, or closeSeason's prize read before its state change). A season with
 * nothing played stays "unplayed". Live reads keep the league's own state.
 */
export const ARCHIVED_LEAGUE_STATE = "offseason";

export interface SeasonAwardFacts {
  /** The teams best first (rankedFranchiseIds). */
  ranked: string[];
  /** A final result stands behind that order (rankedFranchiseIds source "standings"). */
  played: boolean;
  /** Season points by franchise in standings order: H2H points for (category wins in a categories league), or roto or league points. */
  points: Map<string, number>;
  /** settings.playoffs: the bracket's champion, runner-up, toilet bowl loser and placement games. */
  playoffs: { champion?: string | null; runnerUp?: string | null; toiletBowlLoser?: string | null; places?: Record<string, number> | null; finish?: Record<string, number> | null; toiletPlaces?: Record<string, number> | null };
  /** The league row's state; only "in_season" leaves the champion a projection. */
  leagueState: string | null | undefined;
  name: Map<string, string>;
}

/** The season's awards from its standings, with the state that says whether they stand yet. */
export function seasonAwardsFrom(f: SeasonAwardFacts) {
  const { playoffs, name } = f;
  const decided = !!playoffs.champion;
  const state = awardsState({ played: f.played, decided, leagueState: f.leagueState });
  const leader = (i: number): string | null => (f.played ? f.ranked[i] ?? null : null);
  const champion: string | null = playoffs.champion ?? leader(0);
  const runnerUp: string | null = playoffs.runnerUp ?? leader(1);
  const bestRecord = leader(0);
  // Most Points needs points: a table of zeros names nobody.
  const top = f.played ? [...f.points.entries()].sort((a, b) => b[1] - a[1])[0] : undefined;
  const mostPoints = top && top[1] > 0 ? top[0] : null;
  const awards = {
    champion, championName: champion ? name.get(champion) ?? null : null,
    runnerUp, runnerUpName: runnerUp ? name.get(runnerUp) ?? null : null,
    bestRecord, bestRecordName: bestRecord ? name.get(bestRecord) ?? null : null,
    mostPoints, mostPointsName: mostPoints ? name.get(mostPoints) ?? null : null,
    playoffChampion: decided,
    // #2232 side brackets: the toilet bowl loser and the placement games' final places ride along in the archive.
    toiletBowlLoser: playoffs.toiletBowlLoser ?? null,
    toiletBowlLoserName: playoffs.toiletBowlLoser ? name.get(playoffs.toiletBowlLoser) ?? null : null,
    places: Object.entries((playoffs.places ?? {}) as Record<string, number>)
      .filter(([, place]) => Number.isFinite(Number(place)))
      .map(([franchiseId, place]) => ({ place: Number(place), franchiseId, name: name.get(franchiseId) ?? "Team" }))
      .sort((a, b) => a.place - b.place),
    // Dec 5 2026: every playoff team's finish and the winners-advance toilet bowl's places, kept with the season so the
    // next draft can be ordered by them after the rollover clears the bracket (draftOrderBasis.ts). Only when recorded.
    ...(playoffs.finish ? { playoffFinish: { ...playoffs.finish } } : {}),
    ...(playoffs.toiletPlaces ? { toiletPlaces: { ...playoffs.toiletPlaces } } : {}),
  };
  return { awards, state };
}

/**
 * Who holds an archived award. The franchise it was
 * archived under, else the one current franchise whose name is exactly the name it was won under: a renewed league's
 * last season and an unlinked import archive the name only, and the renewed copy keeps every team's name. Null when
 * neither (a team that left, or two current teams share the name).
 */
export function awardHolder(id: string | null | undefined, wonAs: string | null | undefined, current: readonly { id: string; name: string }[]): string | null {
  if (id) return String(id);
  const won = String(wonAs ?? "");
  if (!won) return null;
  const same = current.filter((f) => f.name === won);
  return same.length === 1 ? String(same[0].id) : null;
}

export type AwardKey = "champion" | "runnerUp" | "bestRecord" | "mostPoints" | "place" | "toiletBowl";
/** One award as the Awards table shows it: its label, the team that holds it, and the basis note. */
export interface AwardRow { key: AwardKey; label: string; name: string; franchiseId: string | null; note: string; place?: number }

/** The award rows in order, named awards only. While the season runs ("in_progress") the top two are the standings
 *  leaders, not the champion and runner-up. Placement games from third place on (#2232). */
export function awardRows(a: Record<string, any> | null | undefined, state: AwardsState | string | null | undefined): AwardRow[] {
  const w = a ?? {};
  const running = state === "in_progress";
  const decided = w.podiumDecision ? "Commissioner decision" : null;
  const rows: AwardRow[] = [
    running ? { key: "champion", label: "Leader", name: w.championName, franchiseId: w.champion ?? null, note: "First place so far" } : { key: "champion", label: "Champion", name: w.championName, franchiseId: w.champion ?? null, note: decided ?? (w.playoffChampion ? "Playoffs" : "First place") },
    running ? { key: "runnerUp", label: "Second Place", name: w.runnerUpName, franchiseId: w.runnerUp ?? null, note: "Second so far" } : { key: "runnerUp", label: "Runner-Up", name: w.runnerUpName, franchiseId: w.runnerUp ?? null, note: decided ?? "" },
    { key: "bestRecord", label: "Best Record", name: w.bestRecordName, franchiseId: w.bestRecord ?? null, note: "" },
    { key: "mostPoints", label: "Most Points", name: w.mostPointsName, franchiseId: w.mostPoints ?? null, note: "" },
    // #2232 side brackets: placement games past second, then the toilet bowl.
    ...(Array.isArray(w.places) ? w.places : []).filter((p) => Number(p.place) >= 3).map((p): AwardRow => ({ key: "place", label: placeTitle(Number(p.place)), name: p.name, franchiseId: p.franchiseId ?? null, note: p.decision ? "Commissioner decision" : "Placement games", place: Number(p.place) })),
    { key: "toiletBowl", label: "Toilet Bowl Loser", name: w.toiletBowlLoserName, franchiseId: w.toiletBowlLoser ?? null, note: "Toilet bowl" },
  ];
  return rows.filter((r) => r.name);
}

/** One scored week's Team of the Week (recap weeklyTops, the rule in recordBook weekLeader). `of` is null when `score`
 *  is points; otherwise `score` is the categories the team led the league in and `of` the categories scored. */
export interface TeamOfTheWeek { week: number; franchiseId: string; name: string; score: number; of: number | null }
/** GET /awards (seasonAwards in server/hosted/recap.ts): this season's awards, or one past season's (`?season=`, League
 *  History PR 7c). `awards` holds seasonAwardsFrom's fields, or an archived season's as stored. */
export interface SeasonAwardsResponse { season: number; state: AwardsState; awards: Record<string, unknown>; standings: { rank: number; franchiseId: string | null; name: string; line: string }[]; weekly: TeamOfTheWeek[]; /** What Most Points was won with ("239 category wins", "1,204.5 pts"); absent when the season holds no number. */ mostPointsText?: string }

/** Most Points' number, in the words of the league's scoring. */
export const mostPointsWords = (format: string | null | undefined, n: number | null | undefined): string | undefined =>
  n == null || !(n > 0) ? undefined : format === "h2h_categories" ? `${n.toLocaleString("en-US")} category win${n === 1 ? "" : "s"}` : `${n.toLocaleString("en-US", { maximumFractionDigits: 1 })} pts`;

/**
 * A past season's awards as its archive row holds them (League History PR 7c), with Best Record and Most Points read
 * again for an imported row (importedLeadersPatch, the backfill's rule, applied on read so a season the backfill has not
 * reached reads right). `standingsDetail` is the season's imported standings detail, or null when the season read built
 * its standings from the archive. No archive row (an import still reading the season): nothing is an award yet.
 */
export function archivedSeasonAwards(archive: { standings: unknown; awards: Record<string, unknown> | null } | null, standingsDetail: { rows?: DetailStandingRow[] | null } | null): { state: AwardsState; awards: Record<string, unknown> } {
  if (!archive) return { state: "unplayed", awards: {} };
  return { state: "final", awards: { ...(archive.awards ?? {}), ...(importedLeadersPatch(archive, standingsDetail) ?? {}) } };
}

/** A Team of the Week's score as the Awards table prints it: "5 of 10" categories led, or the points. */
export function teamOfWeekScore(w: Pick<TeamOfTheWeek, "score" | "of">): string {
  return w.of != null ? `${w.score} of ${w.of}` : String(w.score);
}

/** The Team of the Week column head: "Categories Led" when any week counts categories, else "Score". */
export function teamOfWeekHeading(weekly: readonly Pick<TeamOfTheWeek, "of">[]): string {
  return weekly.some((w) => w.of != null) ? "Categories Led" : "Score";
}

type TrophyLine = { label: string; season: number };
/** A team's trophy case as rows: its titles, each honor with every season it was won (latest first), and this season's
 *  Team of the Week (or weekly high score) count. Labels as they come; the caller prints them in Title Case. */
export function trophyRows(c: { titles: number; season: number; current: readonly TrophyLine[]; past: readonly TrophyLine[]; weekly: readonly { label: string }[] }): { label: string; value: string }[] {
  const years = new Map<string, number[]>();
  for (const t of [...c.current, ...c.past]) years.set(t.label, [...(years.get(t.label) ?? []), t.season]);
  const n = c.weekly.length;
  return [
    { label: "Titles", value: String(c.titles) },
    ...[...years.entries()].map(([label, list]) => ({ label, value: [...list].sort((a, b) => b - a).join(", ") })),
    ...(n ? [{ label: `${c.weekly.some((w) => /Team of the Week/.test(w.label)) ? "Team of the Week" : "Weekly High Score"}, ${c.season}`, value: `${n} time${n === 1 ? "" : "s"}` }] : []),
  ];
}
