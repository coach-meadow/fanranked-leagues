/** Where other sites' position lists meet our rules: each site's eligibility side by side, and their position codes in ours. Pure. */
import { BASEBALL_POSITION_CODES } from "../constants/sports";
import {
  type PositionGameRow, tally, get, type EligibilityInput, type ProfileKey, type EligibilityResult, PROFILE_KEYS,
  resolveEligibility, PROFILES, type DisplayPosition, sanitizeDisplayPositions, DISPLAY_POSITIONS,
  type PlatformEligibilityView,
} from "./positionEligibility";

/**
 * The one position to list a player at when his host shows no lineup. Of the positions he is eligible at, the one with the most
 * games in `season`: MLB games first, then minor-league games. SP counts starts, RP relief appearances and UTIL games
 * at DH. A tie keeps the earlier listed position, and a player with no games at any of them takes the first listed.
 * Null for an empty list. Pure.
 */
export function mostPlayedEligible(eligible: readonly string[], games: readonly PositionGameRow[], season: number): string | null {
  if (eligible.length === 0) return null;
  const inSeason = games.filter((g) => g.season === season);
  for (const mlb of [true, false]) {
    const m = tally(inSeason.filter((g) => (g.level === "MLB") === mlb));
    const pitching = get(m, "P");
    const gamesAt = (pos: string) => pos === "SP" ? pitching.gs : pos === "RP" ? pitching.relief : pos === "UTIL" ? get(m, "DH").g : get(m, pos).g;
    let best: string | null = null, bestG = 0;
    for (const pos of eligible) {
      const g = gamesAt(pos);
      if (g > bestG) { best = pos; bestG = g; }
    }
    if (best) return best;
  }
  return eligible[0];
}

/** Every profile at once. */
export function resolveAllProfiles(input: EligibilityInput): Record<ProfileKey, EligibilityResult> {
  const out = {} as Record<ProfileKey, EligibilityResult>;
  for (const key of PROFILE_KEYS) out[key] = resolveEligibility(input, PROFILES[key]);
  return out;
}

/**
 * A platform's roster position string ("2B,SS,Util", "LF,CF,RF", "SS,INF")
 * as a comparable set: LF/CF/RF -> OF; UT/UTIL/MI/CI/IF/INF/P and any other
 * slot or custom code dropped. Sorted.
 */
export function normalizePlatformPositions(raw: string | null | undefined): DisplayPosition[] {
  const parts = String(raw ?? "").split(/[,/\s]+/).filter(Boolean);
  return sanitizeDisplayPositions(parts).sort((a, b) => DISPLAY_POSITIONS.indexOf(a) - DISPLAY_POSITIONS.indexOf(b));
}

/** The platforms the player page lists, in display order, with their labels. */
export const PLATFORM_DISPLAY: readonly { profile: Exclude<ProfileKey, "standard">; label: string }[] = [
  { profile: "espn", label: "ESPN" },
  { profile: "yahoo", label: "Yahoo" },
  { profile: "cbs", label: "CBS" },
  { profile: "fantrax", label: "Fantrax" },
  { profile: "nfbc", label: "NFBC" },
  { profile: "ottoneu", label: "Ottoneu" },
];

/**
 * One player's player_position_eligibility rows (one season) -> the player
 * page's Platform Eligibility line. Null when there is no standard row or no
 * platform row. Positions keep the engine's order (primary first).
 */
export function platformEligibilityView(
  season: number,
  rows: readonly { profile: string; positions: readonly string[] }[],
): PlatformEligibilityView | null {
  const byProfile = new Map(rows.map((r) => [r.profile, [...r.positions]]));
  const standard = byProfile.get("standard");
  if (!standard || standard.length === 0) return null;
  const platforms = PLATFORM_DISPLAY
    .filter((p) => (byProfile.get(p.profile)?.length ?? 0) > 0)
    .map((p) => ({ profile: p.profile, label: p.label, positions: byProfile.get(p.profile)! }));
  if (platforms.length === 0) return null;
  const setKey = (l: readonly string[]) => [...l].sort().join(",");
  const std = setKey(standard);
  const granted = new Set(platforms.flatMap((p) => p.positions));
  const order = (pos: string) => {
    const i = (BASEBALL_POSITION_CODES as readonly string[]).indexOf(pos);
    return i === -1 ? BASEBALL_POSITION_CODES.length : i;
  };
  const positions = [...granted].sort((a, b) => order(a) - order(b));
  return { season, sameOnAll: platforms.every((p) => setKey(p.positions) === std), positions, platforms };
}
