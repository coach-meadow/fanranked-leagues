/**
 * How the league look prints a place and a percent (T1 tidy, Nov 22 2026): one home, so the Standings table and its
 * phone rows, the My Team card, both phone heroes and the More About the League tiles say "3rd" and "62%" the same way.
 * The ordinal itself is the project's (shared/hosted/ordinal.ts); this file only adds the look's "no place" rule.
 * A player's "Age 28.7" on the Players tab's sub lines and card lives here too (P11), on the site's fmtAge.
 */
import { ordinal } from "@shared/hosted/ordinal";
import { fmtAge } from "@shared/baseball/playerAge";
import { posList } from "@shared/hosted/playerPositions";

/** A date the league has not set (a draft day, a keeper deadline): the one wording the look prints, the DraftMachine
 *  band and League home's offseason calendar alike. */
export const NO_DATE_SET = "No Date Set";

/** A place as "1st", or null when there is none (no number, or the 0 a host sends for no place). */
export const placeText = (n: number | null | undefined): string | null => (n != null && n > 0 ? ordinal(n) : null);

/** A percent the reads send on a 0 to 100 scale, rounded to whole: "62%"; null when there is none. */
export const oddsText = (n: number | null | undefined): string | null => (n != null ? `${Math.round(n)}%` : null);

/** A roster row's sub line, after the club badge: his positions, then his age to the tenth ("OF · 26.0"); the
 *  positions alone when there is no age. One wording for My Team's Stats and Projections rows and the news card. */
export const rosterSub = (positions: string[] | null | undefined, age: number | null | undefined): string => {
  const pos = posList(positions).join(", ");
  return age != null ? `${pos} · ${fmtAge(age)}` : pos;
};

/** A player's age on his sub line, as the site prints an age: "Age 28.7"; null when there is none. */
export const ageText = (age: number | null | undefined): string | null => (age != null ? `Age ${fmtAge(age)}` : null);
