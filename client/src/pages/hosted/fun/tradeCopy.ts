/**
 * What a trade action says when it lands (trade storyboard T7, Oct 10 2026). An accepted trade that goes to a vote
 * or to the commissioner is not done yet, so its toast says what happens next instead of "Trade accepted". The trade
 * flow's chips, clocks and notes are tradeView.ts (trade flow respec, Dec 14 2026).
 */
import { errCode } from "@/lib/errMsg";
import { fmtWhenEt } from "./AppShell";
import { TRADE_DAY_NOTE } from "@shared/hosted/transactions";
import type { ReasonKind } from "@shared/hosted/tradeReasonCopy";

export interface AcceptResult { status?: string; review?: string; closesAt?: string; votesToVeto?: number; effectiveOn?: string; heldFor?: string | null; waitingOn?: string[] }

export function acceptToast(r: AcceptResult, dropped: number): { title: string; description?: string } {
  const drops = dropped ? `, ${dropped} dropped` : "";
  if (r.status === "executed") return { title: `Trade done${drops}`, description: "The players moved to their new teams." };
  if (r.status === "offered") return { title: `You accepted${drops}`, description: "Nothing happens until every team in the deal accepts." };
  const by = r.closesAt ? ` by ${fmtWhenEt(r.closesAt)}` : "";
  if (r.review === "vote") return { title: `Accepted, now the league votes${drops}`, description: `It goes through${by} unless ${r.votesToVeto ?? "enough"} teams veto it.` };
  if (r.review === "commissioner") return { title: `Accepted, now the commissioner reviews it${drops}`, description: `It goes through${by} unless the commissioner vetoes it.` };
  if (r.review === "window") return { title: `Accepted${drops}`, description: `It goes through${by} unless the commissioner stops it.` };
  if (r.effectiveOn) return { title: `Accepted${drops}`, description: r.heldFor === "day" ? `It takes effect after midnight Eastern. ${TRADE_DAY_NOTE}` : "It takes effect when next week's lineups open." };
  return { title: `Trade accepted${drops}` };
}

/**
 * What the commissioner's Approve or Retry did, read from the result (TRADE-7): it went through, or it is held for the
 * day boundary or the week, in which case it has not taken effect yet.
 */
export function resolveToast(r: { status?: string; heldFor?: string | null; effectiveOn?: string | null } | null | undefined, retry: boolean): string {
  if (r?.status === "accepted" && r.heldFor === "day") return "Goes through after midnight Eastern.";
  if (r?.status === "accepted" && r.effectiveOn) return "Goes through when next week's lineups open.";
  return retry ? "Trade took effect" : "Trade approved";
}

/** The trade actions that carry words, each with its sheet copy, route and body. */
export const REASON_PATH: Record<ReasonKind, string> = { decline: "decline", withdraw: "withdraw", veto: "resolve", flag: "flag" };
export const reasonBody = (kind: ReasonKind, text: string) => (kind === "veto" ? { action: "veto", reason: text } : kind === "flag" ? { reason: text } : { note: text });
/** The sheets' copy: the owner is shared/hosted/tradeReasonCopy.ts, which the app's API reads too. */
export { REASON_COPY, REVERSE_COPY, type ReasonKind } from "@shared/hosted/tradeReasonCopy";

/** The engine closed the offer under you (an asset moved, or it expired): refresh the lists so it drops out. */
export const staleOffer = (e: unknown) => { const c = errCode(e); return c === "asset_moved" || c === "expired"; };
