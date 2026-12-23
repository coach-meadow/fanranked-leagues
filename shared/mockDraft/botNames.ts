/**
 * Curated CPU team names for the mock draft room: plain league-chat names,
 * 24 per sport. Assignment is a seeded shuffle (bots.ts) so a saved draft's
 * room always reads the same. Keep these boring on purpose: no AI-look
 * names, no puns on real players (they date fast), nothing you would not
 * put on a work league's board.
 */

import { outsideMock } from "./outsideMock";
import type { DraftSport } from "./types";

export const BASEBALL_BOT_NAMES: readonly string[] = [
  "The Launch Angle Club",
  "Spin Rate Society",
  "Bullpen Bandits",
  "Small Ball Skeptics",
  "Exit Velocity",
  "Ground Rule Doubles",
  "Seventh Inning Stretchers",
  "Rain Delay Regulars",
  "Backup Catchers",
  "Streaming Starters",
  "Platoon Split Advantage",
  "The Bad Hops",
  "Warning Track Power",
  "Closer Committee",
  "Frozen Ropes",
  "Rally Cap Crew",
  "Utility Infielders",
  "Ninth Inning Nerves",
  "Sac Bunt Haters",
  "Cup of Coffee",
  "Farm System Faithful",
  "Save Chasers",
  "Bat Flip Season",
  "Left On Base",
];

export function botNamesFor(sport: DraftSport | undefined): readonly string[] {
  return sport === "baseball" ? BASEBALL_BOT_NAMES : outsideMock().botNames;
}
