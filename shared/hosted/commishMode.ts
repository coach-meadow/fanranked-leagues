/**
 * Commissioner Mode: one switch on the league's pages. Off, a commissioner sees the league as
 * its members do: other teams are view only. On, a red bar runs across the page and the tools are open: any team's
 * lineup, the Minors and IL override (slotOverrides.ts) and who owns a draft pick (pickOwners.ts). It opens off.
 *
 * Pure: where the switch shows and what its line says. A commissioner may make these writes whether or not the switch is
 * on; the server checks who they are. The switch keeps an edit from being made by accident.
 */
export const COMMISH_MODE = "Commissioner Mode";

/** The page on screen, as the switch reads it. */
export type CommishModePlace = "team" | "picks" | "other";
/** The team in view on the Team tab. */
export interface CommishModeTeam { name: string; mine: boolean }

/** Off, it shows only where turning it on changes something; on, it stays on every page so it is never forgotten. */
export const commishModeShown = (on: boolean, place: CommishModePlace): boolean => on || place !== "other";

/** The small line beside the name, or null. */
export function commishModeLine(on: boolean, place: CommishModePlace, team: CommishModeTeam | null): string | null {
  if (place === "picks") return on ? "Choose a pick to change its owner" : null;
  if (place !== "team" || !team) return null;
  if (on) return team.mine ? "Editing your team" : `Editing ${team.name}`;
  return team.mine ? null : `${team.name} is view only`;
}
