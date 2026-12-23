/**
 * When is a season over? One pure rule for every fun format and, in season mode, for roto and points dynasty
 * leagues. The I/O wrapper
 * in server/hosted/fun/seasonClose.ts gathers the facts and the fun worker
 * closes the league when this says so; the commissioner's Close the Season
 * button asks the same question before it freezes the standings; the nightly
 * week finalization (server/hosted/weekFinalize.ts) asks it for roto and
 * points dynasty leagues.
 *
 * Postseason mode (Playoff Draft, One and Done, Box Pool, October Long Ball):
 * the World Series is over once it has at least four final games, nothing
 * left to play, and a full ET day has passed since the last of them, so the
 * overnight score sync has settled. Season mode (Long Ball, a season One and
 * Done): the calendar's last scored day has passed. Either way a pick still
 * waiting to score holds the close.
 */
import { closedSeasons } from "./seasonHistory";
export interface SeasonOverFacts {
  /** Today's ET date, YYYY-MM-DD. */
  today: string;
  mode: "season" | "postseason";
  /** Season mode: the calendar's last scored day (resolveCalendar(...).seasonEnd). */
  seasonEnd?: string | null;
  /** Postseason mode: every postseason game this season, classified by the schedule's status. */
  postseason?: { round: string; date: string; state: "final" | "void" | "pending" }[];
  /** Locked picks still waiting for a box score. */
  pendingPicks: number;
}

export interface SeasonOverResult {
  over: boolean;
  reason: string;
}

const MIN_WS_FINALS = 4;

export function seasonOver(f: SeasonOverFacts): SeasonOverResult {
  const picks = (over: SeasonOverResult): SeasonOverResult => {
    if (!over.over) return over;
    if (f.pendingPicks > 0) return { over: false, reason: `${f.pendingPicks} pick${f.pendingPicks === 1 ? " is" : "s are"} still waiting to score.` };
    return over;
  };
  if (f.mode === "postseason") {
    const ws = (f.postseason ?? []).filter((g) => g.round === "WS");
    if (ws.length === 0) return { over: false, reason: "The World Series has not been scheduled yet." };
    const pending = ws.filter((g) => g.state === "pending").length;
    if (pending > 0) return { over: false, reason: `${pending} World Series game${pending === 1 ? " is" : "s are"} still to be played.` };
    const finals = ws.filter((g) => g.state === "final");
    if (finals.length < MIN_WS_FINALS) return { over: false, reason: "The World Series is not decided yet." };
    const last = finals.map((g) => g.date).sort().at(-1)!;
    if (f.today <= last) return { over: false, reason: "The last World Series game was today. Scores settle overnight." };
    return picks({ over: true, reason: `The World Series ended on ${last}.` });
  }
  if (!f.seasonEnd) return { over: false, reason: "The league has no season end date." };
  if (f.today <= f.seasonEnd) return { over: false, reason: `The season runs through ${f.seasonEnd}.` };
  return picks({ over: true, reason: `The season ended on ${f.seasonEnd}.` });
}

const CLOSED_STATES: ReadonlySet<string> = new Set(["offseason", "complete"]);

/**
 * When the league's current season closed, or null while it is open: the closedAt of the settings.history entry closeSeason wrote for this season year, once the
 * league has left the season (offseason or complete). After a rollover the season year moves on and nothing is closed.
 * The season standings read the ledger as it stood at this instant.
 */
export function seasonClosedAt(league: { state?: string | null; seasonYear?: number | null; settings?: any }): string | null {
  if (!CLOSED_STATES.has(String(league.state ?? ""))) return null;
  const history = closedSeasons(league.settings?.history);
  const entry = history.filter((h) => h && Number(h.seasonYear) === Number(league.seasonYear) && typeof h.closedAt === "string" && !Number.isNaN(Date.parse(h.closedAt))).at(-1);
  return entry ? entry.closedAt : null;
}

/**
 * Whether a season standings read is the final standings, the only place roto's season-long
 * minimums (Innings, Starts and Games Minimum) count: mid-season every team's rate categories rank as they stand. The
 * read must cover a whole scored season, from its first scored day to its last (the latest of `windows` the range
 * reaches, as clampToWindows picks it; a week's or a month's read never qualifies), and that season must be over: its
 * last scored day has passed (seasonOver's season rule, the one the nightly close runs on), the league has closed it
 * (`closed`: seasonClosedAt), or it is a past season the league has rolled over from. Pure.
 */
export function finalSeasonRead(f: { from: string; to: string; windows: readonly { from: string; to: string }[]; today: string; closed: boolean }): boolean {
  const reached = f.windows.filter((w) => f.from <= w.to && f.to >= w.from);
  const w = reached[reached.length - 1];
  if (!w || f.from > w.from || f.to < w.to) return false;
  const current = w === f.windows[f.windows.length - 1];
  return !current || f.closed || f.today > w.to;
}

/**
 * The rollover's season-over check (COMM-5): an in-season league whose calendar's last scored day has not passed is
 * still playing, so rolling it over ends the season early. Null when the season is over (an offseason league, or the
 * last scored day is behind it); otherwise the sentence the commissioner reads before confirming anyway. Pure.
 */
export function rolloverEarlyReason(f: { state: string | null | undefined; today: string; seasonEnd: string | null | undefined }): string | null {
  if (f.state !== "in_season") return null;
  const r = seasonOver({ today: f.today, mode: "season", seasonEnd: f.seasonEnd ?? null, pendingPicks: 0 });
  return r.over ? null : `The season is not over yet. ${r.reason} Rolling over now ends it early.`;
}
