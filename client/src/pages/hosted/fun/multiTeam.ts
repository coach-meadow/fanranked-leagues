/**
 * The multiTeam prop for a league kind: the setting shows for dynasty and for
 * the season-long pools (Long Ball and One and Done in season mode). October
 * Box, Playoff Draft and postseason-mode pools are one-off contests where a
 * second team per person makes no sense, so they get undefined (no toggle).
 */
export function multiTeamProp(kind: string, mode: string | null | undefined, multiTeam: unknown): boolean | undefined {
  if (kind === "dynasty") return !!multiTeam;
  if ((kind === "long_ball" || kind === "one_and_done") && mode !== "postseason") return !!multiTeam;
  return undefined;
}
