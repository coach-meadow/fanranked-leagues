import { getSportDef, type Sport } from "@shared/constants/sports";
import { FALLBACK_TEAM_COLOR, type TeamColor } from "@shared/constants/teamColors";

/**
 * Team abbreviation → badge colors, read from the sport registry
 * (SPORTS[sport].teamColors; tables live in shared/constants/teamColors.ts).
 * Baseball stays the single-arg default so the ~30 existing baseball call
 * sites keep their colors; football surfaces pass "football" or a KC badge
 * renders Royals blue instead of Chiefs red.
 */
export function getTeamColors(team: string, sport: Sport = "baseball"): TeamColor {
  return getSportDef(sport).teamColors[team] ?? FALLBACK_TEAM_COLOR;
}
