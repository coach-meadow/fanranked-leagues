/**
 * A past season read back from the league's own records. Seasons played on FanRanked, and seasons a
 * commissioner pasted from a CSV or pulled as standings only, keep a season archive row (hosted_season_archive:
 * standings lines and awards) and, for a season played here, its final hosted_matchups rows. League History's
 * Season Viewer renders the imported shapes (HistoryStandings, HistoryMatchups in ./yahooImport), so this module
 * builds those shapes from the archive and the matchups wherever an import left none. Pure; the reads live in
 * server/hosted/rollover.ts.
 */
import { aliasKey, type HistoryAliases } from "./historyEdits";
import { parsePointsLine, parseRecordLine, recordLine } from "./pastStandings";
import { awardHolder } from "./seasonAwards";
import type { HistoryCategoryLine, HistoryGame, HistoryKind, HistoryMatchups, HistoryStandingRow, HistoryStandings, HistoryWeek } from "./historyShapes";
import type { HostedFormat } from "./scoringFormats";
import { numOrNull } from "./jsonRead";

/** One standings line as the archive keeps it (rollover, CSV and ESPN imports, the Yahoo and Fantrax archive rows). */
export interface ArchiveLine { rank: number; name: string; line?: string | null; franchiseId?: string | null; manager?: string | null; managerId?: string | null; division?: string | null }

/** The archive's awards fields this module reads. */
export interface ArchiveAwards { championName?: string | null; runnerUpName?: string | null }

/** hosted_matchups.result as scoreWeek stores it (shared/hosted/scoringFormats h2hCategories, h2hPoints, or a bye). */
export interface StoredResult { kind?: string; notCounted?: unknown; tiebreak?: unknown; a?: unknown; b?: unknown; winner?: unknown; wins?: unknown; losses?: unknown; ties?: unknown; perCategory?: unknown; [extra: string]: unknown }
interface StoredCategoryLine { cat?: unknown; a?: unknown; b?: unknown; winner?: unknown }

/** A final hosted_matchups row of the season (playoff_round and bracket are absent before migrations 0037 and 0039). */
export interface SeasonFinal { week: number; franchiseA: string; franchiseB: string | null; startsOn?: string | null; endsOn?: string | null; result: StoredResult | null; playoffRound?: number | null; bracket?: string | null }

/** A team's name and manager that season. */
export interface SeasonTeam { name: string; manager: string | null }

export type ArchiveRecord = { kind: "record"; wins: number; losses: number; ties: number } | { kind: "points"; points: number };

/** An archive line: "10-12" and "10-12-1" are a record, "812 pts" and "1,204.5 pts" are points; anything else is null.
 *  The line parsers are historyImport's, the one reader every archive line goes through. */
export function parseArchiveLine(line: unknown): ArchiveRecord | null {
  const rec = parseRecordLine(line);
  if (rec) return { kind: "record", ...rec };
  const points = parsePointsLine(line);
  return points != null ? { kind: "points", points } : null;
}

/** The team key a season's standings row and its games share: the franchise id, else the archive's rank. */
export const archiveTeamKey = (franchiseId: string | null | undefined, rank: number): string => franchiseId || `rank:${rank}`;

const sideOf = (v: unknown): "a" | "b" | "tie" | null => (v === "a" || v === "b" || v === "tie" ? v : null);

/** Side brackets that play for no place (server/hosted/playoffEngine): the consolation bracket and the toilet bowl. Their
 *  games carry the import's consolation flag; placement games ("place3", ...) do not, so the bracket reads them as
 *  placement games. */
const CONSOLATION_BRACKETS = new Set(["consolation", "toilet"]);

/** A final's playoff flags, as the imported game shape carries them: a playoff game has a round; a consolation game
 *  plays in a side bracket for no place (CONSOLATION_BRACKETS). A placement game ("place3") is a playoff game, not
 *  consolation. Moved from gameOf, which calls it. */
export function finalFlags(r: { playoffRound?: number | null; bracket?: string | null }): { playoff: boolean; consolation: boolean } {
  return { playoff: r.playoffRound != null, consolation: !!r.bracket && CONSOLATION_BRACKETS.has(String(r.bracket)) };
}

/** A playoff game that is not consolation: the title bracket or a placement game. Head to head counts it as a playoff
 *  meeting. */
export const titleBracketGame = (r: { playoffRound?: number | null; bracket?: string | null }): boolean => { const f = finalFlags(r); return f.playoff && !f.consolation; };

/** One final row as the imported game shape: the bracket flags ride on the game, as newer imports carry them. */
function gameOf(r: SeasonFinal, teamOf: (franchiseId: string) => SeasonTeam): HistoryGame | null {
  const res: StoredResult = r.result ?? {};
  const side = (fid: string, points: number | null, stats: Record<string, number>) => {
    const t = teamOf(fid);
    return { teamKey: fid, name: t.name, franchiseId: fid, manager: t.manager, points, stats };
  };
  const flags = finalFlags(r);
  if (!r.franchiseB || res.kind === "bye") return { a: side(r.franchiseA, null, {}), b: null, ...flags, result: { kind: "bye" } };
  if (res.kind === "h2h_points") {
    const a = Number(res.a ?? 0), b = Number(res.b ?? 0);
    const winner: "a" | "b" | "tie" = sideOf(res.winner) ?? (Math.abs(a - b) < 1e-9 ? "tie" : a > b ? "a" : "b");
    return { a: side(r.franchiseA, a, {}), b: side(r.franchiseB, b, {}), ...flags, result: { kind: "h2h_points", a, b, winner, ...(res.notCounted ? { notCounted: true } : {}), ...(res.tiebreak ? { tiebreak: String(res.tiebreak) } : {}) } };
  }
  if (res.kind === "h2h_categories") {
    const perCategory: HistoryCategoryLine[] = (Array.isArray(res.perCategory) ? res.perCategory as StoredCategoryLine[] : []).map((p) => ({
      cat: String(p?.cat ?? ""), a: numOrNull(p?.a), b: numOrNull(p?.b), winner: sideOf(p?.winner),
    })).filter((p) => p.cat);
    // The week's category totals each side carried, the imported game's stats block.
    const stats = (s: "a" | "b") => Object.fromEntries(perCategory.filter((p) => p[s] != null).map((p) => [p.cat, p[s] as number]));
    const wins = Number(res.wins ?? 0), losses = Number(res.losses ?? 0), ties = Number(res.ties ?? 0);
    return { a: side(r.franchiseA, wins, stats("a")), b: side(r.franchiseB, losses, stats("b")), ...flags, result: { kind: "h2h_categories", wins, losses, ties, perCategory, ...(res.notCounted ? { notCounted: true } : {}), ...(res.tiebreak ? { tiebreak: String(res.tiebreak), winner: sideOf(res.winner) ?? undefined } : {}) } };
  }
  return null;
}

/** The season's weeks of final matchups as the imported shape; null when there are none. */
export function matchupsFromFinals(rows: readonly SeasonFinal[], teamOf: (franchiseId: string) => SeasonTeam): HistoryMatchups | null {
  const byWeek = new Map<number, SeasonFinal[]>();
  for (const r of rows) { const w = Number(r.week); if (!Number.isFinite(w)) continue; byWeek.set(w, [...(byWeek.get(w) ?? []), r]); }
  const weeks: HistoryWeek[] = [];
  const categories: string[] = [];
  let points = false;
  for (const w of Array.from(byWeek.keys()).sort((a, b) => a - b)) {
    const list = byWeek.get(w)!;
    const games = list.map((r) => gameOf(r, teamOf)).filter((g): g is HistoryGame => !!g);
    if (!games.length) continue;
    for (const g of games) {
      if (g.result.kind === "h2h_points") points = true;
      if (g.result.kind === "h2h_categories") for (const p of g.result.perCategory) if (!categories.includes(p.cat)) categories.push(p.cat);
    }
    const days = (k: "startsOn" | "endsOn") => list.map((r) => (r[k] ? String(r[k]).slice(0, 10) : "")).filter(Boolean).sort();
    const round = list.find((r) => r.playoffRound != null)?.playoffRound ?? null;
    weeks.push({ week: w, start: days("startsOn")[0] ?? null, end: days("endsOn").slice(-1)[0] ?? null, playoff: round != null, consolation: games.every((g) => g.consolation), round, games });
  }
  if (!weeks.length) return null;
  const format: HostedFormat = points ? "h2h_points" : "h2h_categories";
  return { format, categories: points ? [] : categories, weeks, startWeek: weeks[0].week, endWeek: weeks[weeks.length - 1].week, playoffStartWeek: weeks.find((w) => w.playoff)?.week ?? null };
}

/** The teams in the season's championship bracket (playoff rows with no side bracket), for their playoff seeds. */
export function playoffFieldOf(rows: readonly SeasonFinal[]): string[] {
  const out: string[] = [];
  for (const r of rows) {
    if (r.playoffRound == null || r.bracket) continue;
    for (const fid of [r.franchiseA, r.franchiseB]) if (fid && !out.includes(fid)) out.push(fid);
  }
  return out;
}

/** The id an imported game gives a team no franchise was linked to ("yh:<team key>"), and back: the provider's team key,
 *  or null for any other id. */
export const importedTeamId = (teamKey: string): string => `yh:${teamKey}`;
export const importedTeamKeyOf = (id: string): string | null => (id.startsWith("yh:") ? id.slice(3) : null);

/** One stored final as the record book reads it: franchise ids where a team linked, "yh:<team key>" otherwise. Rows
 *  carry `seasonYear`, not `season`. `playoffRound` is the week's round, 0 for a playoff game in a week whose round the
 *  import did not name; `bracket` is "consolation" for a game in a side bracket, by the game's own flag when it carries
 *  one; `gameFlag` says it did (imports since Sep 23 2026), so its bracket is exact even in a mixed playoff week. */
export interface HistoryFinal { franchiseA: string; franchiseB: string; week: number; seasonYear: number; status: "final"; result: HistoryGame["result"]; playoffRound: number | null; bracket: "consolation" | null; gameFlag: boolean; statsA: Record<string, number>; statsB: Record<string, number> }
/** A team in a season's finals: the name it played under, and whether it maps to a current franchise. */
export interface HistoryFinalTeam { name: string; linked: boolean }

/** Only the listed stat keys that are present; every key without a list. */
export function keptStats(stats: Record<string, number>, keep: readonly string[] | undefined): Record<string, number> {
  if (!keep) return stats;
  const out: Record<string, number> = {};
  for (const k of keep) if (Object.prototype.hasOwnProperty.call(stats, k)) out[k] = stats[k];
  return out;
}

/** One season's stored matchups as final rows, byes and one-sided games left out. An unlinked team plays under "yh:<teamKey>".
 *  `keepStats` keeps only those keys of each side's totals (undefined keeps all). Rows carry `seasonYear`, not `season`.
 *  The way back from matchupsFromFinals; a team's name is the last one it played under that season. */
export function historyFinals(m: HistoryMatchups | null | undefined, season: number, opts: { keepStats?: readonly string[] } = {}): { rows: HistoryFinal[]; teams: Map<string, HistoryFinalTeam> } {
  const rows: HistoryFinal[] = [];
  const teams = new Map<string, HistoryFinalTeam>();
  for (const w of m?.weeks ?? []) for (const g of w.games ?? []) {
    if (!g.b || g.result.kind === "bye") continue;
    const idOf = (t: HistoryGame["a"]) => { const id = t.franchiseId ?? importedTeamId(t.teamKey); teams.set(id, { name: t.name, linked: !!t.franchiseId }); return id; };
    // A Yahoo playoff week holds title and consolation games together, and the week's own flag is set only when every
    // game is consolation, so the game's flag is the truth where it has one; older imports carry only the week's.
    const playoff = g.playoff ?? w.playoff;
    rows.push({
      franchiseA: idOf(g.a), franchiseB: idOf(g.b), week: w.week, seasonYear: season, status: "final", result: g.result,
      // The week's round; 0 for a playoff week whose round the import did not name (no playoff start week).
      playoffRound: w.round ?? (playoff ? 0 : null),
      bracket: (g.consolation ?? w.consolation) ? "consolation" : null,
      gameFlag: typeof g.consolation === "boolean",
      statsA: keptStats(g.a.stats ?? {}, opts.keepStats), statsB: keptStats(g.b.stats ?? {}, opts.keepStats),
    });
  }
  return { rows, teams };
}

/** A completed season's final, the league's own (rollover stampedFinals) or an import's (historyFinals), with its season. */
export interface PastFinal {
  franchiseA: string; franchiseB: string | null; week: number; season: number; result: StoredResult | null;
  playoffRound: number | null; bracket: string | null;
  /** An imported game that carried its own consolation flag (imports since Sep 23 2026); unset on the league's own. */
  gameFlag?: boolean;
}

/**
 * Completed seasons' finals, one source per season (D3, the rule archivedSeasonDetail applies to one season): a season
 * with imported finals reads the import's games, any other archived season reads the league's own. Seasons not in
 * `archived` are left out (an import still running, the league's season under way). Season then week order.
 */
export function pastSeasonFinals(own: readonly PastFinal[], imported: readonly PastFinal[], archived: ReadonlySet<number>): PastFinal[] {
  const importedSeasons = new Set(imported.map((f) => f.season));
  return [...imported.filter((f) => archived.has(f.season)), ...own.filter((f) => archived.has(f.season) && !importedSeasons.has(f.season))]
    .sort((a, b) => a.season - b.season || a.week - b.week);
}

/**
 * Each team's points scored over the regular season of a head-to-head points season, by franchise id. The live
 * standings count the same games for points for (server/hosted/seasonEngine h2hStandings): no playoff game, no bye.
 */
export function regularSeasonPointsFor(matchups: HistoryMatchups | null | undefined): Map<string, number> {
  const out = new Map<string, number>();
  // Several opponents a period: a team's points are the same in each game, so the week counts once per team.
  const counted = new Set<string>();
  for (const w of matchups?.weeks ?? []) {
    if (w.playoff) continue;
    for (const g of w.games) {
      if (g.playoff || !g.b || g.result.kind !== "h2h_points") continue;
      const add = (fid: string | null, points: number) => {
        const key = `${w.week}|${fid}`;
        if (!fid || counted.has(key)) return;
        counted.add(key);
        out.set(fid, (out.get(fid) ?? 0) + Number(points));
      };
      add(g.a.franchiseId, g.result.a); add(g.b.franchiseId, g.result.b);
    }
  }
  return out;
}

/**
 * The season's standings as the imported shape, from the archive's lines; null when the archive holds none. The
 * archive keeps a record ("10-12") or a points total ("812 pts") per team, so the format follows the season's
 * matchups when it has some, else the lines: a points table (roto points or league points) reads as points.
 * A line that reads as neither keeps its own text on the row (`line`), so the table shows what the archive says
 * rather than 0-0. A head-to-head points season keeps records in the archive, so each team's points for come from
 * the regular season's games; with no regular-season scores at all it reads by record, as a category season does.
 * Playoff seeds: the archive keeps none, so the rows carry no seed and `playoffField` names the teams in the
 * championship bracket, which buildBracket starts alive (a division winner seeded above its record included).
 */
export function standingsFromArchive(lines: readonly ArchiveLine[] | null | undefined, awards: ArchiveAwards | null | undefined, opts: { matchups?: HistoryMatchups | null; playoffField?: readonly string[] } = {}): HistoryStandings | null {
  const list = (Array.isArray(lines) ? lines : []).filter((l) => l && String(l.name ?? "").trim());
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => Number(a.rank) - Number(b.rank));
  const parsed = sorted.map((l) => parseArchiveLine(l.line));
  const scored = opts.matchups?.format === "h2h_points" ? regularSeasonPointsFor(opts.matchups) : new Map<string, number>();
  const rows: HistoryStandingRow[] = sorted.map((l, i) => {
    const p = parsed[i];
    const rank = Number(l.rank) || i + 1;
    const fid = l.franchiseId ? String(l.franchiseId) : null;
    const raw = String(l.line ?? "").trim();
    return {
      teamKey: archiveTeamKey(fid, rank), name: String(l.name).trim(), franchiseId: fid, manager: l.manager ? String(l.manager) : null, managerId: l.managerId ? String(l.managerId) : null,
      rank, wins: p?.kind === "record" ? p.wins : 0, losses: p?.kind === "record" ? p.losses : 0, ties: p?.kind === "record" ? p.ties : 0,
      pct: null, pointsFor: p?.kind === "points" ? p.points : fid && scored.has(fid) ? scored.get(fid)! : null, gamesBack: null, playoffSeed: null, division: l.division ? String(l.division) : null, stats: {},
      ...(!p && raw ? { line: raw } : {}),
    };
  });
  const known = parsed.filter((p): p is ArchiveRecord => !!p);
  const byLines: HostedFormat = known.length && known.every((p) => p.kind === "points") ? "points" : "h2h_categories";
  const played = opts.matchups?.format;
  const format: HostedFormat = played === "h2h_points" && !rows.some((r) => r.pointsFor != null) ? "h2h_categories" : played ?? byLines;
  const field = Array.from(new Set(opts.playoffField ?? []));
  return { format, categories: [], rows, champion: awards?.championName ?? null, runnerUp: awards?.runnerUpName ?? null, playoffs: false, leagueName: null, teams: rows.length, playoffField: field.length >= 2 ? field : null };
}

/** A past season's record: "10-12", or "9-8-1" with ties. */
export function recordText(r: Pick<HistoryStandingRow, "wins" | "losses" | "ties">): string {
  return recordLine(r.wins, r.losses, r.ties);
}

/**
 * What a past season's standings row shows in its value column: in a points column the team's points
 * when known, else the archive's own words, else "-"; in a record column the archive's own words when its line read
 * as neither a record nor points, else the record. `points` formats a total in the caller's style.
 */
export function standingValueText(r: HistoryStandingRow, pointsColumn: boolean, points: (v: number) => string): string {
  if (pointsColumn) return r.pointsFor != null && Number.isFinite(r.pointsFor) ? points(r.pointsFor) : r.line ?? "-";
  return r.line ?? recordText(r);
}

/** What the season read shows for an archived season: the imported kinds, plus the standings it builds from the
 *  archive's lines and the matchups it builds from the league's own finals where the import has neither. */
export function archivedDetailKinds(imported: readonly HistoryKind[], own: { archiveLines: number; finals: boolean }): HistoryKind[] {
  const out = [...imported];
  if (own.archiveLines > 0 && !out.includes("standings")) out.push("standings");
  if (own.finals && !out.includes("matchups")) out.push("matchups");
  return out;
}

/** The archive's awards as League History reads them: the champion and runner-up by id and name, the toilet bowl,
 *  the placement results (#2232), and whether an import wrote the row (historyImport buildArchiveSeason). */
export interface ArchiveAwardsFull extends ArchiveAwards {
  champion?: string | null; runnerUp?: string | null; toiletBowlLoser?: string | null; toiletBowlLoserName?: string | null;
  /** The regular season's leaders (seasonAwardsFrom, historyImport leaderAwards). */
  bestRecord?: string | null; bestRecordName?: string | null; mostPoints?: string | null; mostPointsName?: string | null;
  places?: { place: number | string; franchiseId?: string | null; name?: string | null }[] | null;
  /** Every playoff team's finish, 1 the champion, by franchise id (seasonAwards.ts). */
  playoffFinish?: Record<string, number> | null;
  imported?: boolean; source?: string | null;
  /** The top three are the commissioner's decision (shared/hosted/commishOverrides.ts). */
  podiumDecision?: { reason: string; at: string } | null;
}

/** One archive row: its standings lines (best first) and its awards. */
export interface ArchivedSeasonRow { standings: unknown; awards: ArchiveAwardsFull | null | undefined }

/** A team as a season's row names it: the fields archive lines, imported standings rows and awards share. */
export interface TeamRef { franchiseId?: string | null; name?: string | null; manager?: string | null; managerId?: string | null }

/**
 * Who a past team is across seasons, as one key. In order:
 * 1. an id that is a current franchise: that id;
 *    1b. a commissioner's alias (settings.historyAliases, by historyImport's aliasKey of the row's manager, else its
 *        name) to a current franchise: that franchise's id, the order the imports link a row in (buildArchiveSeason);
 *        an alias to an id no current franchise holds is ignored, as the imports ignore it;
 * 2. no id, and a name exactly one current team carries: that team's id (awardHolder's rule);
 * 3. an id no current franchise holds (a team that left): "f:<id>";
 * 4. the provider's manager id (Yahoo's guid): "g:<managerId>";
 * 5. historyImport's aliasKey: "m:<manager>", else "t:<team name>", lower-cased and trimmed.
 * Null for a row with no id, no manager and no name. A current franchise's key is its id, so every reader keyed by
 * franchise id keeps working; every other key carries a prefix, so it never collides with an id.
 */
export function franchiseKey(r: TeamRef, current: readonly { id: string; name: string }[], aliases: HistoryAliases = {}): string | null {
  const id = r.franchiseId ? String(r.franchiseId) : null;
  const isCurrent = (x: string) => current.some((f) => String(f.id) === x);
  if (id && isCurrent(id)) return id;
  const manager = String(r.manager ?? "").trim();
  const name = String(r.name ?? "").trim();
  if (manager || name) {
    const to = aliases[aliasKey({ manager: manager || null, name })];
    if (to && isCurrent(String(to))) return String(to);
  }
  if (id) return `f:${id}`;
  const held = awardHolder(null, r.name, current);
  if (held) return held;
  const managerId = String(r.managerId ?? "").trim();
  if (managerId) return `g:${managerId}`;
  return manager || name ? aliasKey({ manager: manager || null, name }) : null;
}

/** The line an award names: by franchise id, else by the exact name it was won under. Moved verbatim from
 *  archivedPodium, which calls it. */
export function awardLine<L extends TeamRef>(lines: readonly L[], id: string | null | undefined, name: string | null | undefined): L | null {
  return lines.find((r) => r.franchiseId && r.franchiseId === id) ?? lines.find((r) => r.name === name) ?? null;
}

export interface SeasonKeys {
  /** The season's standings lines: objects only, best first. seasonKeys is the one place an identity reader ranks
   *  archive lines; every reader takes `lines` from here. */
  lines: ArchiveLine[];
  /** Each line's key, index-aligned with `lines`; null for a line no key tells apart from the season's other lines. */
  lineKeys: (string | null)[];
  /**
   * An award's holder as a key:
   * 1. the current franchise awardHolder names;
   * 2. else the key of the line the award names, when that key is no current franchise or a commissioner's alias gave
   *    it, so a team that left keeps its line's identity. Every writer takes an award's id from the line it names, so
   *    an award with no id names an id-less line with its exact name first, then awardLine's;
   * 3. else franchiseKey of the award's own id and name (aliases included), unless a line of the season holds that
   *    key, which makes it another team's (the award named a line seasonKeys left without a key, or no line by its
   *    exact name).
   * Null for an award that names no id and no name, or whose step 3 key is a line's. Without aliases only step 1 gives
   * a current franchise, so a current franchise's place is awardHolder's, as seasonFinishes has always read it: an
   * import whose runner-up matches no line takes the first other line, which can share its name with an earlier line
   * that carries a current id.
   */
  holder: (id: string | null | undefined, name: string | null | undefined) => string | null;
}

/** Keys made from a manager or a team name rather than an id: "g:", "m:" and "t:". */
const NAME_KEY = /^[gmt]:/;

/**
 * One season's keys from its archived standings (any shape: non-objects are dropped). A key made from a manager or a
 * team name ("g:", "m:", "t:") is used once per season: a later line with the same one falls back to its team name
 * ("t:"), so two teams one manager ran stay two teams, and a line whose team name key is taken too gets no key, so two
 * lines of one season never share such a key. An id-based key (a current franchise, or "f:<id>") is never changed, so
 * two lines with one franchise id, or with no id and one current team's name, stay one team, as seasonFinishes treats
 * them. A commissioner's alias (franchiseKey step 1b) links a line only when the aliased franchise has no line of its
 * own that season and no earlier line took the same alias, so an alias never gives one season two lines with one
 * current key; a line it does not link keeps the key it has without aliases. The holder reads an aliased line's key
 * like a team that left's.
 */
export function seasonKeys(standings: unknown, current: readonly { id: string; name: string }[], aliases: HistoryAliases = {}): SeasonKeys {
  const objects: ArchiveLine[] = (Array.isArray(standings) ? standings : []).filter((l: ArchiveLine) => l && typeof l === "object");
  const lines = [...objects].sort((a, b) => Number(a.rank) - Number(b.rank));
  const currentIds = new Set(current.map((f) => String(f.id)));
  const plain = lines.map((l) => franchiseKey(l, current));
  // Current franchises with a line of their own this season (no alias needed), and the lines an alias links.
  const linked = new Set(plain.filter((k): k is string => !!k && currentIds.has(k)));
  const aliased = new Set<number>();
  const keyed = lines.map((l, i) => {
    const own = plain[i];
    if (own && currentIds.has(own)) return own;
    const via = franchiseKey(l, current, aliases);
    if (via && currentIds.has(via) && !linked.has(via)) { linked.add(via); aliased.add(i); return via; }
    return own;
  });
  const taken = new Set<string>();
  const lineKeys = lines.map((l, i) => {
    const key = keyed[i];
    if (!key || !NAME_KEY.test(key)) return key;
    const name = String(l.name ?? "").trim();
    const own = [key, name ? aliasKey({ name }) : null].find((k): k is string => !!k && !taken.has(k)) ?? null;
    if (own) taken.add(own);
    return own;
  });
  const holder = (id: string | null | undefined, name: string | null | undefined): string | null => {
    if (!id && !name) return null;
    const held = awardHolder(id, name, current);
    if (held && currentIds.has(held)) return held;
    const line = (id ? undefined : lines.find((r) => !r.franchiseId && r.name === name)) ?? awardLine(lines, id, name);
    const at = line ? lines.indexOf(line) : -1;
    const lineKey = at >= 0 ? lineKeys[at] : null;
    if (lineKey && (!currentIds.has(lineKey) || aliased.has(at))) return lineKey;
    const own = franchiseKey({ franchiseId: id, name }, current, aliases);
    return own && !lineKeys.includes(own) ? own : null;
  };
  return { lines, lineKeys, holder };
}

/**
 * The team that holds one of a season's awards, as a franchise key: seasonKeys' holder, else the award's own key
 * (franchiseKey) when holder leaves it unplaced, so an award with an id or a name is always credited to someone, as the
 * title counts always credited it. Null only for an award that names no id and no name. The one door for the readers
 * that count awards (titleCounts, seasonAwardKeys).
 */
export function awardKeyOf(keys: SeasonKeys, id: string | null | undefined, name: string | null | undefined, current: readonly { id: string; name: string }[], aliases: HistoryAliases = {}): string | null {
  if (!id && !String(name ?? "").trim()) return null;
  return keys.holder(id, name) ?? franchiseKey({ franchiseId: id, name }, current, aliases);
}

/**
 * The reigning champion: the current
 * franchise that won the newest archived season, by the same award key League History counts titles by. `row` is the
 * newest archive row the league shows (skipped seasons and podium decisions applied). Null when that season named no
 * champion or its champion is no longer one of the league's teams; an older season never stands in.
 */
export function reigningChampion(row: ArchivedSeasonRow | null | undefined, current: readonly { id: string; name: string }[], aliases: HistoryAliases = {}): string | null {
  const a = row?.awards;
  if (!a || (!a.champion && !String(a.championName ?? "").trim())) return null;
  const key = awardKeyOf(seasonKeys(row.standings, current, aliases), a.champion ?? null, a.championName ?? null, current, aliases);
  return key && current.some((f) => String(f.id) === key) ? key : null;
}

/** A season's finish as the League History season list shows it. */
export interface ArchivedPodium { championName: string | null; championFranchiseId: string | null; manager: string | null; line: string | null; runnerUpName: string | null; thirdName: string | null; toiletBowlName: string | null; /** The commissioner decided this podium. Omitted otherwise. */ decided?: boolean }

/**
 * The finish an archive row holds. The archive names the champion:
 * a season rolled over before a game was final has none, so the standings line only supplies the named champion's
 * manager and line, and an unnamed champion reads as none. Runner-up and third are filled in only beside a named
 * champion, by the best playoff finish left, then the standings order, never a team already on the podium. An archived
 * placement result wins for third (#2232).
 */
export function archivedPodium(s: ArchivedSeasonRow): ArchivedPodium {
  const lines: ArchiveLine[] = Array.isArray(s.standings) ? s.standings : [];
  const awards = s.awards;
  const named = !!(awards?.champion || awards?.championName);
  const c = named ? awardLine(lines, awards?.champion, awards?.championName) : null;
  const place3 = Array.isArray(awards?.places) ? awards.places.find((p) => Number(p.place) === 3) : null;
  const finish = awards?.playoffFinish ?? {};
  const played = lines.filter((l) => l.franchiseId && finish[l.franchiseId] != null).sort((a, b) => finish[a.franchiseId!] - finish[b.franchiseId!]);
  const next = (...taken: (ArchiveLine | null)[]) => (named ? [...played, ...lines].find((l) => !taken.includes(l)) ?? null : null);
  const second = awards?.runnerUp || awards?.runnerUpName ? awardLine(lines, awards.runnerUp, awards.runnerUpName) : next(c);
  return {
    championName: awards?.championName ?? c?.name ?? null,
    championFranchiseId: c?.franchiseId ?? null,
    manager: c?.manager ?? null,
    line: c?.line ?? null,
    runnerUpName: awards?.runnerUpName ?? second?.name ?? null,
    thirdName: place3?.name ?? next(c, second)?.name ?? null,
    toiletBowlName: awards?.toiletBowlLoserName ?? null,
    ...(awards?.podiumDecision ? { decided: true } : {}),
  };
}

/** The line under a champion's name: the manager and the record, as many as the archive names ("Jamie · 80-50-10").
 *  The League History list and the League tab's League History card.
 */
export function podiumSubline(p: Pick<ArchivedPodium, "manager" | "line" | "decided">): string {
  return [p.manager, p.line, p.decided ? "Commissioner decision" : null].filter(Boolean).join(" · ");
}

/** Where a past season came from: played here (rollover, a commissioner's close, a renewed copy), or an import. */
export type SeasonSource = "here" | "yahoo" | "fantrax" | "espn" | "pasted";

const PROVIDERS: readonly SeasonSource[] = ["yahoo", "fantrax", "espn"];
/** An import's source as a provider; a CSV, or any other text a client sent, is a pasted season. */
const providerOf = (s: string | null | undefined): SeasonSource => (PROVIDERS.includes(s as SeasonSource) ? (s as SeasonSource) : "pasted");

/** A season's source: its archive row says whether an import wrote it; a season with detail rows and no archive row
 *  reads its history rows' source; null with neither. */
export function seasonSource(archive: { awards: ArchiveAwardsFull | null | undefined } | null, historySource: string | null | undefined): SeasonSource | null {
  if (archive) return archive.awards?.imported === true ? providerOf(archive.awards.source) : "here";
  if (historySource) return providerOf(historySource);
  return null;
}
