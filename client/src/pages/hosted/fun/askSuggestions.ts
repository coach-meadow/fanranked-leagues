import { siteName } from "../../../../../league-site/identity";
/**
 * The questions the Ask box offers while it is empty: a few per setup
 * step, about the choices people stop on there, and a few for a running league's commissioner.
 */
import type { SetupStepKey } from "@shared/hosted/setupIndex";

export const SETUP_ASK_SUGGESTIONS: Partial<Record<SetupStepKey, readonly string[]>> = {
  basics: ["Can I change the league type later?", "How many teams can a league have?", "Can one person run two teams?"],
  scoring: ["What is the difference between roto and head-to-head?", "How do I add quality starts?", "Do minor leaguers score?"],
  season: ["How many teams make the playoffs?", "Is there a losers bracket?", "Can the season start after Opening Day?"],
  rosters: ["Can I have two catchers?", "Does Ohtani count as a hitter and a pitcher?", "How do I make players undroppable?"],
  lineups: ["Can lineups lock once a week?", "Is there a limit on pitcher starts?", "When does a pickup count?"],
  freeagents: ["Do I have to use FAAB?", "How long do dropped players stay on waivers?", "Can I limit adds per week?"],
  trades: ["Can the league vote on trades?", "How do I set a trade deadline?", "Can teams trade draft picks?"],
  draft: ["Can we do an auction draft?", "Can I randomize the draft order?", "Can the draft clock pause overnight?"],
  keepers: ["What does it cost to keep a player?", "When do keepers lock?"],
  money: [`Does ${siteName()} hold the league's money?`, "How do payouts work?"],
  review: ["Can I change these settings later?"],
};

export const LEAGUE_ASK_SUGGESTIONS: readonly string[] = [
  "How do I replace a manager who left?",
  "Can we add two more teams?",
  "How do I fix a score?",
  "Can I undo a trade?",
];
