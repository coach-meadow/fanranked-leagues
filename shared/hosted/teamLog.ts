/**
 * The Team Log: who each
 * team actually started, day by day, rebuilt from the league's own lineups.
 *
 * An imported Yahoo season is read one date at a time from Yahoo's league-wide
 * roster for that date (every team, every player's slot). That is turned into
 * compact derived stints: a player, the team that held him, a run of days and
 * the slot class (active, bench, injured list, minors). Nothing Yahoo sent is
 * kept as sent (the Yahoo API Agreement): only these stints, and the stat lines
 * we add up from MLB's game logs over the days a player was active.
 *
 * A season played here is built the same way from hosted_lineups. Stored per
 * season in hosted_season_history as kind "trade_teamlog"; the league's
 * progress lives on the same kind at season 0. Pure: the server brings the
 * rosters, the game logs and Yahoo's weekly totals.
 */

export const TEAM_LOG_KIND = "trade_teamlog";
export const TEAM_LOG_VERSION = 1;
/**
 * The rule a row's holds were added up under (`linesV`). 2: only the league's own scoring days
 * (`scored`), each hold carrying the games he played each day. 3: each hold also carries his line on its scoring days out of the active slots, and every player held
 * has his game log read, not only the ones who started. A complete row under an older rule has its lines added up
 * again from the game logs (no Yahoo calls).
 */
export const TEAM_LOG_LINES = 3;
/** The first rules whose holds carry the games he played each day, and his line out of the active slots. */
const LINES_GAMES = 2, LINES_BENCH = 3;
/** The league-level progress row sits on season 0 (not a real season). */
export const TEAM_LOG_STATE_SEASON = 0;

/** a = active (the day counts), b = bench, i = injured list, m = minors (NA). */
export type SlotClass = "a" | "b" | "i" | "m";

/** Yahoo's and FanRanked's slot names to a class: bench, injured and minors spots never count. */
export function slotClass(slot: string | null | undefined): SlotClass {
  const s = String(slot ?? "").trim().toUpperCase();
  if (!s || s === "BN" || s === "BENCH") return "b";
  if (/^(IL|DL|IR)/.test(s)) return "i";
  if (s === "NA" || s === "MILB" || s === "MINORS" || s === "TAXI") return "m";
  return "a";
}

export type Side = "H" | "P";
export interface LogPlayer { ref: string; name: string; side: Side; mlbam: number | null }
/** [player index, owner index, first day, last day, class]. Days are offsets from the window's start, both ends inclusive. */
export type LogSeg = [number, number, number, number, SlotClass];
/** A game-log line in the game log's keys (pitchers carry outs, not innings); zeros left out. */
export type StatLine = Record<string, number>;
/**
 * One hold: a player's unbroken run of days on one team. [player, owner, first day, last day, active days, the
 * line he put up on his active days, his games, the line he put up on his other days]. Active days and both lines are
 * the league's scoring days only. Games (TEAM_LOG_LINES 2): one digit per day from the first day on, the games he
 * played that day, trailing zeros left off. The other days' line (TEAM_LOG_LINES 3): his days on the team's bench,
 * injured list or minors.
 */
export type LogHold = [number, number, number, number, number, StatLine, string?, StatLine?];

export interface TeamWeekCheck { teamKey: string; week: number; cats: number; matched: number; misses: string[] }
export interface Checksum { teamWeeks: number; matchedTeamWeeks: number; cats: number; matchedCats: number; samples: TeamWeekCheck[] }

export interface TeamLogSeason {
  v: number;
  season: number;
  source: "yahoo" | "native";
  leagueKey?: string | null;
  window: { start: string; end: string };
  /** The last date read (dates are read in order, so a restart continues after it). */
  cursor: string | null;
  /** Dates read with data. */
  days: number;
  /** Every date through the season's end is read and the lines are final: never read again. */
  complete: boolean;
  players: LogPlayer[];
  owners: string[];
  /** Owner index to the team key that season (Yahoo), for the weekly check. */
  teamKeys?: Record<number, string>;
  segs: LogSeg[];
  holds?: LogHold[];
  linesAt?: string | null;
  /** TEAM_LOG_LINES when the holds were last added up; absent is 1. */
  linesV?: number;
  /**
   * The league's own season inside the window: a head-to-head league's first matchup day to its last (its playoffs
   * included), when the season ends before MLB's (SCV's 2026 ended Sep 20, MLB's Sep 27). Absent: the window.
   */
  scored?: { start: string; end: string } | null;
  checksum?: Checksum | null;
  /** Native seasons: share of the season's days with a lineup set. */
  coverage?: number;
  calls: number;
  updatedAt: string;
}

const DAY = 86_400_000;
const ms = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
export const dayIndex = (start: string, date: string) => Math.round((ms(date) - ms(start)) / DAY);
export const dateAt = (start: string, i: number) => new Date(ms(start) + i * DAY).toISOString().slice(0, 10);
export const nextDate = (date: string) => dateAt(date, 1);

/** The row's scoring days as offsets from the window's start, both ends inclusive (`scored`, else the window). */
export function scoredSpan(row: Pick<TeamLogSeason, "window" | "scored">): [number, number] {
  const end = dayIndex(row.window.start, row.window.end);
  if (!row.scored) return [0, end];
  return [Math.max(0, dayIndex(row.window.start, row.scored.start)), Math.min(end, dayIndex(row.window.start, row.scored.end))];
}

export function emptySeason(season: number, source: "yahoo" | "native", window: { start: string; end: string }, leagueKey: string | null, nowIso: string): TeamLogSeason {
  return { v: TEAM_LOG_VERSION, season, source, leagueKey, window, cursor: null, days: 0, complete: false, players: [], owners: [], teamKeys: {}, segs: [], holds: [], linesAt: null, checksum: null, calls: 0, updatedAt: nowIso };
}

export interface DayRoster { owner: string; teamKey?: string | null; players: { ref: string; name: string; side: Side; slot: string | null; mlbam?: number | null }[] }

/** A season row with lookups for appending days (built once per load; the row stays plain JSON). */
export function logIndex(row: TeamLogSeason) {
  const player = new Map(row.players.map((p, i) => [p.ref, i]));
  const owner = new Map(row.owners.map((o, i) => [o, i]));
  const last = new Map<number, number>();
  row.segs.forEach((s, i) => { const j = last.get(s[0]); if (j == null || row.segs[j][3] <= s[3]) last.set(s[0], i); });
  return { player, owner, last };
}

/**
 * Add one date's rosters. Dates must come in order: a date on or before the cursor is ignored, so replaying a
 * date after a restart never counts it twice. A player on the same team in the same class as the day before
 * extends that stint.
 */
export function appendDay(row: TeamLogSeason, idx: ReturnType<typeof logIndex>, date: string, teams: DayRoster[]): boolean {
  if (row.cursor && date <= row.cursor) return false;
  const d = dayIndex(row.window.start, date);
  for (const t of teams) {
    let o = idx.owner.get(t.owner);
    if (o == null) { o = row.owners.length; row.owners.push(t.owner); idx.owner.set(t.owner, o); }
    if (t.teamKey) (row.teamKeys ??= {})[o] = t.teamKey;
    for (const p of t.players) {
      let pi = idx.player.get(p.ref);
      if (pi == null) { pi = row.players.length; row.players.push({ ref: p.ref, name: p.name, side: p.side, mlbam: p.mlbam ?? null }); idx.player.set(p.ref, pi); }
      else if (p.mlbam != null && row.players[pi].mlbam == null) row.players[pi].mlbam = p.mlbam;
      const cls = slotClass(p.slot);
      const j = idx.last.get(pi);
      const s = j != null ? row.segs[j] : null;
      if (s && s[1] === o && s[4] === cls && s[3] === d - 1) { s[3] = d; continue; }
      if (s && s[3] >= d) continue; // on two rosters the same day (a mid-day trade): the first one keeps the day
      row.segs.push([pi, o, d, d, cls]);
      idx.last.set(pi, row.segs.length - 1);
    }
  }
  row.cursor = date;
  if (teams.length) row.days += 1;
  return true;
}

/** Each player's holds: unbroken runs of days on one team, whatever the slot, with the active days inside. */
export function holdsOf(row: TeamLogSeason): { p: number; o: number; from: number; to: number; active: number[] }[] {
  const by = new Map<number, LogSeg[]>();
  for (const s of row.segs) (by.get(s[0]) ?? by.set(s[0], []).get(s[0])!).push(s);
  const out: { p: number; o: number; from: number; to: number; active: number[] }[] = [];
  for (const [p, list] of by) {
    list.sort((a, b) => a[2] - b[2]);
    let cur: { p: number; o: number; from: number; to: number; active: number[] } | null = null;
    for (const s of list) {
      if (!cur || cur.o !== s[1] || s[2] > cur.to + 1) { cur = { p, o: s[1], from: s[2], to: s[3], active: [] }; out.push(cur); }
      cur.to = Math.max(cur.to, s[3]);
      if (s[4] === "a") for (let d = s[2]; d <= s[3]; d++) cur.active.push(d);
    }
  }
  return out;
}

export interface GameRow { date: string; stats: Record<string, number> }

const HIT_KEYS = ["games", "pa", "ab", "hits", "doubles", "triples", "hr", "runs", "rbi", "sb", "cs", "bb", "so", "hbp", "sf", "tb"];
const PIT_KEYS = ["games", "gs", "outs", "er", "so", "bb", "h", "hr", "wins", "losses", "saves", "holds", "qs"];

/** A game-log row's stats in the stored keys: innings become outs, so lines add exactly. */
export function rowStats(side: Side, st: Record<string, number>): StatLine {
  const out: StatLine = {};
  if (side === "H") { for (const k of HIT_KEYS) if (st[k]) out[k] = st[k]; return out; }
  for (const k of PIT_KEYS) {
    const v = k === "outs" ? Math.round(Number(st.ip ?? 0) * 3) : st[k];
    if (v) out[k] = v;
  }
  return out;
}

export function addLine(a: StatLine, b: StatLine, k = 1): StatLine {
  for (const [key, v] of Object.entries(b)) { const x = (a[key] ?? 0) + v * k; if (x) a[key] = x; else delete a[key]; }
  return a;
}

/** The line a player put up on the given days (offsets from `start`): every game on those dates, doubleheaders included. */
export function lineOnDays(start: string, side: Side, games: GameRow[], days: Iterable<number>): StatLine {
  const set = new Set(Array.from(days, (d) => dateAt(start, d)));
  const out: StatLine = {};
  for (const g of games) if (set.has(g.date)) addLine(out, rowStats(side, g.stats));
  return out;
}

/**
 * The holds with their lines over the active days that are scoring days (scoredSpan), the games he played each day
 * of the hold, and his line over its other scoring days (out of the active slots), for storing. `logs` has each
 * player's game log (by player index).
 */
export function computeHolds(row: TeamLogSeason, logs: Map<number, GameRow[]>): LogHold[] {
  const [lo, hi] = scoredSpan(row);
  return holdsOf(row).map((h) => {
    const games = logs.get(h.p) ?? [];
    const side = row.players[h.p].side;
    const active = h.active.filter((d) => d >= lo && d <= hi);
    const isActive = new Set(active);
    const other: number[] = [];
    for (let d = Math.max(h.from, lo); d <= Math.min(h.to, hi); d++) if (!isActive.has(d)) other.push(d);
    const per = new Map<number, number>();
    for (const g of games) { const d = dayIndex(row.window.start, g.date); if (d >= h.from && d <= h.to) per.set(d, (per.get(d) ?? 0) + 1); }
    let digits = "";
    for (let d = h.from; d <= h.to; d++) digits += String(Math.min(9, per.get(d) ?? 0));
    return [h.p, h.o, h.from, h.to, active.length, lineOnDays(row.window.start, side, games, active), digits.replace(/0+$/, ""), lineOnDays(row.window.start, side, games, other)];
  });
}

// ── One team's season, for the team page's Team Log ──────

/** The league stat ledger's keys for a log line's (boxscoreToEvents in server/hosted/scoring/ingest.ts), so the team
 *  page reads an imported season's cells, totals and points the way it reads a season played here. */
const LEDGER_KEYS: Record<Side, Record<string, string>> = {
  H: { pa: "PA", ab: "AB", hits: "H", doubles: "2B", triples: "3B", hr: "HR", runs: "R", rbi: "RBI", sb: "SB", cs: "CS_B", bb: "BB", so: "K_B", hbp: "HBP", sf: "SF" },
  P: { games: "G_P", gs: "GS", outs: "OUTS", er: "ER", so: "K_P", bb: "BB_P", h: "H_P", hr: "HR_P", wins: "W", losses: "L", saves: "SV", holds: "HLD", qs: "QS" },
};

/** A log line in the ledger's keys; a key the ledger has no name for is left out. */
export function ledgerLine(side: Side, l: StatLine): StatLine {
  const out: StatLine = {};
  for (const [k, v] of Object.entries(l)) { const key = LEDGER_KEYS[side][k]; if (key && v) out[key] = (out[key] ?? 0) + v; }
  return out;
}

export interface TeamSeason {
  /** Every scoring day read, in order: the league's first scoring day through its last, or the last day read. */
  days: string[];
  /** Each date, the players (by index) in the team's active slots. */
  activeByDay: Map<string, number[]>;
  /** Each player the team held, the dates it held him (any slot). */
  heldDays: Map<number, Set<string>>;
  /** Each player's line on his active days with the team, summed over his holds (game-log keys). */
  lines: Map<number, StatLine>;
  /** The games each player played on a date he was held (logDays); null for a row added up before TEAM_LOG_LINES 2. */
  games: ((p: number, date: string) => number) | null;
  /** Each player's line on his days with the team out of its active slots (game-log keys); null for a row added up before TEAM_LOG_LINES 3. */
  bench: Map<number, StatLine> | null;
}

/** One team's season from the log. `owners` are the owner indices that are this team (one per team key it ran). */
export function teamSeason(row: TeamLogSeason, owners: ReadonlySet<number>): TeamSeason {
  const [first, end] = scoredSpan(row);
  const last = row.cursor ? Math.min(dayIndex(row.window.start, row.cursor), end) : -1;
  const at = (d: number) => dateAt(row.window.start, d);
  const days: string[] = [];
  for (let d = first; d <= last; d++) days.push(at(d));
  const activeByDay = new Map<string, number[]>(), heldDays = new Map<number, Set<string>>();
  for (const [p, o, from, to, cls] of row.segs) {
    if (!owners.has(o) || from > last || to < first) continue;
    const held = heldDays.get(p) ?? heldDays.set(p, new Set()).get(p)!;
    for (let d = Math.max(from, first); d <= Math.min(to, last); d++) {
      held.add(at(d));
      if (cls === "a") (activeByDay.get(at(d)) ?? activeByDay.set(at(d), []).get(at(d))!).push(p);
    }
  }
  const lines = new Map<number, StatLine>(), bench = new Map<number, StatLine>();
  const played = new Map<string, number>();
  for (const [p, o, from, , , line, games = "", other] of row.holds ?? []) {
    if (!owners.has(o) || !heldDays.has(p)) continue;
    addLine(lines.get(p) ?? lines.set(p, {}).get(p)!, line);
    if (other) addLine(bench.get(p) ?? bench.set(p, {}).get(p)!, other);
    for (let i = 0; i < games.length; i++) if (games[i] !== "0") played.set(`${p}|${at(from + i)}`, Number(games[i]));
  }
  const v = row.linesV ?? 1;
  const games = v >= LINES_GAMES ? (p: number, date: string) => played.get(`${p}|${date}`) ?? 0 : null;
  return { days, activeByDay, heldDays, lines, games, bench: v >= LINES_BENCH ? bench : null };
}

// ── Checking a team-week against Yahoo's own total ─────────────────────────

/** Yahoo's stat ids for the categories the league settings name (the same across every Yahoo baseball game). */
export const YAHOO_STAT_ID: Record<string, string> = {
  R: "7", H: "8", "2B": "10", "3B": "11", HR: "12", RBI: "13", SB: "16", BB: "18", AVG: "3", OBP: "4", SLG: "5", OPS: "55", TB: "23",
  W: "28", L: "29", SV: "32", K_P: "42", HLD: "48", ERA: "26", WHIP: "27", K9: "57", QS: "83", IP: "50",
};

/** A team's hitting and pitching lines over [from, to] (dates), from its active days. */
export function teamLine(row: TeamLogSeason, owner: number, from: string, to: string, logs: Map<number, GameRow[]>): { H: StatLine; P: StatLine } {
  const a = dayIndex(row.window.start, from), b = dayIndex(row.window.start, to);
  const out = { H: {} as StatLine, P: {} as StatLine };
  for (const s of row.segs) {
    if (s[1] !== owner || s[4] !== "a" || s[3] < a || s[2] > b) continue;
    const days: number[] = [];
    for (let d = Math.max(a, s[2]); d <= Math.min(b, s[3]); d++) days.push(d);
    const side = row.players[s[0]].side;
    addLine(out[side], lineOnDays(row.window.start, side, logs.get(s[0]) ?? [], days));
  }
  return out;
}

/** A category's value from the lines, in Yahoo's display precision's terms; null when it has no value (no AB, no IP). */
export function categoryValue(cat: string, l: { H: StatLine; P: StatLine }): number | null {
  const h = (k: string) => l.H[k] ?? 0, p = (k: string) => l.P[k] ?? 0;
  const ip = p("outs") / 3;
  switch (cat) {
    case "R": return h("runs"); case "H": return h("hits"); case "2B": return h("doubles"); case "3B": return h("triples"); case "HR": return h("hr");
    case "RBI": return h("rbi"); case "SB": return h("sb"); case "BB": return h("bb"); case "TB": return h("tb");
    case "AVG": return h("ab") ? h("hits") / h("ab") : null;
    case "OBP": { const d = h("ab") + h("bb") + h("hbp") + h("sf"); return d ? (h("hits") + h("bb") + h("hbp")) / d : null; }
    case "SLG": return h("ab") ? h("tb") / h("ab") : null;
    case "OPS": { const d = h("ab") + h("bb") + h("hbp") + h("sf"); return h("ab") && d ? (h("hits") + h("bb") + h("hbp")) / d + h("tb") / h("ab") : null; }
    case "W": return p("wins"); case "L": return p("losses"); case "SV": return p("saves"); case "K_P": return p("so"); case "HLD": return p("holds"); case "QS": return p("qs");
    case "ERA": return ip ? (9 * p("er")) / ip : null;
    case "WHIP": return ip ? (p("bb") + p("h")) / ip : null;
    case "K9": return ip ? (9 * p("so")) / ip : null;
    case "IP": return ip;
    default: return null;
  }
}

/** Does our value round to what Yahoo shows? Counting stats exactly; rates to the shown decimals; IP as "59.2". */
export function sameAsYahoo(cat: string, ours: number | null, shown: string | null | undefined): boolean {
  const s = String(shown ?? "").trim();
  if (ours == null) return s === "" || s === "-" || s === "-/-" || Number(s) === 0 || !Number.isFinite(Number(s));
  if (cat === "IP") { const [w, f] = s.split("."); return Math.round(ours * 3) === Number(w) * 3 + Number(f || 0); }
  const y = Number(s);
  if (!Number.isFinite(y)) return false;
  const dec = s.includes(".") ? s.split(".")[1].length : 0;
  return Math.abs(ours - y) <= 0.5 * 10 ** -dec + 1e-9;
}

/** One team-week against Yahoo's weekly stats (stat id to shown value), over the season's categories. */
export function checkTeamWeek(teamKey: string, week: number, cats: string[], ours: { H: StatLine; P: StatLine }, yahoo: Record<string, string>): TeamWeekCheck {
  const misses: string[] = [];
  let n = 0, ok = 0;
  for (const c of cats) {
    const id = YAHOO_STAT_ID[c];
    if (!id || !(id in yahoo)) continue;
    n++;
    const v = categoryValue(c, ours);
    if (sameAsYahoo(c, v, yahoo[id])) ok++;
    else misses.push(`${c}: ours ${v == null ? "none" : Math.round(v * 1000) / 1000}, Yahoo ${yahoo[id]}`);
  }
  return { teamKey, week, cats: n, matched: ok, misses };
}

export function summarize(samples: TeamWeekCheck[]): Checksum {
  return {
    teamWeeks: samples.length, matchedTeamWeeks: samples.filter((s) => s.cats > 0 && s.matched === s.cats).length,
    cats: samples.reduce((n, s) => n + s.cats, 0), matchedCats: samples.reduce((n, s) => n + s.matched, 0), samples,
  };
}

/** A season counts as verified when every sampled team-week matched Yahoo in every category. */
export const verified = (c: Checksum | null | undefined) => !!c && c.teamWeeks > 0 && c.matchedTeamWeeks === c.teamWeeks;

// ── The league's progress (season 0) ────────────────────────────────────────

export type TeamLogStatus = "queued" | "running" | "paused" | "done" | "failed";
export interface TeamLogState {
  v: number;
  status: TeamLogStatus;
  /** Whose Yahoo connection reads the league (the importing commissioner's). */
  userId: string | null;
  requestedBy?: string | null;
  requestedAt?: string | null;
  startedAt?: string | null;
  updatedAt: string;
  pausedUntil?: string | null;
  error?: string | null;
  calls: number;
  /**
   * Per season: dates read of the dates due, and whether it is finished and checked. `builtOn` is the UTC day a
   * season played here (built from the league's own lineups) was last built. `lines`: the row's linesV (absent is 1).
   */
  seasons: Record<string, { due: number; read: number; complete: boolean; source: "yahoo" | "native"; verified?: boolean | null; matched?: string | null; builtOn?: string; lines?: number }>;
  /** When the Yahoo import this was queued from finished (a later import queues it again). */
  importFinishedAt?: string | null;
  /** The league's own (non-Yahoo) season was built, or found to have nothing to build, on this UTC day. */
  ownCheckedOn?: { season: number; on: string } | null;
}

/** The league's own season was built, or checked and found to have nothing to build, on `today` (a UTC day). */
export function ownSeasonCheckedToday(state: TeamLogState, season: number, today: string): boolean {
  return state.seasons[String(season)]?.builtOn === today || (state.ownCheckedOn?.season === season && state.ownCheckedOn.on === today);
}

/**
 * Nothing for the Team Log to do today: every imported Yahoo season is complete (complete === true; status "done"
 * and read >= due are not enough) with its lines added up under TEAM_LOG_LINES, and the league's own season, when it
 * is not a Yahoo season, was checked today. `lines` false: lines added up under an older rule don't count against it
 * (the tick's share of seasons to add up again is spent).
 */
export function teamLogSettled(state: TeamLogState | null, yahooSeasons: readonly number[], ownSeason: number | null, today: string, lines = true): boolean {
  if (!state) return false;
  if (yahooSeasons.some((y) => { const s = state.seasons[String(y)]; return s?.complete !== true || (lines && (s.lines ?? 1) < TEAM_LOG_LINES); })) return false;
  if (ownSeason && !yahooSeasons.includes(ownSeason)) return ownSeasonCheckedToday(state, ownSeason, today);
  return true;
}

export function progressOf(s: TeamLogState | null): { due: number; read: number; pct: number } {
  const list = Object.values(s?.seasons ?? {});
  const due = list.reduce((n, x) => n + x.due, 0), read = list.reduce((n, x) => n + Math.min(x.read, x.due), 0);
  return { due, read, pct: due ? Math.floor((100 * read) / due) : 0 };
}

/** The league has a finished Yahoo import and the connection it came through, so the Team Log can read its lineups
 *. The tick picks its leagues by the same rule in SQL (server/hosted/teamLog.ts runTeamLogTick).
 */
export function teamLogAvailable(settings: unknown): boolean {
  const y = (settings as { yahooImport?: { status?: unknown; userId?: unknown } } | null | undefined)?.yahooImport;
  return !!(y?.status === "done" && y?.userId);
}

/** Reading right now (queued or running): the Team Log panel polls while it is. */
export function teamLogBusy(status: TeamLogStatus | null | undefined): boolean {
  return status === "queued" || status === "running";
}

/** GET /trade-history/team-log. Who may see what is decided here, on the server (History Tools, Oct 14 2026). */
export interface TeamLogAnswer {
  /** The full state, the commissioner's only: it carries the error text and the importing commissioner's user id. */
  state: TeamLogState | null;
  /** Where it stands, for every reader; null before it was ever queued. */
  status: TeamLogStatus | null;
  progress: { due: number; read: number; pct: number };
  available: boolean;
  /** The commissioner of a real (not sample) league: may start it, and reads the full state. */
  canStart: boolean;
}

/** The Team Log as one reader may see it: the commissioner of a real (not sample) league gets the state; everyone
 *  else where it stands and how far it got. */
export function teamLogAnswer(state: TeamLogState | null, o: { available: boolean; commissioner: boolean }): TeamLogAnswer {
  return { state: o.commissioner ? state : null, status: state?.status ?? null, progress: progressOf(state), available: o.available, canStart: o.commissioner };
}

/**
 * The commissioner may press Start (or Start again) in Settings, History Tools: the log never started, stopped, or is
 * paused for Yahoo's limits, on a league whose Yahoo import is done (`available`). The POST keeps its own looser check
 * (only the import's userId); tightening it would change who can queue during a running import, its own change.
 */
export function teamLogStartable(a: Pick<TeamLogAnswer, "state" | "available" | "canStart">): boolean {
  const status = a.state?.status;
  return a.canStart && a.available && (!a.state || status === "failed" || status === "paused");
}

/**
 * The one line League History's Trades view shows about the Team Log, or null for none (History Tools, Oct 14 2026).
 * Everyone reads how far it got while it reads; the commissioner (canStart) also hears when it stopped or never
 * started, with `link` to the Team Log in Settings. Never the error text: only the commissioner reads that, there.
 */
export function teamLogStatusLine(a: Pick<TeamLogAnswer, "status" | "progress" | "available" | "canStart">): { text: string; link: boolean } | null {
  if (!a.available || a.status === "done") return null;
  const pct = a.progress.pct;
  if (teamLogBusy(a.status) || a.status === "paused") {
    if (pct >= 100) return null;
    return a.status === "paused"
      ? { text: `Reading every day's Yahoo lineups: ${pct}% done, paused for now. It picks up again by itself.`, link: a.canStart }
      : { text: `Reading every day's Yahoo lineups: ${pct}% done. Trade values firm up as the rest fills in.`, link: a.canStart };
  }
  if (!a.canStart) return null;
  if (a.status === "failed") return { text: "The Team Log stopped before it finished.", link: true };
  return { text: "The Team Log has not started. It counts a traded player only on the days his team started him.", link: true };
}
