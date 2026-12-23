/**
 * The trade actions that carry words (Decline, Withdraw, Veto, Flag, and the commissioner's Reverse), each with its
 * sheet copy: title, the line under it, the box's label and placeholder, the confirm button, the fewest characters it
 * takes and what the toast says once it lands. One owner for the website's trade sheets (client tradeCopy.ts re-exports
 * it) and the app API, which hands the Flag sheet's copy to the phones ready to print.
 */

export type ReasonKind = "decline" | "withdraw" | "veto" | "flag";

export interface ReasonCopy { title: string; lead: string; label: string; placeholder: string; confirm: string; minLength: number; done: string }

export const REASON_COPY: Record<ReasonKind, ReasonCopy> = {
  decline: { title: "Decline This Offer", lead: "The offer closes and nothing moves. The other team sees your message.", label: "Message (Optional)", placeholder: "What would it take?", confirm: "Decline Offer", minLength: 0, done: "Offer declined" },
  withdraw: { title: "Withdraw Your Offer", lead: "The offer closes and nothing moves. The other team is told.", label: "Message (Optional)", placeholder: "Say why, if you like", confirm: "Withdraw Offer", minLength: 0, done: "Offer withdrawn" },
  veto: { title: "Veto This Trade", lead: "The trade is cancelled and nothing moves. Both teams see your reason.", label: "Why You Are Vetoing", placeholder: "Say why, for both teams and the league", confirm: "Veto Trade", minLength: 3, done: "Trade vetoed" },
  flag: { title: "Flag This Trade", lead: "The commissioner sees your flag and your reason.", label: "Why You Are Flagging It", placeholder: "What looks wrong", confirm: "Flag Trade", minLength: 3, done: "Trade flagged" },
};

/**
 * A sheet's copy for this trade: Withdraw on an offer the commissioner sent for other teams (live test, Dec 12 2026)
 * is the commissioner's, not a team's own offer, and both teams are told.
 */
export function reasonCopyFor(kind: ReasonKind, trade: { byCommissioner?: boolean; otherTeam?: string | null } | null | undefined): ReasonCopy {
  if (kind === "withdraw" && trade?.byCommissioner) return { ...REASON_COPY.withdraw, title: "Withdraw This Offer", lead: "The offer closes and nothing moves. Both teams are told." };
  // The Decline sheet names the team that sees the message (the trade flow respec board, Dec 14 2026).
  if (kind === "decline" && trade?.otherTeam) return { ...REASON_COPY.decline, lead: `The offer closes and nothing moves. ${trade.otherTeam} sees your message.` };
  return REASON_COPY[kind];
}

/** The commissioner's Reverse (TRADE-4, TRADE-5): a sheet with a reason, like a veto. The league chat and both teams see it. */
export const REVERSE_COPY = { title: "Reverse This Trade", lead: "Every player, pick and dollar goes back the way it came. Both teams and the league see your reason.", label: "Why You Are Reversing It", placeholder: "Say why, for both teams and the league", confirm: "Reverse Trade", minLength: 3, done: "Trade reversed" } as const;

/** The trade page's Flag button (TradePage.tsx): "Flag for the Commissioner". */
export const FLAG_BUTTON = "Flag for the Commissioner";
/** The trade page's How They Got Here block: its title, and the line when an asset has no history on file. */
export const LINEAGE_TITLE = "How They Got Here";
export const LINEAGE_EMPTY = "No history on file yet.";
