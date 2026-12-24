/**
 * A member's email in the League tab's Members card: off for everyone until a member turns it on for
 * one league. The words and what the server answers; who gets it is decided in server/hosted/memberEmail.ts.
 */
export const SHOW_EMAIL_LABEL = "Show My Email to This League";
export const SHOW_EMAIL_HINT = "Off until you turn it on. Only signed-in members of this league see it, and it stops showing when you leave.";
export const EMAIL_NOT_SHOWN = "Not Shown";

export interface MemberEmailsPayload {
  /** The reader has a seat in this league, so the Email column is theirs to see. */
  canShow: boolean;
  /** The reader's own choice; null for someone who runs no team here, who has no row to show it on. */
  showing: boolean | null;
  /** Team id to the emails of its managers who turned theirs on (the manager, then co-managers). */
  emails: Record<string, string[]>;
}
