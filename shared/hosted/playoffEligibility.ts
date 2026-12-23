/**
 * Which leagues can have playoffs. A bracket
 * only ever starts from head-to-head week finalization (server/hosted/
 * weekFinalize.ts), so a rotisserie or season-points league with playoff
 * teams saved waited forever and never crowned a champion. The rule is one
 * place: the settings validator refuses the teams, the settings page and
 * the setup wizard hide the controls, the imports leave the bracket behind,
 * and the Rules tab says how the season ends instead.
 */
import { isH2h, SCORING_VALUE_LABEL } from "./setup";

/** The validator's refusal and the settings page's one line. */
export const PLAYOFFS_NOT_AVAILABLE = "Rotisserie and season points leagues finish on the final standings, so playoffs are not available.";
/**
 * How a league without a bracket ends, for the settings page's Playoffs note and the Rules tab, worded for its own
 * format (W070): a guillotine league ends on its last team standing.
 */
export function finalStandingsLine(format?: string | null, guillotine = false): string {
  if (guillotine) return "Guillotine leagues end when one team is left standing.";
  const label = format === "roto_5x5" || format === "points" ? SCORING_VALUE_LABEL[format] : "Rotisserie and season points";
  return `${label} leagues finish on the final standings.`;
}

/**
 * True when the format plays a bracket: head-to-head categories or points. A league with no saved format is
 * scored as head-to-head (weekFinalize.ts reads a missing format as h2h_categories), so nothing is refused there.
 */
export function playoffsAllowed(format: string | null | undefined): boolean {
  if (format == null || format === "") return true;
  return isH2h(format);
}

/** True when a league plays a bracket: a format that can, and 2 or more playoff teams. */
export function bracketPlayed(format: string | null | undefined, teams: unknown): boolean {
  return playoffsAllowed(format) && Number(teams ?? 0) >= 2;
}

/** The merged settings' problem, or null: playoff teams saved in a format that cannot play them. */
export function playoffsProblem(settings: { scoring?: { format?: string | null } | null; playoffs?: { teams?: unknown } | null } | null | undefined): string | null {
  const teams = Number(settings?.playoffs?.teams ?? 0);
  if (teams > 0 && !playoffsAllowed(settings?.scoring?.format)) return PLAYOFFS_NOT_AVAILABLE;
  return null;
}
