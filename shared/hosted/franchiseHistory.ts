/**
 * A franchise's history across the archived seasons (League History parts, Oct 14 2026), pure. It gives every team its
 * place in one archived season (seasonPlaces), and each current franchise its place for the League History season
 * list's "You finished 3rd" (seasonFinishes). Who a team is comes from the one identity rule (archivedSeason seasonKeys and
 * franchiseKey): a current franchise by its id, a team that left by a prefixed key.
 *
 The Teams view (All-Time Standings and the Franchise Card) is built here from the completed
 * seasons server/hosted/franchiseHistory reads: every row, total, sort, pin and sentence the views show, each rule
 * through its owner (places, awards, titles, head to head, who made the playoffs, whether a season was head to head).
 *
 * Oct 15 2026: the Teams view counts managers, not teams. "The team name changes every year. It's the manager
 * that's important." A row is one manager over every season they ran a team (managerGroups), named by the manager, with
 * the team names they played under by year.
 */
import { awardHolder } from "./seasonAwards";
import {
  awardKeyOf, awardLine, franchiseKey, importedTeamKeyOf, parseArchiveLine, playoffFieldOf, seasonKeys, standingsFromArchive, titleBracketGame,
  type ArchiveLine, type ArchivedSeasonRow, type PastFinal, type SeasonSource,
} from "./archivedSeason";
import { aliasKey, managerEditKey, NAMED_MANAGER, type HistoryAliases, type ManagerEdits } from "./historyEdits";
import { recordLine } from "./pastStandings";
import { cleanGuid, cleanNick, type HistoryKind, type HistoryStandingRow, type HistoryStandings } from "./historyShapes";
import { bracketEntrants, placeTitle } from "./playoffBracket";
import { pairRecords, pairTotals, slimResult, titleCounts, type PairFinal, type PairMeeting, type PairTotals } from "./recordBook";
import { wltPct, type WLT } from "./scheduleCompare";
import { seasonPctText } from "./seasonStandings";
import { SEASON_FINISH_NOTE, seasonPlayedH2H } from "./seasonView";
import { ordinal } from "./ordinal";
import { plural, andList } from "../words";

/**
 * Every team's place in one archived season, by franchise key (seasonKeys): current franchises and teams that left
 * alike. Empty when the archive names no champion. Places are unique and each is used once, in this order: the champion
 * (place 1), the runner-up when the archive names one (place 2), the archived placement results (#2232) in place
 * order, then the remaining standings lines in rank order, each taking the lowest place still open. A team already
 * placed (by the id awardHolder gives it, or by the name it was placed under) is never placed again.
 */
export function seasonPlaces(s: ArchivedSeasonRow, current: readonly { id: string; name: string }[], aliases: HistoryAliases = {}): Map<string, number> {
  const out = new Map<string, number>();
  const awards = s.awards;
  if (!awards?.champion && !awards?.championName) return out;
  const teams = [...current];
  const keys = seasonKeys(s.standings, teams, aliases);
  const usedPlaces = new Set<number>();
  const placedIds = new Set<string>();
  const placedNames = new Set<string>();
  // Which team a place skips is decided as before (awardHolder's id and the name it was placed under); the place is
  // written under the team's key.
  const place = (n: number, id: string | null, key: string | null, name: string | null | undefined) => {
    usedPlaces.add(n);
    if (id) placedIds.add(id);
    if (key) out.set(key, n);
    if (name) placedNames.add(name);
  };
  place(1, awardHolder(awards.champion, awards.championName, teams), keys.holder(awards.champion, awards.championName), awards.championName);
  if (awards.runnerUp || awards.runnerUpName) place(2, awardHolder(awards.runnerUp, awards.runnerUpName, teams), keys.holder(awards.runnerUp, awards.runnerUpName), awards.runnerUpName);
  const places = (Array.isArray(awards.places) ? awards.places : [])
    .map((p) => ({ n: Number(p.place), p }))
    .filter((x) => Number.isInteger(x.n) && x.n >= 1)
    .sort((a, b) => a.n - b.n);
  for (const { n, p } of places) {
    const id = awardHolder(p.franchiseId, p.name, teams);
    if (usedPlaces.has(n) || (id && placedIds.has(id))) continue;
    place(n, id, keys.holder(p.franchiseId, p.name), p.name);
  }
  let next = 1;
  keys.lines.forEach((l, i) => {
    const id = l.franchiseId ? String(l.franchiseId) : awardHolder(null, l.name, teams);
    if ((id && placedIds.has(id)) || (l.name && placedNames.has(l.name))) return;
    while (usedPlaces.has(next)) next++;
    place(next, id, keys.lineKeys[i], l.name);
  });
  return out;
}

/** Where each team of a season's standings finished (seasonPlaces), by its row's team key, for the Final column of that
 *  season's standings. A row finds its archive line by franchise id, else by name; one with no line is left out. */
export function standingPlaces(archive: ArchivedSeasonRow, rows: readonly Pick<HistoryStandingRow, "teamKey" | "franchiseId" | "name">[]): Record<string, number> {
  const places = seasonPlaces(archive, []);
  if (!places.size) return {};
  const { lines, lineKeys } = seasonKeys(archive.standings, []);
  const nameOf = (s: unknown) => String(s ?? "").trim().toLowerCase();
  const out: Record<string, number> = {};
  for (const r of rows) {
    const byId = r.franchiseId ? lines.findIndex((l) => l.franchiseId === r.franchiseId) : -1;
    const at = byId >= 0 ? byId : lines.findIndex((l) => nameOf(l.name) === nameOf(r.name));
    const place = at >= 0 && lineKeys[at] ? places.get(lineKeys[at]!) : undefined;
    if (place != null) out[r.teamKey] = place;
  }
  return out;
}

/** Each current franchise's place in one archived season (the Season History list's "You finished 3rd"): seasonPlaces
 *  keeps every team; this keeps the current franchises. */
export function seasonFinishes(s: ArchivedSeasonRow, current: readonly { id: string; name: string }[], aliases: HistoryAliases = {}): Map<string, number> {
  const ids = new Set(current.map((f) => String(f.id)));
  return new Map(Array.from(seasonPlaces(s, current, aliases)).filter(([key]) => ids.has(key)));
}

/** The season awards a franchise can hold, in the order the trophy case lists them. */
export type SeasonAwardKey = "champion" | "runnerUp" | "bestRecord" | "mostPoints";
export const SEASON_AWARD_KEYS: readonly SeasonAwardKey[] = ["champion", "runnerUp", "bestRecord", "mostPoints"];

/** Who held each of a season's archived awards, as franchise keys (awardKeyOf over the season's lines), in
 *  SEASON_AWARD_KEYS order. An award nobody holds is left out. */
export function seasonAwardKeys(s: ArchivedSeasonRow, current: readonly { id: string; name: string }[], aliases: HistoryAliases = {}): { award: SeasonAwardKey; key: string }[] {
  const awards = s.awards;
  if (!awards) return [];
  const keys = seasonKeys(s.standings, current, aliases);
  const out: { award: SeasonAwardKey; key: string }[] = [];
  for (const award of SEASON_AWARD_KEYS) {
    const key = awardKeyOf(keys, awards[award], awards[`${award}Name`], current, aliases);
    if (key) out.push({ award, key });
  }
  return out;
}

/** One current franchise's finish in one archived season. */
export interface FranchiseSeasonFinish { place: number; teams: number; record: WLT | null; champion: boolean; runnerUp: boolean }

/**
 * One current franchise's finish in one archived season, by the season list's identity rule (seasonFinishes: the
 * franchise's id on the season's line, or a commissioner's alias to it): its place, the season's team count, the line's
 * record when it reads as games played, and whether it held the title or was runner-up (seasonAwardKeys). Null when the
 * season places no team as the franchise.
 */
export function franchiseSeasonFinish(s: ArchivedSeasonRow, current: readonly { id: string; name: string }[], aliases: HistoryAliases, franchiseId: string): FranchiseSeasonFinish | null {
  const place = seasonFinishes(s, current, aliases).get(franchiseId);
  if (place == null) return null;
  const keys = seasonKeys(s.standings, current, aliases);
  const line = keys.lines[keys.lineKeys.indexOf(franchiseId)];
  const parsed = line ? parseArchiveLine(line.line) : null;
  const record = parsed?.kind === "record" && parsed.wins + parsed.losses + parsed.ties > 0 ? { w: parsed.wins, l: parsed.losses, t: parsed.ties } : null;
  const held = seasonAwardKeys(s, current, aliases).filter((a) => a.key === franchiseId).map((a) => a.award);
  return { place, teams: keys.lines.length, record, champion: held.includes("champion"), runnerUp: held.includes("runnerUp") };
}

// ---- The Teams view's input: server/hosted/franchiseHistory reads it, franchiseHistoryOf builds
// All-Time Standings and the Franchise Card from it. ----

/** One completed season as the Teams view reads it. */
export interface FranchiseSeasonInput {
  season: number;
  archive: ArchivedSeasonRow;
  source: SeasonSource | null;
  /** What the season read shows (archivedDetailKinds); a season with any kind opens in the Season Viewer. */
  detail: readonly HistoryKind[];
  /** The import's standings (format, seeds, provider team keys); null for a season played here or pasted. */
  standings: HistoryStandings | null;
  /** This season's finals (pastSeasonFinals), and which source they came from. */
  finals: readonly PastFinal[];
  finalsFrom: "import" | "own" | null;
  /** Names of imported teams no franchise was linked to, by their "yh:" id (importedFinals' names). */
  unlinked: ReadonlyMap<string, string>;
}

/** A current franchise as the Teams view reads it: its id, today's team name and its manager (server managerNames: the
 *  claimed seat's user, else the nickname that came over with the import); no manager when neither is known. */
export interface CurrentTeam { id: string; name: string; manager?: string | null }

export interface FranchiseHistoryInput {
  current: readonly CurrentTeam[];
  /** The league's cleaned settings.historyAliases. */
  aliases: HistoryAliases;
  /** The commissioner's manager corrections (historyImport historyEdits); none when absent. */
  managers?: ManagerEdits;
  /** The league's playoff field today (playoffTeamsOf): bracketEntrants' cap, as the Season Viewer uses it. */
  playoffTeams: number | null;
  /** Completed seasons, any order. */
  seasons: readonly FranchiseSeasonInput[];
}

// ---- All-Time Standings and the Franchise Card (League History PR 9b), pure. ----

/** One season's team name on a manager's row. */
export interface TeamNameLine { season: number; name: string }

export interface FranchiseRow {
  /** The manager's key (managerGroups): a current franchise's id for its manager, else a manager or team key. */
  key: string;
  /** The current franchise this manager runs; null for a manager who left. */
  franchiseId: string | null;
  /** The manager's name; a team's name when no season names its manager. */
  name: string;
  /** The team they run today; for a manager who left, the team of their newest season. */
  teamName: string;
  /** The team they ran each season, newest first. */
  teamNames: TeamNameLine[];
  seasons: number;
  first: number | null;
  last: number | null;
  /** Summed over its seasons played head to head; null when none counts. */
  record: WLT | null;
  recordSeasons: number;
  /** seasonPctText of `record`; "-" without one. */
  pct: string;
  titles: number;
  runnerUp: number;
  /** Seasons it made the playoffs, and the seasons where that is known. */
  playoffs: number;
  playoffSeasons: number;
  /** Best place and how many seasons it finished there; null with no known place. */
  best: number | null;
  bestCount: number;
  /** Mean place over the seasons with a known place, to the tenth; null with none. */
  avg: number | null;
  placedSeasons: number;
  /** Its place in every season with a known one, newest first (the desktop's Finish Dots and Finish Grid, Dec 24 2026).
   *  A synced league's list, and one read before then, has none. */
  finishes?: { season: number; place: number }[];
}

export type SeasonAwardChip = "bestRecord" | "mostPoints";
export interface FranchiseSeasonLine {
  season: number;
  /** The team they ran that season, and the manager's name as the archive kept it. */
  name: string;
  manager: string | null;
  place: number | null;
  teams: number;
  /** The season was played head to head; null when unknown. */
  h2h: boolean | null;
  record: WLT | null;
  /** The archive's own words when the line is not a counted record ("812 pts"); null otherwise. */
  line: string | null;
  /** seasonResultText: the Title Case chip; null when nothing is known. */
  result: string | null;
  /** Best Record and Most Points that season (SEASON_AWARD_CHIP). */
  awards: SeasonAwardChip[];
  source: SeasonSource | null;
  /** The season opens in the Season Viewer. */
  opens: boolean;
  /** The season has weekly games stored (any final). */
  games: boolean;
}

export interface TeamsCoverage { seasons: number; first: number | null; last: number | null; recordSeasons: number; placedSeasons: number; playoffSeasons: number }

export interface FranchiseHistory {
  /** Current franchises, then teams that left, each in DEFAULT_FRANCHISE_SORT order. */
  teams: FranchiseRow[];
  /** Each key's seasons, newest first. */
  seasons: Record<string, FranchiseSeasonLine[]>;
  /** Each key's title seasons, from titleCounts. */
  titles: Record<string, number[]>;
  /** Every completed season's games (byes and one-sided rows left out) with franchise keys for teams and slim results,
   *  season then week order. */
  finals: PairFinal[];
  /** A name for every finals key no row has (an imported team with no line that season). */
  names: Record<string, string>;
  /** Each franchise key's manager key in its newest season (managerGroups' latest), for links made before Oct 15 2026. */
  latest: Record<string, string>;
  coverage: TeamsCoverage;
}

export interface TeamsListResponse { on: boolean; teams: FranchiseRow[]; former: FranchiseRow[]; coverage: TeamsCoverage }
export interface RivalLine {
  key: string; franchiseId: string | null; name: string;
  /** The rival has a Franchise Card (a row); false for a finals key with no row. */
  card: boolean;
  record: WLT; pct: string; playoff: WLT; last: PairMeeting | null;
  /** Every meeting, newest first. */
  meetings: PairMeeting[];
  /** The categories or points of those meetings added up (pairTotals); absent on a card read before Dec 24 2026. */
  totals?: PairTotals;
}
export interface FranchiseCardResponse {
  team: FranchiseRow;
  /** Title seasons, newest first (titleCounts' seasons for this key). */
  titleSeasons: number[];
  seasons: FranchiseSeasonLine[];
  rivals: RivalLine[];
  /** This team's seasons played head to head with no weekly games stored, oldest first (headToHeadNote). */
  noGames: number[];
}

export const SEASON_RESULT_LABEL = { champion: "Champion", runnerUp: "Runner-Up", toiletBowl: "Toilet Bowl", playoffs: "Made Playoffs", missed: "Missed Playoffs" } as const;
export const SEASON_AWARD_CHIP: Record<SeasonAwardChip, string> = { bestRecord: "Best Record", mostPoints: "Most Points" };

/** A season's result chip for one team, in Title Case: Champion, Runner-Up, an archived placement (placeTitle: "Third
 *  Place", "Fifth Place"), Toilet Bowl, Made Playoffs, Missed Playoffs, in that precedence; null when nothing is known. */
export function seasonResultText(f: { champion: boolean; runnerUp: boolean; place: number | null; toiletBowl: boolean; made: boolean | null }): string | null {
  if (f.champion) return SEASON_RESULT_LABEL.champion;
  if (f.runnerUp) return SEASON_RESULT_LABEL.runnerUp;
  if (f.place != null && f.place >= 3) return placeTitle(f.place);
  if (f.toiletBowl) return SEASON_RESULT_LABEL.toiletBowl;
  if (f.made === true) return SEASON_RESULT_LABEL.playoffs;
  if (f.made === false) return SEASON_RESULT_LABEL.missed;
  return null;
}

const pctOf = (r: WLT | null) => seasonPctText({ pct: null, wins: r?.w ?? 0, losses: r?.l ?? 0, ties: r?.t ?? 0 });

/**
 * Whether a season was played head to head: D1's owner (seasonPlayedH2H) over the import's own standings and a stored
 * game's result kind; with no stored format (a pasted or ESPN season), the lines decide: a line that reads as a record
 * with games makes it head to head, points lines make it not, else unknown. An ESPN pull writes "0-0" lines for a roto
 * season, so the lines alone never decide when a format is stored.
 */
function seasonH2H(s: FranchiseSeasonInput, lines: readonly ArchiveLine[]): boolean | null {
  const kind = s.finals.find((f) => f.franchiseB && f.result?.kind && f.result.kind !== "bye")?.result?.kind;
  const stored = seasonPlayedH2H({ standings: s.standings, matchups: kind ? { format: String(kind) } : null });
  if (stored != null) return stored;
  const parsed = lines.map((l) => parseArchiveLine(l.line));
  if (parsed.some((p) => p?.kind === "record" && p.wins + p.losses + p.ties > 0)) return true;
  if (parsed.some((p) => p?.kind === "points")) return false;
  return null;
}

/** One team's line in one season, by its franchise key (seasonKeys): what managerGroups reads. */
export interface ManagerEntry { season: number; key: string; line: ArchiveLine | null }

export interface ManagerGroups {
  /** The manager key for a franchise key in a season; a key no entry has stays itself (an unlinked imported team). */
  keyOf: (season: number, key: string) => string;
  /** Each franchise key's manager key in the newest season it played, so a link made before Oct 15 2026 (a franchise
   *  key) still opens a card. */
  latest: Record<string, string>;
}

/** A word some source stored where a manager's name goes. */
const PLACEHOLDER_NAME = /^\(?(none|null|n\/a|undefined)\)?$|^-+$/i;

/**
 * A manager's name as League History shows it, or null: through the import's cleaner (cleanNick: blank, hidden,
 * "Unknown"), and a placeholder ("none", "null", "n/a", "-") names nobody either. Display only: who is one manager (managerTokens, archivedSeason franchiseKey) still reads the stored
 * nickname, so rows, keys and links stay what they were.
 */
export function managerNameOf(v: unknown): string | null {
  const n = cleanNick(v);
  return n && !PLACEHOLDER_NAME.test(n) ? n : null;
}

/** A line's manager as tokens: Yahoo's account guid ("g:") and the nickname (historyImport's aliasKey, "m:"), each
 *  through the import's cleaners, so a hidden or "Unknown" value names nobody. */
function managerTokens(line: ArchiveLine | null): string[] {
  const guid = cleanGuid(line?.managerId), nick = cleanNick(line?.manager);
  return [guid ? `g:${guid}` : null, nick ? aliasKey({ manager: nick, name: "" }) : null].filter((t): t is string => !!t);
}

/**
 * Who managed each team each season, as one key per manager. In order:
 * 1. a line's guid and nickname are one manager, and the same guid or nickname in any season is that manager again;
 * 2. a current franchise's manager is the manager of its newest line that names one (the imports link a franchise by
 *    its manager, historyImport pullYahooHistory and yahooImport linkYahooTeam), and a line a commissioner's alias
 *    linked to it; so a team another manager ran before them is that manager's, not the franchise's;
 * 3. a line that names no manager (a season played here, a pasted season) is its franchise key's manager.
 * Two current franchises never merge: when one manager runs two, each keeps the lines linked to it. A manager is
 * counted once a season: when two teams of one season resolve to one manager, the first (current franchises first,
 * then standings order) keeps the manager and the other keeps its own key.
 * A manager's key is the current franchise's id when they run one, so the viewer's row, the Team tab, trophies and
 * the matchup preview keep reading franchise ids; else their guid, else their nickname, else the franchise key.
 * A commissioner's correction wins over all of that for its team and season: the team joins the
 * manager the edit names (a manager key, or a typed name, which is that nickname), and its own line anchors nobody.
 */
export function managerGroups(entries: readonly ManagerEntry[], current: readonly CurrentTeam[], aliases: HistoryAliases = {}, edits: ManagerEdits = {}): ManagerGroups {
  const currentIds = new Set(current.map((f) => String(f.id)));
  const parent = new Map<string, string>();
  const owner = new Map<string, string>();
  const add = (x: string) => { if (!parent.has(x)) { parent.set(x, x); if (currentIds.has(x)) owner.set(x, x); } };
  const find = (x: string): string => {
    add(x);
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    for (let y = x; y !== r;) { const next = parent.get(y)!; parent.set(y, r); y = next; }
    return r;
  };
  /** Joins two tokens; false when that would make two current franchises one manager. */
  const union = (a: string, b: string): boolean => {
    const ra = find(a), rb = find(b);
    if (ra === rb) return true;
    const oa = owner.get(ra), ob = owner.get(rb);
    if (oa && ob && oa !== ob) return false;
    parent.set(rb, ra);
    if (ob && !oa) owner.set(ra, ob);
    return true;
  };
  const tokensOf = new Map<ManagerEntry, string[]>();
  const edited = new Set<ManagerEntry>();
  for (const e of entries) {
    const edit = editToken(edits[managerEditKey(e.season, e.key)]);
    if (edit) edited.add(e);
    const t = edit ? [edit] : managerTokens(e.line);
    tokensOf.set(e, t);
    for (const x of t.slice(1)) union(t[0], x);
  }
  // A current franchise's own manager: its newest line that names one, and every line an alias linked to it.
  const refused = new Map<string, Set<string>>();
  const anchor = (id: string, t: string[]) => {
    if (t.length && !union(id, t[0])) { const set = refused.get(id) ?? new Set<string>(); t.forEach((x) => set.add(x)); refused.set(id, set); }
  };
  const newestFirst = [...entries].sort((a, b) => b.season - a.season);
  for (const id of currentIds) {
    const own = newestFirst.find((e) => e.key === id && !edited.has(e) && tokensOf.get(e)!.length);
    if (own) anchor(id, tokensOf.get(own)!);
    for (const e of entries) {
      if (e.key !== id || !e.line || edited.has(e)) continue;
      const manager = String(e.line.manager ?? "").trim();
      if (aliases[aliasKey({ manager: manager || null, name: String(e.line.name ?? "") })] === id) anchor(id, tokensOf.get(e)!);
    }
  }
  const tokenFor = (e: ManagerEntry): string => {
    const t = tokensOf.get(e)!;
    if (edited.has(e)) return t[0];
    if (!t.length || refused.get(e.key)?.has(t[0])) return e.key;
    return t[0];
  };
  // Each group's key: its current franchise, else its guid, else its nickname, else its franchise key, the smallest.
  for (const e of entries) find(tokenFor(e));
  const members = new Map<string, string[]>();
  for (const x of Array.from(parent.keys())) { const r = find(x); members.set(r, [...(members.get(r) ?? []), x]); }
  const rank = (x: string) => (currentIds.has(x) ? 0 : x.startsWith("g:") ? 1 : x.startsWith("m:") ? 2 : 3);
  const keyOfRoot = new Map<string, string>();
  const rootKey = (r: string): string => {
    const known = keyOfRoot.get(r);
    if (known) return known;
    const k = owner.get(r) ?? [...(members.get(r) ?? [r])].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))[0];
    keyOfRoot.set(r, k);
    return k;
  };
  const groupKeys = new Set<string>();
  const out = new Map<string, string>();
  const bySeason = new Map<number, ManagerEntry[]>();
  for (const e of entries) bySeason.set(e.season, [...(bySeason.get(e.season) ?? []), e]);
  const resolved: { e: ManagerEntry; key: string }[] = [];
  for (const [, list] of bySeason) {
    const ordered = [...list.filter((e) => currentIds.has(e.key)), ...list.filter((e) => !currentIds.has(e.key))];
    const taken = new Set<string>();
    for (const e of ordered) {
      const k = rootKey(find(tokenFor(e)));
      if (!taken.has(k)) { taken.add(k); groupKeys.add(k); resolved.push({ e, key: k }); continue; }
      resolved.push({ e, key: "" });
    }
  }
  // A team that lost its manager to another team that season keeps its own key, unless a manager's row already has it.
  for (const r of resolved) {
    if (!r.key) r.key = groupKeys.has(r.e.key) ? `${r.e.key}@${r.e.season}` : r.e.key;
    out.set(`${r.e.season}|${r.e.key}`, r.key);
  }
  const latest: Record<string, string> = {};
  for (const r of [...resolved].sort((a, b) => a.e.season - b.e.season)) latest[r.e.key] = r.key;
  return { keyOf: (season, key) => out.get(`${season}|${key}`) ?? key, latest };
}

/** An edit's token in managerGroups: a typed name as its nickname token, else the manager key it names. */
function editToken(edit: string | undefined): string | null {
  if (!edit) return null;
  if (edit.startsWith(NAMED_MANAGER)) { const nick = cleanNick(edit.slice(NAMED_MANAGER.length)); return nick ? aliasKey({ manager: nick, name: "" }) : null; }
  return edit;
}

/** A season line's manager name: the archive's, or with a correction the typed name (null for a manager key, whose
 *  row names them). */
function managerShown(edit: string | undefined, line: ArchiveLine | null | undefined): string | null {
  if (edit) return edit.startsWith(NAMED_MANAGER) ? cleanNick(edit.slice(NAMED_MANAGER.length)) ?? null : null;
  return managerNameOf(line?.manager);
}

/** One key's seasons while the history builds: its season lines, runner-up count and, by season, whether it made the
 *  playoffs (null when that season's field is unknown). */
interface Acc { key: string; lines: FranchiseSeasonLine[]; runnerUp: number; made: (boolean | null)[] }

/** Each season's teams by franchise key (its lines' keys, and award holders without a line), then who managed each
 *  (managerGroups, with the commissioner's corrections). */
function seasonTeams(input: FranchiseHistoryInput, seasons: readonly FranchiseSeasonInput[]) {
  const { current, aliases } = input;
  const prepared = seasons.map((s) => {
    const keys = seasonKeys(s.archive.standings, current, aliases);
    const held = seasonAwardKeys(s.archive, current, aliases);
    const inSeason = Array.from(new Set([...keys.lineKeys.filter((k): k is string => !!k), ...held.map((a) => a.key)]));
    return { s, keys, held, inSeason };
  });
  const groups = managerGroups(prepared.flatMap(({ s, keys, inSeason }) => inSeason.map((key) => ({ season: s.season, key, line: keys.lines[keys.lineKeys.indexOf(key)] ?? null }))), current, aliases, input.managers ?? {});
  return { prepared, groups };
}

/**
 * The Teams view from the completed seasons. Per season: the lines and keys (seasonKeys, aliases included), whether the
 * season counts toward records (seasonH2H), places (seasonPlaces), awards (seasonAwardKeys), who made the playoffs
 * (the title bracket of finals that say which games were title games, else the Season Viewer's own entrants,
 * bracketEntrants, when the season has playoff games or seeds, else unknown), each team's result chip, and its games
 * with franchise keys. Titles come from titleCounts, never recounted.
 */
export function franchiseHistoryOf(input: FranchiseHistoryInput): FranchiseHistory {
  const { current, aliases, playoffTeams } = input;
  const currentName = new Map(current.map((f) => [String(f.id), f.name] as [string, string]));
  const seasons = [...input.seasons].sort((a, b) => a.season - b.season);
  const acc = new Map<string, Acc>();
  const accOf = (key: string) => { const a = acc.get(key) ?? { key, lines: [], runnerUp: 0, made: [] }; acc.set(key, a); return a; };
  const finals: PairFinal[] = [];
  const names: Record<string, string> = {};
  const coverage: TeamsCoverage = { seasons: seasons.length, first: seasons[0]?.season ?? null, last: seasons[seasons.length - 1]?.season ?? null, recordSeasons: 0, placedSeasons: 0, playoffSeasons: 0 };

  const { prepared, groups } = seasonTeams(input, seasons);
  const edits = input.managers ?? {};

  for (const { s, keys, held, inSeason } of prepared) {
    const who = (key: string) => groups.keyOf(s.season, key);
    const awards = s.archive.awards ?? {};
    const lineKeyOf = (line: ArchiveLine | null | undefined): string | null => (line ? keys.lineKeys[keys.lines.indexOf(line)] ?? null : null);
    const holds = (id: string | null | undefined, name: string | null | undefined) => awardKeyOf(keys, id, name, current, aliases);

    // Each final side id as a franchise key: a provider team key through its standings row to its line, else the line
    // with the name the import gave it, else the id itself; any other id through the line that carries it.
    const rowByTeamKey = new Map((s.standings?.rows ?? []).map((r) => [r.teamKey, r] as [string, HistoryStandingRow]));
    const finalKey = (id: string): string => {
      const teamKey = importedTeamKeyOf(id);
      if (teamKey != null) {
        const row = rowByTeamKey.get(teamKey);
        const viaRow = row ? lineKeyOf(awardLine(keys.lines, row.franchiseId, row.name)) : null;
        if (viaRow) return viaRow;
        const name = s.unlinked.get(id);
        const viaName = name != null ? lineKeyOf(awardLine(keys.lines, null, name)) : null;
        if (viaName) return viaName;
        names[id] = name ?? "Team";
        return id;
      }
      return lineKeyOf(keys.lines.find((l) => l.franchiseId && String(l.franchiseId) === id)) ?? franchiseKey({ franchiseId: id }, current, aliases) ?? id;
    };
    for (const f of s.finals) {
      if (!f.franchiseB || !f.result || f.result.kind === "bye") continue;
      finals.push({ franchiseA: who(finalKey(f.franchiseA)), franchiseB: who(finalKey(f.franchiseB)), week: Number(f.week), season: s.season, playoff: titleBracketGame(f), result: slimResult(f.result) });
    }

    // Who made the playoffs, as keys; null when unknown.
    const playoffGames = s.finals.filter((f) => f.playoffRound != null);
    const rows = s.standings?.rows ?? standingsFromArchive(keys.lines, awards)?.rows ?? [];
    const seeded = rows.filter((r) => r.playoffSeed != null && r.playoffSeed > 0).length;
    let made: Set<string> | null = null;
    if (playoffGames.length && (s.finalsFrom === "own" || playoffGames.every((f) => f.gameFlag))) made = new Set(playoffFieldOf(s.finals).map(finalKey));
    else if (playoffGames.length || seeded >= 2) {
      const entrants = new Set(bracketEntrants(rows, playoffTeams, null).teams);
      made = new Set(rows.filter((r) => entrants.has(r.teamKey)).map((r) => lineKeyOf(awardLine(keys.lines, r.franchiseId, r.name))).filter((k): k is string => !!k));
    }

    const h2h = seasonH2H(s, keys.lines);
    const places = seasonPlaces(s.archive, current, aliases);
    const champion = holds(awards.champion, awards.championName);
    const runnerUp = holds(awards.runnerUp, awards.runnerUpName);
    const toiletBowl = holds(awards.toiletBowlLoser, awards.toiletBowlLoserName);
    const placed = new Map<string, number>();
    for (const p of Array.isArray(awards.places) ? awards.places : []) {
      const n = Number(p.place), k = Number.isInteger(n) && n >= 3 ? holds(p.franchiseId, p.name) : null;
      if (k && !placed.has(k)) placed.set(k, n);
    }
    const awardName = (key: string) => { const a = held.find((x) => x.key === key)?.award; return a ? awards[`${a}Name`] : null; };

    let counted = false;
    for (const key of inSeason) {
      const line = keys.lines[keys.lineKeys.indexOf(key)];
      const parsed = line ? parseArchiveLine(line.line) : null;
      const record = h2h === true && parsed?.kind === "record" && parsed.wins + parsed.losses + parsed.ties > 0 ? { w: parsed.wins, l: parsed.losses, t: parsed.ties } : null;
      if (record) counted = true;
      const text = String(line?.line ?? "").trim();
      const a = accOf(who(key));
      const madeIt = made ? made.has(key) : null;
      a.made.push(madeIt);
      a.lines.push({
        season: s.season, name: String(line?.name ?? awardName(key) ?? "Team").trim() || "Team",
        manager: managerShown(edits[managerEditKey(s.season, key)], line),
        place: places.get(key) ?? null, teams: keys.lines.length, h2h, record, line: !record && text ? text : null,
        result: seasonResultText({ champion: key === champion, runnerUp: key === runnerUp, place: placed.get(key) ?? null, toiletBowl: key === toiletBowl, made: madeIt }),
        awards: held.filter((a) => a.key === key && (a.award === "bestRecord" || a.award === "mostPoints")).map((a) => a.award as SeasonAwardChip),
        source: s.source, opens: s.detail.length > 0, games: s.finals.length > 0,
      });
      if (key === runnerUp) a.runnerUp += 1;
    }
    if (counted) coverage.recordSeasons += 1;
    if (places.size) coverage.placedSeasons += 1;
    if (made) coverage.playoffSeasons += 1;
  }

  for (const f of current) accOf(String(f.id));
  const titleRows = titleCounts(seasons.map((s) => ({ season: s.season, standings: s.archive.standings, awards: s.archive.awards })), current, (id) => currentName.get(id), aliases);
  // titleCounts counts by franchise key; each title season goes to the manager who held that key that season.
  const titles: Record<string, number[]> = {};
  for (const t of titleRows) for (const season of t.seasons) { const k = groups.keyOf(season, t.key); titles[k] = [...(titles[k] ?? []), season].sort((x, y) => x - y); }
  const currentManager = new Map(current.map((f) => [String(f.id), String(f.manager ?? "").trim()] as [string, string]));
  const out: Record<string, FranchiseSeasonLine[]> = {};
  const rows: FranchiseRow[] = Array.from(acc.values()).map((a) => {
    const lines = [...a.lines].sort((x, y) => y.season - x.season);
    out[a.key] = lines;
    const franchiseId = currentName.has(a.key) ? a.key : null;
    const teamName = franchiseId ? currentName.get(franchiseId)! : lines[0]?.name ?? "Team";
    const nick = lines.map((l) => cleanNick(l.manager)).find((n): n is string => !!n);
    const name = (franchiseId ? managerNameOf(currentManager.get(franchiseId)) : null) || nick || teamName;
    const recorded = lines.filter((l) => l.record);
    const record = recorded.length ? recorded.reduce<WLT>((t, l) => ({ w: t.w + l.record!.w, l: t.l + l.record!.l, t: t.t + l.record!.t }), { w: 0, l: 0, t: 0 }) : null;
    const placedLines = lines.filter((l) => l.place != null);
    const best = placedLines.length ? Math.min(...placedLines.map((l) => l.place!)) : null;
    return {
      key: a.key, franchiseId, name, teamName, teamNames: lines.map((l) => ({ season: l.season, name: l.name })), seasons: lines.length, first: lines.length ? lines[lines.length - 1].season : null, last: lines[0]?.season ?? null,
      record, recordSeasons: recorded.length, pct: pctOf(record),
      titles: titles[a.key]?.length ?? 0, runnerUp: a.runnerUp,
      playoffs: a.made.filter((m) => m === true).length, playoffSeasons: a.made.filter((m) => m != null).length,
      best, bestCount: best == null ? 0 : placedLines.filter((l) => l.place === best).length,
      avg: placedLines.length ? Math.round((placedLines.reduce((t, l) => t + l.place!, 0) / placedLines.length) * 10) / 10 : null,
      placedSeasons: placedLines.length,
      finishes: placedLines.map((l) => ({ season: l.season, place: l.place! })),
    };
  });
  return {
    teams: [...sortFranchises(rows.filter((r) => r.franchiseId), DEFAULT_FRANCHISE_SORT), ...sortFranchises(rows.filter((r) => !r.franchiseId), DEFAULT_FRANCHISE_SORT)],
    seasons: out, titles, finals, names, coverage, latest: groups.latest,
  };
}

// ---- History corrections, pure. ----

/** One team in one season as the corrections list shows it: who the history says ran it, and the saved edit. */
export interface CorrectionTeam {
  /** The team's franchise key that season (seasonKeys): the edit's key with the season. */
  key: string;
  name: string;
  /** The manager's key and name (managerGroups, edits included). */
  managerKey: string;
  manager: string;
  /** The saved edit's value; null when the import's manager stands. */
  edit: string | null;
}
export interface CorrectionSeason { season: number; skipped: boolean; teams: CorrectionTeam[] }
export interface HistoryCorrections {
  /** Every archived season, newest first, left-out ones included so they can be brought back. */
  seasons: CorrectionSeason[];
  /** Every manager the history knows, A to Z: what an edit can name. */
  managers: { key: string; name: string; teamName: string }[];
}

/**
 * The commissioner's corrections list: every archived season's teams with the manager the history gives each (the
 * Teams view's own managerGroups and row names, so the list and the view agree), the saved edits, and which seasons
 * are left out. `input` holds every season, the left-out ones too.
 */
export function historyCorrectionsOf(input: FranchiseHistoryInput, skip: readonly number[]): HistoryCorrections {
  const history = franchiseHistoryOf(input);
  const rowName = new Map(history.teams.map((r) => [r.key, r.name] as [string, string]));
  const edits = input.managers ?? {};
  const seasons = [...input.seasons].sort((a, b) => a.season - b.season);
  const { prepared, groups } = seasonTeams(input, seasons);
  const skipped = new Set(skip);
  return {
    seasons: prepared.map(({ s, keys, inSeason }) => ({
      season: s.season,
      skipped: skipped.has(s.season),
      teams: inSeason.map((key) => {
        const line = keys.lines[keys.lineKeys.indexOf(key)] ?? null;
        const managerKey = groups.keyOf(s.season, key);
        return { key, name: String(line?.name ?? "Team").trim() || "Team", managerKey, manager: rowName.get(managerKey) ?? managerKey, edit: edits[managerEditKey(s.season, key)] ?? null };
      }),
    })).reverse(),
    managers: history.teams.filter((r) => !r.key.includes("@")).map((r) => ({ key: r.key, name: r.name, teamName: r.teamName })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** All-Time Standings and the Franchise Card's sortable columns. */
export type FranchiseSortKey = "manager" | "seasons" | "record" | "pct" | "titles" | "runnerUp" | "playoffs" | "best" | "avg";
export interface FranchiseSort { key: FranchiseSortKey; dir: "asc" | "desc" }
export const DEFAULT_FRANCHISE_SORT: FranchiseSort = { key: "titles", dir: "desc" };

/** A column's direction on its first tap: names A to Z, finishes best (lowest) first, every count most first. */
export function franchiseSortDir(key: FranchiseSortKey): "asc" | "desc" {
  return key === "manager" || key === "best" || key === "avg" ? "asc" : "desc";
}

/** A row's value in a numeric column; null when it has none (no record, no known place). */
function sortValue(r: FranchiseRow, key: Exclude<FranchiseSortKey, "manager" | "record">): number | null {
  if (key === "pct") return r.record ? wltPct(r.record) : null;
  return r[key];
}

/** Nulls last either way; otherwise the direction's order. */
const byNullable = (x: number | null, y: number | null, dir: "asc" | "desc"): number => {
  if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;
  return dir === "asc" ? x - y : y - x;
};

/** The tie order: titles, then Win Pct, then best finish, then name. */
const tieOrder = (x: FranchiseRow, y: FranchiseRow): number =>
  y.titles - x.titles || byNullable(sortValue(x, "pct"), sortValue(y, "pct"), "desc") || byNullable(x.best, y.best, "asc") || x.name.localeCompare(y.name);

/**
 * Rows in a sort. A row with no value in the column (no record, no known place) goes last either way. Ties fall to
 * titles, then Win Pct (wltPct), then best finish, then name. "record" sorts by wins, then fewer losses.
 */
export function sortFranchises(rows: readonly FranchiseRow[], sort: FranchiseSort): FranchiseRow[] {
  const sign = sort.dir === "asc" ? 1 : -1;
  const cmp = (x: FranchiseRow, y: FranchiseRow): number => {
    if (sort.key === "manager") return sign * x.name.localeCompare(y.name) || tieOrder(x, y);
    if (sort.key === "record") {
      if (!x.record || !y.record) return !x.record && !y.record ? tieOrder(x, y) : !x.record ? 1 : -1;
      return sign * (x.record.w - y.record.w || y.record.l - x.record.l) || tieOrder(x, y);
    }
    return byNullable(sortValue(x, sort.key), sortValue(y, sort.key), sort.dir) || tieOrder(x, y);
  };
  return [...rows].sort(cmp);
}

/** The rows with the viewer's franchise moved first (the phone's All-Time Standings); unchanged without one or when it
 *  has no row. */
export function pinFranchise(rows: readonly FranchiseRow[], franchiseId: string | null): FranchiseRow[] {
  const mine = franchiseId ? rows.find((r) => r.franchiseId === franchiseId) : undefined;
  return mine ? [mine, ...rows.filter((r) => r !== mine)] : [...rows];
}

/** The Teams view's coverage line (sentence case); null with no season. */
export function franchiseCoverageText(c: TeamsCoverage): string | null {
  if (!c.seasons) return null;
  const parts = [c.seasons === 1 ? `1 season in the books, ${c.first}.` : `${c.seasons} seasons in the books, ${c.first} to ${c.last}.`];
  if (c.recordSeasons < c.seasons) parts.push(c.recordSeasons > 0 ? `Record and Win Pct count the ${c.recordSeasons} played head to head.` : "No season was played head to head, so there are no records.");
  if (c.playoffSeasons < c.seasons) parts.push(`Playoffs are known for ${c.playoffSeasons} of ${c.seasons}.`);
  if (c.placedSeasons < c.seasons) parts.push(`Finishes are known for ${c.placedSeasons} of ${c.seasons}.`);
  parts.push(SEASON_FINISH_NOTE, "This season counts once the league rolls over.");
  return parts.join(" ");
}

/** The Franchise Card's note on what its totals count (sentence case); null when every season counts for all. */
export function franchiseNote(r: FranchiseRow): string | null {
  const parts: string[] = [];
  if (r.recordSeasons > 0 && r.recordSeasons < r.seasons) parts.push(`Record and Win Pct count its ${plural(r.recordSeasons, "head-to-head season")}.`);
  if (r.playoffSeasons < r.seasons) parts.push(`Playoffs are known for ${r.playoffSeasons} of its ${plural(r.seasons, "season")}.`);
  return parts.length ? parts.join(" ") : null;
}

/** "8 seasons, 2018 to 2025." / "1 season, 2025." / "No seasons in the books yet." */
export function franchiseSpanText(r: Pick<FranchiseRow, "seasons" | "first" | "last">): string {
  if (!r.seasons) return "No seasons in the books yet.";
  return r.seasons === 1 ? `1 season, ${r.first}.` : `${r.seasons} seasons, ${r.first} to ${r.last}.`;
}

/** A manager's team names for the info card: each run of back-to-back seasons under one name, newest first ("2023 to
 *  2025", "2021"), led by "Now" with today's team when the manager runs one under a name no season shows first. */
export function teamNameRuns(r: Pick<FranchiseRow, "franchiseId" | "teamName" | "teamNames">): { seasons: string; name: string }[] {
  const runs: { first: number; last: number; name: string }[] = [];
  for (const l of [...r.teamNames].sort((a, b) => b.season - a.season)) {
    const run = runs[runs.length - 1];
    if (run && run.name === l.name && run.first - 1 === l.season) run.first = l.season;
    else runs.push({ first: l.season, last: l.season, name: l.name });
  }
  const out = runs.map((x) => ({ seasons: x.first === x.last ? String(x.first) : `${x.first} to ${x.last}`, name: x.name }));
  return r.franchiseId && r.teamName !== runs[0]?.name ? [{ seasons: "Now", name: r.teamName }, ...out] : out;
}

/** One meeting: "2024, Week 22: W", or "2024, Week 23, playoffs: L". */
export function meetingText(m: PairMeeting): string {
  return `${m.season != null ? `${m.season}, ` : ""}Week ${m.week}${m.playoff ? ", playoffs" : ""}: ${m.result}`;
}

/** A wins-losses-ties line for the Teams views ("10-12", "9-8-1", recordLine's rule); "-" with no game. */
export function wltText(r: WLT | null | undefined): string {
  return r && r.w + r.l + r.t > 0 ? recordLine(r.w, r.l, r.t) : "-";
}

/** A season's finish on the Franchise Card: "3rd of 12"; "-" with no known place. */
export function seasonFinishText(l: Pick<FranchiseSeasonLine, "place" | "teams">): string {
  return l.place != null ? `${ordinal(l.place)} of ${l.teams}` : "-";
}

/** The Franchise Card's note while this season's title is decided but not yet in the books: the card's totals count
 *  completed seasons, and the share card's headline already counts it (trophyCase). */
export function currentTitleNote(season: number): string {
  return `The ${season} title counts here once the league rolls over. The share card counts it now.`;
}

/** "No weekly games are stored for 2019 and 2020."; null with none. */
export function headToHeadNote(seasons: readonly number[]): string | null {
  return seasons.length ? `No weekly games are stored for ${andList(seasons.map(String))}.` : null;
}

/** A team key from the link or the route: trimmed, 1 to 200 characters; null otherwise. */
export function teamKeyOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim();
  return key.length >= 1 && key.length <= 200 ? key : null;
}

/** The Teams view's list: current franchises and teams that left apart, with the coverage. */
export function teamsList(h: FranchiseHistory, on: boolean): TeamsListResponse {
  return { on, teams: h.teams.filter((t) => t.franchiseId), former: h.teams.filter((t) => !t.franchiseId), coverage: h.coverage };
}

/** The row a card key opens: a manager's key, or a franchise key from a link made before Oct 15 2026 (its manager in
 *  the newest season it played); null for a key no manager has. */
export function cardKeyOf(h: Pick<FranchiseHistory, "teams" | "latest">, key: string): string | null {
  if (h.teams.some((t) => t.key === key)) return key;
  const to = h.latest[key];
  return to && h.teams.some((t) => t.key === to) ? to : null;
}

/** One manager's Franchise Card; null for a key no manager has (cardKeyOf). Rivals come from pairRecords over the
 *  history's games. */
export function franchiseCard(h: FranchiseHistory, raw: string): FranchiseCardResponse | null {
  const key = cardKeyOf(h, raw);
  const team = key ? h.teams.find((t) => t.key === key) : undefined;
  if (!key || !team) return null;
  const rowOf = new Map(h.teams.map((t) => [t.key, t] as [string, FranchiseRow]));
  const seasons = h.seasons[key] ?? [];
  const totals = pairTotals(h.finals, key);
  const rivals: RivalLine[] = pairRecords(h.finals, key, null, (opp) => rowOf.get(opp)?.name ?? h.names[opp] ?? "Team").map((r) => {
    const row = rowOf.get(r.opp);
    return { key: r.opp, franchiseId: row?.franchiseId ?? null, name: r.name, card: !!row, record: r.all, pct: pctOf(r.all), playoff: r.playoff, last: r.last, meetings: [...r.meetings].reverse(), totals: totals.get(r.opp) };
  });
  return {
    team, titleSeasons: [...(h.titles[key] ?? [])].sort((a, b) => b - a), seasons, rivals,
    noGames: seasons.filter((l) => l.h2h === true && !l.games).map((l) => l.season).sort((a, b) => a - b),
  };
}

/** The last place on Finish Dots' line: the lowest finish of any row, so every team's dots share one scale; null when
 *  no finish is known. */
export function finishScale(rows: readonly FranchiseRow[]): number | null {
  const last = Math.max(0, ...rows.flatMap((r) => (r.finishes ?? []).map((f) => f.place)));
  return last > 0 ? last : null;
}

/** One of the Franchise Card's Trophy Counts: what was won, and the years, newest first. */
export interface TrophyCount { key: "titles" | "runnerUp" | "third"; label: string; years: number[] }

/** Titles, runner-up seasons and third places in the books, each with its years. */
export function trophyCounts(c: Pick<FranchiseCardResponse, "titleSeasons" | "seasons">): TrophyCount[] {
  const years = (won: (l: FranchiseSeasonLine) => boolean) => c.seasons.filter(won).map((l) => l.season).sort((a, b) => b - a);
  return [
    { key: "titles", label: "Titles", years: [...c.titleSeasons].sort((a, b) => b - a) },
    { key: "runnerUp", label: "Runner-Up", years: years((l) => l.result === SEASON_RESULT_LABEL.runnerUp) },
    { key: "third", label: "Third Place", years: years((l) => l.place === 3) },
  ];
}

/** A rival's lead or deficit for Ahead or Behind: categories (or points) won less lost, to the tenth; the games won less
 *  lost when no totals came with the card. */
export function rivalMargin(r: Pick<RivalLine, "record" | "totals">): number {
  return r.totals ? Math.round((r.totals.mine - r.totals.theirs) * 10) / 10 : r.record.w - r.record.l;
}

/** The win pct against a rival over the categories played, else over the games. */
export const rivalPctText = (r: Pick<RivalLine, "pct" | "totals">): string => (r.totals?.kind === "categories" ? pctOf({ w: r.totals.mine, l: r.totals.theirs, t: r.totals.ties }) : r.pct);

/** A season's result, with a third place in the standings named where nothing else is known of the season's end. */
export const seasonResultOf = (l: Pick<FranchiseSeasonLine, "result" | "place">): string | null => l.result ?? (l.place === 3 ? placeTitle(3) : null);

/** What a rival's scores add up to: "40-12-2" in categories (recordLine), "512.4-488.1" in points; null without totals. */
export function rivalTotalsText(r: Pick<RivalLine, "totals">): string | null {
  const t = r.totals;
  return !t ? null : t.kind === "points" ? `${t.mine.toFixed(1)}-${t.theirs.toFixed(1)}` : recordLine(t.mine, t.theirs, t.ties);
}

/** One meeting's score, the card's side first: "15-1", or "102.0-98.5" in points. */
export function meetingScore(m: Pick<PairMeeting, "mine" | "theirs">): string {
  return Number.isInteger(m.mine) && Number.isInteger(m.theirs) ? `${m.mine}-${m.theirs}` : `${m.mine.toFixed(1)}-${m.theirs.toFixed(1)}`;
}
