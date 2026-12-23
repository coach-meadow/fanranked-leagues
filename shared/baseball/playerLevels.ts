/**
 * Where a player plays, as `players.level` stores it, and which list made his row (`players.roster_source`).
 *
 * MLB and the affiliate levels come from the nightly roster sync (server/players/affiliateRosters.ts).
 * The deepest player pool a league can draw from. Pure; server and client read the same sets.
 */

/** The affiliate levels, highest first. */
export const MINORS_LEVELS = ["AAA", "AA", "A+", "A", "ROK"] as const;
/** Not yet signed by an MLB club: college and high school. */
export const AMATEUR_LEVELS = ["NCAA", "HS"] as const;
/** Under contract with a club overseas. */
export const OVERSEAS_LEVELS = ["NPB", "KBO", "CPBL"] as const;

export type MinorsLevel = (typeof MINORS_LEVELS)[number];
export type AmateurLevel = (typeof AMATEUR_LEVELS)[number];
export type OverseasLevel = (typeof OVERSEAS_LEVELS)[number];

const MINORS = new Set<string>(MINORS_LEVELS);
const AMATEUR = new Set<string>(AMATEUR_LEVELS);
const OVERSEAS = new Set<string>(OVERSEAS_LEVELS);

export const isMinorsLevel = (level: string | null | undefined): level is MinorsLevel => MINORS.has(String(level ?? ""));
export const isAmateurLevel = (level: string | null | undefined): level is AmateurLevel => AMATEUR.has(String(level ?? ""));
export const isOverseasLevel = (level: string | null | undefined): level is OverseasLevel => OVERSEAS.has(String(level ?? ""));
/** Outside affiliated baseball: no MLB club holds him yet. */
export const isOutsideLevel = (level: string | null | undefined): boolean => isAmateurLevel(level) || isOverseasLevel(level);

/** What a team pill says for an outside level when the school or club is not on file. */
export const OUTSIDE_LEVEL_LABELS: Record<AmateurLevel | OverseasLevel, string> = { NCAA: "College", HS: "High School", NPB: "Japan", KBO: "Korea", CPBL: "Taiwan" };

/**
 * Where a player outside affiliated baseball plays, for the spot that would otherwise read "FA": his school or
 * overseas club (`players.affiliation`) when it is on file, else the plain word for his level. Null for everyone
 * else (an MLB club's player, a minor leaguer, a free agent with no outside level), who keep their team code.
 * A row that carries a team code other than "FA" keeps it whatever its level says (a hand-made row the overseas
 * sync adopted keeps its team; a signing can reach `team` before the affiliate sync moves his level).
 * The one home of this rule: servers put the result on a row as `club`, and screens only print it.
 */
export function clubLabel(p: { level?: string | null; affiliation?: string | null; team?: string | null }): string | null {
  if (!isAmateurLevel(p.level) && !isOverseasLevel(p.level)) return null;
  const team = p.team?.trim().toUpperCase();
  if (team && team !== "FA") return null;
  return p.affiliation?.trim() || OUTSIDE_LEVEL_LABELS[p.level];
}

/** `players.roster_source` for a row a list sync made; a hand-made or ranked row has none. */
export const ROSTER_SOURCE = { milb: "milb_roster", amateur: "amateur_list", overseas: "overseas_list", former: "former_list" } as const;
/** The lists of players no MLB club holds: amateurs, overseas pros, and pros with no club (server/jobs/syncFormerPlayers.ts). */
export const OUTSIDE_SOURCES: readonly string[] = [ROSTER_SOURCE.amateur, ROSTER_SOURCE.overseas, ROSTER_SOURCE.former];
const LIST_SOURCES = new Set<string>(Object.values(ROSTER_SOURCE));
/** A row a list sync made. A same-name row made by hand, or one a ranking names, always comes first. */
export const isListMade = (rosterSource: string | null | undefined): boolean => LIST_SOURCES.has(String(rosterSource ?? ""));
/** A row one of the outside lists made, which the affiliate sync takes over the day a club signs him. */
export const isOutsideSource = (rosterSource: string | null | undefined): boolean => OUTSIDE_SOURCES.includes(String(rosterSource ?? ""));

/**
 * Which of two same-name rows a bare name means, higher first: a row made by hand or named by a ranking (2), a
 * minor leaguer the affiliate sync made (1), then a college, high school or overseas player (0). Every matcher that
 * resolves a name with nothing else to go on (league sync, ranking lists, page addresses) reads this, so adding
 * thousands of amateurs never takes a name away from a pro.
 */
export function namesakeStanding(p: { rosterSource?: string | null; level?: string | null }): 0 | 1 | 2 {
  if (isOutsideSource(p.rosterSource) || isOutsideLevel(p.level)) return 0;
  return isListMade(p.rosterSource) ? 1 : 2;
}
