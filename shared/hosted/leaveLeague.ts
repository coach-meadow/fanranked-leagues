/**
 * Leaving a hosted league on your own (usability plan piece 6), the rule and its words: a manager gives up their team,
 * which stays in the league with its name and roster, open for the next manager; the commissioner cannot leave and
 * hands the league to someone else first. A full public room's teams can't change either; that refusal is the room's
 * (shared/hosted/publicRooms.ts roomLeaveProblem), read under the room's locks. The website's Leave League section
 * (client LeaveLeague.tsx), its route and the app's Leave League all read these. Pure.
 */

/** The words of the website's Leave League section and its confirm sheet, ready to print. */
export const LEAVE_LEAGUE_COPY = {
  heading: "Leave League",
  /** The line beside the Leave button. */
  note: "Your team stays in the league with its roster and becomes open for the next manager.",
  /** The line the commissioner reads there instead, with no button. */
  commissionerNote: "The commissioner cannot leave. Make someone else the commissioner first, from Members.",
  button: "Leave",
  title: "Leave This League?",
  body: "Your team keeps its name and roster and is handed to whoever claims it next. You lose access to the league until someone invites you back.",
  /** The body a co-commissioner reads instead: the role goes with their last team. */
  coCommissionerBody: "Your team keeps its name and roster and is handed to whoever claims it next. You stop being a co-commissioner and lose access to the league until someone invites you back.",
  confirm: "Leave the League",
  cancel: "Stay",
  /** The heading of the note when the leave is refused. */
  refusedTitle: "Could not leave",
} as const;

/** The confirm sheet's body for this person: a co-commissioner also gives up the role. */
export const leaveSheetBody = (coCommissioner: boolean): string => (coCommissioner ? LEAVE_LEAGUE_COPY.coCommissionerBody : LEAVE_LEAGUE_COPY.body);

/** The line once the manager has left (the website's toast). */
export const leftLeagueLine = (leagueName: string): string => `You left ${leagueName}`;

/** The league chat line a leave posts. */
export const leftLeagueChatLine = (teamName: string): string => `${teamName} is open: its manager left the league.`;

export type LeaveRefusalCode = "commissioner_cannot_leave" | "room_locked";
export interface LeaveRefusal { code: LeaveRefusalCode; message: string }

/** Why the commissioner's leave is refused: the website's words. */
export const COMMISSIONER_CANNOT_LEAVE = "The commissioner cannot leave. Make someone else the commissioner first.";

/** The commissioner's refusal, or null: anyone else with a team may leave (a full room is checked under its locks). */
export function leaveRefusal(league: { commissionerUserId?: string | null }, userId: string): LeaveRefusal | null {
  return league.commissionerUserId === userId ? { code: "commissioner_cannot_leave", message: COMMISSIONER_CANNOT_LEAVE } : null;
}
