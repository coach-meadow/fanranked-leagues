/**
 * How a player is pictured inside a league, lifted out of the player card header so the
 * add and drop sheets can show the same: his club's color fading into the card. No player
 * photos until they are licensed.
 */
import { getTeamColors } from "@/lib/team-colors";

/** The club tint behind a player header: his team color fading into the card. */
export function clubTintBackground(team: string | null | undefined): string {
  const tint = getTeamColors(team ?? "");
  return `linear-gradient(90deg, ${tint.bg}2e 0%, ${tint.bg}14 45%, hsl(var(--card)) 100%)`;
}
