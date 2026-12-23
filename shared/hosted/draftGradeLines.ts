/**
 * The words around a draft's grades (server/hosted/fun/draftGrades.ts): the article before a letter and the notes that
 * say what the grades measure. Pure. The website's Draft Complete recap (client leagueRecapView.ts) and the app's
 * GET /api/app/v1/drafts/:id/recap print the same lines.
 */

/** "an A", "a B": the grade's article. */
export function gradeArticle(letter: string): "a" | "an" {
  return /^[AEF]/i.test(letter) ? "an" : "a";
}

/** Under League Grades: what the letters are measured against. `basis` names the board ("staff dynasty board"). */
export const gradesBasisNote = (basis: string) => `Against the ${basis}. A player taken later than the board would take him grades up.`;

/** Under Your Draft: what a pick's vs Board number measures. */
export const pickValueNote = (basis: string) => `vs Board: how many picks after the ${basis} had him, among the players drafted.`;
