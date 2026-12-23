/**
 * A Join, Take <team> or hand-off press made signed out, finished once the visitor is back signed in. The
 * press rides in sessionStorage through the sign-in (useSignInThen, with `join` on, so a new account skips Pick Your
 * Plan and First Steps), and the page it was made on reads it back here: the same invite only, once, and never past a
 * refusal the page already shows. Pure, so the rules are tested without a browser.
 */

/** The sessionStorage key a join or claim press rides under (useSignInThen clears it as the page opens). */
export const JOIN_AFTER_SIGN_IN = "fr-join-after-sign-in";
/** The same for the hand-off link's Take Over press. */
export const HANDOFF_AFTER_SIGN_IN = "fr-handoff-after-sign-in";

/** What a join or claim press remembers: which link, and the team and name chosen on the page before signing in. */
export interface JoinPress {
  code: string;
  claim: boolean;
  /** The open team the page had chosen (the one picked, or the page's own first choice); null for none. */
  franchiseId: string | null;
  /** Empty when none was typed: the server names a new team as it always has, and it can be renamed later. */
  teamName: string;
}

export function joinPress(code: string, claim: boolean, franchiseId: string | null | undefined, teamName: string): JoinPress {
  return { code, claim, franchiseId: franchiseId || null, teamName: teamName.trim() };
}

/**
 * What the invite page does with a press it finds once the visitor is signed in: "join" (send it), "open" (they
 * already have a team here: go to the league), or "stay" (another link's press, or the page already shows why this
 * link seats nobody now: the refusal stays on screen and nothing is sent or retried).
 */
export function joinReturnStep(press: JoinPress | null, page: { code: string; claim: boolean; mine: boolean; canJoin: boolean }): "join" | "open" | "stay" {
  if (!press || press.code !== page.code || press.claim !== page.claim) return "stay";
  if (page.mine) return "open";
  return page.canJoin ? "join" : "stay";
}

/** The league page a join lands on, on the new team; `?welcome=1` opens the league's own welcome for a new member. */
export function leaguePathAfterJoin(
  league: { path?: string | null; number?: string | number | null; id: string },
  out: { leagueNumber?: string | number | null; leagueId?: string | null; already?: boolean },
): string {
  return `${league.path ?? `/leagues/fun/${out.leagueNumber ?? league.number ?? out.leagueId ?? league.id}`}${out.already ? "" : "?welcome=1"}`;
}

/** What a hand-off press remembers: the link, and the team picked before signing in. */
export interface HandoffPress {
  token: string;
  franchiseId: string | null;
}

/**
 * The hand-off page's answer to a press found once the visitor is signed in: "take" it, or "stay" (another link's
 * press, or the reader is the person who sent the link, which the page says in place of the button).
 */
export function handoffReturnStep(press: HandoffPress | null, page: { token: string; sender: boolean }): "take" | "stay" {
  if (!press || press.token !== page.token || page.sender) return "stay";
  return "take";
}
