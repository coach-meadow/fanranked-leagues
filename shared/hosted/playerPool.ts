/**
 * Player pools for hosted leagues:
 * AL-only, NL-only, or a custom set of MLB teams. Stored at settings.pool on
 * the hosted league (jsonb, no migration). Pure, shared by server and client.
 *
 * The team-to-league map is shared/constants/mlbLeagueOf.ts, the same one the
 * synced-league pool uses. MLB's last realignment moved Houston to
 * the AL in 2013; a future one is an edit to those two sets. The pool only
 * gates live moves (drafts, adds, claims), never stored results, so archives
 * are unaffected by a realignment.
 *
 * Team codes are stored the way players.team spells them (CWS, WAS, SD, SF,
 * TB, KC, ATH, ARI); every read canonicalizes, so a CHW or WSH from a provider
 * payload or the site's team filter lands on the right club.
 */
import { AL_TEAMS, NL_TEAMS, leagueOf } from "../constants/mlbLeagueOf";
import { sentenceCase } from "./titleCase";
import { BEFORE_SEASON_STATES } from "./draftHub";
import { fieldAt } from "./jsonRead";
import { daysBetween } from "./etTime";

export const POOL_MODES = ["all", "al", "nl", "custom"] as const;
export type PoolMode = (typeof POOL_MODES)[number];

export const CROSS_LEAGUE_RULES = ["keep", "grace", "immediate"] as const;
export type CrossLeagueRule = (typeof CROSS_LEAGUE_RULES)[number];

export interface PoolSettings {
  mode: PoolMode;
  /** Custom only: canonical MLB codes, 1 to 29. */
  teams?: string[];
  /** What happens to a rostered player who moves to a club outside the pool. */
  crossLeague: CrossLeagueRule;
  /** Days a `grace` league gives before the roster is illegal. */
  graceDays: number;
}

export const DEFAULT_POOL: PoolSettings = { mode: "all", crossLeague: "keep", graceDays: 14 };
/** Most grace days a player who leaves the pool may stay on a roster. */
export const POOL_GRACE_DAYS_MAX = 60;

export const POOL_MODE_LABELS: Record<PoolMode, string> = {
  all: "All of MLB",
  al: "AL Only",
  nl: "NL Only",
  custom: "Custom Teams",
};

export const POOL_MODE_DESC: Record<PoolMode, string> = {
  all: "Every player on every club. The standard.",
  al: "The fifteen American League clubs. Half the pool, so every pick counts.",
  nl: "The fifteen National League clubs.",
  custom: "Pick the clubs yourself: one division, one league minus a team, anything.",
};

export const CROSS_LEAGUE_LABELS: Record<CrossLeagueRule, string> = {
  keep: "Stays on the roster until dropped",
  grace: "Grace period, then he must be dropped",
  immediate: "Must be dropped at once",
};

/** Canonical (players.team) spelling of every club, in AL East, Central, West, then NL order. */
export const MLB_CLUBS: readonly string[] = [
  "BAL", "BOS", "NYY", "TB", "TOR",
  "CWS", "CLE", "DET", "KC", "MIN",
  "ATH", "HOU", "LAA", "SEA", "TEX",
  "ATL", "MIA", "NYM", "PHI", "WAS",
  "CHC", "CIN", "MIL", "PIT", "STL",
  "ARI", "COL", "LAD", "SD", "SF",
];

const ALIASES: Record<string, string> = {
  CHW: "CWS", CHA: "CWS", WSH: "WAS", WSN: "WAS", SDP: "SD", SFG: "SF", TBR: "TB", TBD: "TB", KCR: "KC",
  OAK: "ATH", SAC: "ATH", AZ: "ARI", ANA: "LAA", LA: "LAD", FLA: "MIA",
};
const CLUB_SET = new Set(MLB_CLUBS);

/** The canonical code for any spelling of a club, or null for a free agent, a blank, or an unknown code. */
export function canonicalMlbTeam(code: string | null | undefined): string | null {
  if (!code) return null;
  const up = String(code).trim().toUpperCase();
  const canon = ALIASES[up] ?? up;
  return CLUB_SET.has(canon) ? canon : null;
}

export const isPoolMode = (v: unknown): v is PoolMode => (POOL_MODES as readonly string[]).includes(String(v));
export const isCrossLeagueRule = (v: unknown): v is CrossLeagueRule => (CROSS_LEAGUE_RULES as readonly string[]).includes(String(v));

/** settings.pool with defaults filled and the custom list canonicalized and deduped. */
export function resolvePool(settings: unknown): PoolSettings {
  const p = (fieldAt(settings, "pool") ?? {}) as Record<string, unknown>;
  const mode: PoolMode = isPoolMode(p.mode) ? p.mode : "all";
  const out: PoolSettings = {
    mode,
    crossLeague: isCrossLeagueRule(p.crossLeague) ? p.crossLeague : DEFAULT_POOL.crossLeague,
    graceDays: Number.isInteger(Number(p.graceDays)) && Number(p.graceDays) >= 1 && Number(p.graceDays) <= POOL_GRACE_DAYS_MAX ? Number(p.graceDays) : DEFAULT_POOL.graceDays,
  };
  if (mode === "custom") {
    const teams = Array.from(new Set(((Array.isArray(p.teams) ? p.teams : []) as (string | null | undefined)[]).map(canonicalMlbTeam).filter((t): t is string => !!t)));
    // A custom pool with no valid teams, or with every team, is the whole league.
    if (teams.length === 0 || teams.length >= MLB_CLUBS.length) return { ...out, mode: "all" };
    out.teams = MLB_CLUBS.filter((c) => teams.includes(c));
  }
  return out;
}

/** Whether two pools hold different clubs: the mode or the custom list. The move rule and grace days are not clubs. */
export function poolClubsChanged(a: PoolSettings, b: PoolSettings): boolean {
  return a.mode !== b.mode || (a.teams ?? []).join(",") !== (b.teams ?? []).join(",");
}

/** Why the clubs cannot change now: a draft is starting, running or paused. */
export const POOL_LOCKED_BY_DRAFT = "The player pool cannot change while a draft is running or paused, because its picks come from the clubs it started with. Change the pool after the draft ends.";

/** The problem with a settings.pool patch, or null. */
export function validatePoolSettings(v: unknown): string | null {
  if (v == null || typeof v !== "object") return "pool must be an object";
  const p = v as Record<string, unknown>;
  if (p.mode != null && !isPoolMode(p.mode)) return "pool.mode must be all, al, nl or custom";
  if (p.teams != null) {
    // A patch that edits only the team list leaves mode out (the settings page sends changed keys only); the
    // settings writer checks the merged section is still a custom pool.
    if (p.mode != null && p.mode !== "custom") return "pool.teams goes with pool.mode custom";
    if (!Array.isArray(p.teams)) return "pool.teams must be a list of team codes";
    const canon = new Set<string>();
    for (const t of p.teams) {
      const c = canonicalMlbTeam(typeof t === "string" ? t : null);
      if (!c) return `unknown team ${String(t)}`;
      canon.add(c);
    }
    if (canon.size === 0) return "a custom pool needs at least one team";
    if (canon.size >= MLB_CLUBS.length) return "a custom pool with every team is All of MLB; choose that instead";
  } else if (p.mode === "custom") return "a custom pool needs pool.teams";
  if (p.crossLeague != null && !isCrossLeagueRule(p.crossLeague)) return "pool.crossLeague must be keep, grace or immediate";
  if (p.graceDays != null && !(Number.isInteger(p.graceDays) && (p.graceDays as number) >= 1 && (p.graceDays as number) <= POOL_GRACE_DAYS_MAX)) return `pool.graceDays must be 1 to ${POOL_GRACE_DAYS_MAX}`;
  if (p.copies != null && !(Number.isInteger(p.copies) && (p.copies as number) >= 1 && (p.copies as number) <= MAX_COPIES)) return `Copies of Each Player must be 1 to ${MAX_COPIES}`;
  return null;
}

// ── Copies of each player (Fantrax "players on multiple teams", Sep 26 2026) ──
// settings.pool.copies: how many teams may roster the same MLB player at once.
// 1 (the default) is the one-owner league every engine assumed before. A team
// never holds two copies of one player. Kept apart from resolvePool so the
// pool shape frozen into drafts does not change.

export const MAX_COPIES = 4;

/** Copies of Each Player changes only before the draft or in the offseason (the league states it may change in). */
export const COPIES_EDITABLE_STATES: ReadonlySet<string> = BEFORE_SEASON_STATES;
export const COPIES_STATE_LOCK = "Copies of Each Player can change only before the draft or in the offseason.";
/** Why Copies of Each Player cannot change in this league state, or null when it can. */
export const copiesStateLock = (state: string | null | undefined): string | null => (COPIES_EDITABLE_STATES.has(String(state)) ? null : COPIES_STATE_LOCK);

/** settings.pool.copies, 1 to MAX_COPIES; anything else is 1. */
export function resolveCopies(settings: unknown): number {
  const n = Number(fieldAt(settings, "pool", "copies"));
  return Number.isInteger(n) && n >= 1 && n <= MAX_COPIES ? n : 1;
}

/** Copies of Each Player as one sentence (the invite page's line and the Rules tab's row); one copy reads as the usual rule. */
export function copiesRuleText(copies: number): string {
  return copies > 1 ? `Up to ${copies} teams may roster the same player; a team holds him once` : "One team at a time may roster a player";
}

export type HoldState = "open" | "mine" | "full";

/**
 * Whether a team may take a player given the teams that already hold him:
 * "mine" when the team already has him, "full" when every copy is taken,
 * else "open". A null team only asks whether any copy is left.
 */
export function holdState(owners: readonly string[], franchiseId: string | null | undefined, copies: number): HoldState {
  if (franchiseId && owners.includes(franchiseId)) return "mine";
  return new Set(owners).size >= Math.max(1, copies) ? "full" : "open";
}

/** The refusal for a team that cannot take a player, or null. */
export function holdProblemMessage(state: HoldState, name?: string | null, copies = 1): string | null {
  const who = name || "That player";
  if (state === "mine") return `${who} is already on your roster.`;
  if (state === "full") return copies > 1 ? `Every copy of ${who} is taken (${copies} teams have him).` : `${who} is already on a roster in this league.`;
  return null;
}

/**
 * Player ids a team cannot add, from the league's roster rows: every player
 * whose copies are all taken, plus the team's own players. With one copy this
 * is every rostered player, exactly the list the boards used before.
 */
export function unavailableIds(rows: readonly { playerId: string; franchiseId: string }[], franchiseId: string | null | undefined, copies: number): string[] {
  if (copies <= 1) return Array.from(new Set(rows.map((r) => r.playerId)));
  const owners = new Map<string, string[]>();
  // A team holds one copy at most: a pick that is also on its roster (rosters fill pick by pick, Dec 11 2026) counts once.
  for (const r of rows) { const l = owners.get(r.playerId) ?? []; if (!l.includes(r.franchiseId)) l.push(r.franchiseId); owners.set(r.playerId, l); }
  const out: string[] = [];
  for (const [pid, list] of Array.from(owners)) if (holdState(list, franchiseId, copies) !== "open") out.push(pid);
  return out;
}

/** Choices for the "Copies of Each Player" setting; 1 is the standard one-owner league. */
export const COPIES_CHOICES: readonly { value: number; label: string }[] = [
  { value: 1, label: "1, the standard" },
  { value: 2, label: "2 teams can roster him" },
  { value: 3, label: "3 teams can roster him" },
  { value: 4, label: "4 teams can roster him" },
];

/**
 * The Copies of Each Player choices to offer (W031): every choice once the server can hold more than one copy
 * (`ready`, migration 0090 in), else only 1, plus the current value when it is already above 1 so a league or a
 * resumed setup that holds it still shows what it has.
 */
export function copiesChoicesFor(ready: boolean, current: number): readonly { value: number; label: string }[] {
  if (ready) return COPIES_CHOICES;
  return COPIES_CHOICES.filter((c) => c.value === 1 || c.value === current);
}

/** Which draft a pool-fill check words its sentence for: a season-long league's, Long Ball's or a Playoff Draft's. */
export type PoolFillKind = "season" | "long_ball" | "playoff_draft";

/**
 * The one "the pool must fill every pick" rule: null when `players` (times the copies a league allows of each) cover
 * every team's every round, else the kind's sentence. Long Ball and the Playoff Draft keep their own words.
 */
export function poolFillProblem({ players, teams, rounds, copies = 1, kind = "season" }: { players: number; teams: number; rounds: number; copies?: number; kind?: PoolFillKind }): string | null {
  if (players * copies >= teams * rounds) return null;
  if (kind === "long_ball") return `Only ${players} hitters in the pool for ${teams} teams and ${rounds} rounds; lower the rounds.`;
  if (kind === "playoff_draft") return `Only ${players} players on those teams; lower the rounds or add teams.`;
  return `Only ${players} players in the player pool${copies > 1 ? ` (${copies} copies of each)` : ""} for ${teams} teams and ${rounds} rounds. Add clubs to the pool or lower the rounds.`;
}

/** An estimate: each club's 40-man roster. The wizard has no board, so Create checks the real count. */
export const POOL_PLAYERS_PER_CLUB_ESTIMATE = 40;

/**
 * Whether a restricted pool may be too small for teams x rounds picks, by POOL_PLAYERS_PER_CLUB_ESTIMATE players a
 * club (times the copies a league allows of each). All of MLB never runs short.
 */
export function poolMayRunShort(pool: PoolSettings, teams: number, rounds: number, copies = 1): boolean {
  const clubs = poolTeams(pool);
  return !!clubs && clubs.length * POOL_PLAYERS_PER_CLUB_ESTIMATE * copies < teams * rounds;
}

/** The clubs in the pool, or null when the pool is all of MLB. */
export function poolTeams(pool: PoolSettings): string[] | null {
  if (pool.mode === "all") return null;
  if (pool.mode === "al") return MLB_CLUBS.filter((c) => AL_TEAMS.has(c));
  if (pool.mode === "nl") return MLB_CLUBS.filter((c) => NL_TEAMS.has(c));
  return [...(pool.teams ?? [])];
}

/**
 * Whether a player on `team` is inside the pool. An AL or NL pool excludes the
 * other league AND unsigned players ("FA", blank): they enter the pool once an
 * in-league club signs them, the same rule the synced-league pool uses. A
 * custom pool works the same way over its list. All of MLB takes everyone.
 */
export function teamInLeaguePool(team: string | null | undefined, pool: PoolSettings | null | undefined): boolean {
  if (!pool || pool.mode === "all") return true;
  if (pool.mode === "al") return leagueOf(team) === "AL";
  if (pool.mode === "nl") return leagueOf(team) === "NL";
  const c = canonicalMlbTeam(team);
  return !!c && (pool.teams ?? []).includes(c);
}

/** Players a commissioner moved in or out of the pool for one league (shared/hosted/commishOverrides.ts). */
export interface PoolMoves { in: ReadonlySet<string>; out: ReadonlySet<string> }

/** Whether a player is inside the pool: his club's answer, unless the commissioner moved him. */
export function playerInLeaguePool(p: { id: string; team?: string | null }, pool: PoolSettings | null | undefined, moves?: PoolMoves | null): boolean {
  if (moves?.out.has(p.id)) return false;
  if (moves?.in.has(p.id)) return true;
  return teamInLeaguePool(p.team, pool);
}

/** The option name as a value: "All of MLB", "AL only", "NL only", "Custom teams (5)". */
export function poolLabel(pool: PoolSettings): string {
  const name = sentenceCase(POOL_MODE_LABELS[pool.mode] ?? POOL_MODE_LABELS.all);
  return pool.mode === "custom" ? `${name} (${pool.teams?.length ?? 0})` : name;
}

/** The chip form: "AL only", "NL only", "5 teams"; null for all of MLB. */
export function poolShort(pool: PoolSettings): string | null {
  if (pool.mode === "al" || pool.mode === "nl") return sentenceCase(POOL_MODE_LABELS[pool.mode]);
  if (pool.mode === "custom") { const n = pool.teams?.length ?? 0; return `${n} team${n === 1 ? "" : "s"}`; }
  return null;
}

/**
 * The pool for the setup Review, every club named (W128): "American League clubs only", "3 MLB clubs: BOS, NYY, TB"
 * (in MLB_CLUBS order); null for all of MLB. The chips keep poolShort's short form.
 */
export function poolInWords(pool: PoolSettings): string | null {
  if (pool.mode === "al") return "American League clubs only";
  if (pool.mode === "nl") return "National League clubs only";
  if (pool.mode === "custom") {
    const picked = new Set((pool.teams ?? []).map((t) => canonicalMlbTeam(t)));
    const clubs = MLB_CLUBS.filter((c) => picked.has(c));
    return clubs.length ? `${clubs.length} MLB club${clubs.length === 1 ? "" : "s"}: ${clubs.join(", ")}` : "No MLB clubs picked";
  }
  return null;
}

/** "the American League", "the National League", "the league's 5 teams": for a sentence about the pool. */
export function poolPhrase(pool: PoolSettings): string {
  if (pool.mode === "al") return "the American League";
  if (pool.mode === "nl") return "the National League";
  if (pool.mode === "custom") { const n = pool.teams?.length ?? 0; return `the league's ${n} team${n === 1 ? "" : "s"}`; }
  return "all of MLB";
}

/** One sentence for the cross-league rule. */
export function crossLeagueSentence(pool: PoolSettings): string {
  if (pool.crossLeague === "immediate") return "A rostered player who moves outside the pool must be dropped at once.";
  if (pool.crossLeague === "grace") return `A rostered player who moves outside the pool has ${pool.graceDays} day${pool.graceDays === 1 ? "" : "s"} before he must be dropped.`;
  return "A rostered player who moves outside the pool stays until he is dropped.";
}

/** Players needed before an import infers a pool from the rosters. */
export const INFER_MIN_PLAYERS = 100;

/**
 * Import heuristic: when at least INFER_MIN_PLAYERS rostered players have a
 * known club and every one of them is in the same league, that league is the
 * pool. Anything less is null: a mixed league with a lean is still mixed.
 */
export function inferPoolFromTeams(teams: (string | null | undefined)[]): PoolMode | null {
  let al = 0, nl = 0;
  for (const t of teams) { const lg = leagueOf(t); if (lg === "AL") al++; else if (lg === "NL") nl++; }
  if (al + nl < INFER_MIN_PLAYERS) return null;
  if (al > 0 && nl === 0) return "al";
  if (nl > 0 && al === 0) return "nl";
  return null;
}

export interface CrossLeagueState {
  /** "ok" (legal, nothing to say), "warn" (grace running), "block" (illegal until dropped). */
  level: "ok" | "warn" | "block";
  /** Days of grace left, when a grace period is running. */
  daysLeft: number | null;
}

/** The legality of a rostered player first seen outside the pool on `exitDay`, as of `today`. */
export function crossLeagueState(pool: PoolSettings, exitDay: string, today: string): CrossLeagueState {
  if (pool.crossLeague === "keep") return { level: "ok", daysLeft: null };
  if (pool.crossLeague === "immediate") return { level: "block", daysLeft: 0 };
  const left = pool.graceDays - daysBetween(exitDay, today);
  return left > 0 ? { level: "warn", daysLeft: left } : { level: "block", daysLeft: 0 };
}

/** The line a refused add or claim shows: "Jose Altuve plays for HOU, outside this league's NL-only pool." */
export function outsidePoolMessage(name: string | null | undefined, team: string | null | undefined, pool: PoolSettings): string {
  const who = name || "That player";
  const club = canonicalMlbTeam(team);
  const where = club ? `plays for ${club}` : "is not on a club";
  const which = pool.mode === "custom" ? "this league's pool" : `this league's ${poolShort(pool) ?? "pool"} pool`;
  return `${who} ${where}, outside ${which}.`;
}
