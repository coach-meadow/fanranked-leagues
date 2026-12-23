/**
 * How a draft's order was set, in the words the order list uses (dynasty build plan 4.2), and each team's lottery line.
 * Pure: the classic room's order panel, the live room's Draft Order sheet and its pre-draft card (draft room overhaul
 * #12, Nov 2 2026) read the same lines, so the lottery's promise ("the order list shows the odds and the latest
 * draw") holds in either room. Each draw also posts to league chat (DR12, draftOrder.ts lotteryDraftOrder). Moved here from the website's client/src/components/draft/room/draftOrderView.ts
 * so the app's draft read says the same words.
 */
import { ODDS_STYLE_LABELS } from "./lottery";
import { BRACKETS_FALLBACK_WORDS, BRACKETS_ORDER_LINE } from "./draftOrderBasis";
import { openSeatsStartLine, orderDrawPendingLine, orderDrawWaits, type DraftOptions, type OpenSeatsMode } from "./draftMath";

/** What these lines read from a draft's order log (server/hosted/draftOrder.ts OrderLog). */
export interface OrderLogLines {
  method: string;
  order?: string[];
  by?: string;
  at?: string;
  source?: string;
  lottery?: { config: { teams: number; style: string; drawn: number }; pool?: string[]; odds: Record<string, number>; winners: string[]; draws?: unknown[]; landed: Record<string, number>; seed?: number } | null;
  /** A lottery: which draw on the draft, 1 for the first (DR12). Missing on a draw made before draws were numbered. */
  draw?: number;
  /** "brackets": the order was asked for from the brackets (draftOrderBasis.ts) and fell back to reverse standings. */
  fallback?: string;
}

/** "Random draw", "Reverse standings: the worst team picks first", "Lottery: 3 of 6 lottery picks drawn (...)", a re-draw
 *  "Lottery draw 2: 3 of 6 lottery picks drawn (...)"; "Team slot order" while nothing has changed it, or, for a
 *  league that came over with its host's draft order (`hostOrder`, pickBoard.hostOrderOf: DR10), "The order brought
 *  over from Fantrax". No closing period: the caller adds one. */
export function orderHowLine(log: OrderLogLines | null | undefined, hostOrder?: string | null): string {
  if (!log) return hostOrder ? `The order brought over from ${hostOrder}` : "Team slot order";
  if (log.method === "lottery") {
    const style = log.lottery?.config.style;
    return `Lottery${(log.draw ?? 1) > 1 ? ` draw ${log.draw}` : ""}: ${log.lottery?.config.drawn} of ${log.lottery?.config.teams} lottery picks drawn (${ODDS_STYLE_LABELS[style as keyof typeof ODDS_STYLE_LABELS] ?? style}), the rest ${log.source === "standings" ? "by reverse standings" : log.source === "last_season" ? "by reverse of last season's final standings" : "by team slot"}`;
  }
  // A rookie draft after the rollover (DS10) orders by last season's final standings before anything scores this season.
  // Rookie and MiLB Draft Order from the brackets: the order says so, and a fallback says why it is reverse standings.
  if (log.method === "brackets") return BRACKETS_ORDER_LINE;
  if (log.method === "standings") {
    const line = log.source === "standings" ? "Reverse standings: the worst team picks first" : log.source === "last_season" ? "Reverse of last season's final standings: the worst team picks first" : "Reverse team slots (nothing has scored yet)";
    return log.fallback === "brackets" ? `${line}, since ${BRACKETS_FALLBACK_WORDS}` : line;
  }
  // A draw that waited for a full league says when it ran.
  if (log.method === "random") return log.source === "full" ? "Random draw once every team was claimed" : log.source === "start" ? "Random draw as the draft started" : "Random draw";
  return "Set by the commissioner";
}

/** A team's line beside its name after a lottery: "14% odds", "14% odds, won pick 1". Null for a team outside the lottery,
 *  or when the order did not come from one. */
export function lotteryNote(log: OrderLogLines | null | undefined, franchiseId: string): string | null {
  const l = log?.lottery;
  const odds = l?.odds?.[franchiseId];
  if (!l || odds == null) return null;
  return `${odds}% odds${l.winners.includes(franchiseId) ? `, won pick ${l.landed[franchiseId]}` : ""}`;
}

/** What the order panel's note reads from the draft. */
export interface OrderPanelDraft { status: string; poolFilter?: unknown; options?: DraftOptions | null; draftOrder?: unknown }

/**
 * While a scheduled draft's random order waits for its draw (draftMath orderDrawWaits), the line every screen shows
 * in place of who picks when: "Drawn at random when every team is claimed (3 of 24 so far)", no closing period. Null
 * once an order is set or the draft has started. Until the draw the order on the row is the seat order, so no screen
 * names a slot, a team up first or anybody's next pick from it. `claimed`: teams with a manager.
 */
export function orderWaitingLine(draft: OrderPanelDraft | null | undefined, claimed: number): string | null {
  if (!draft || !orderDrawWaits(draft)) return null;
  return orderDrawPendingLine(claimed, Array.isArray(draft.draftOrder) ? draft.draftOrder.length : 0);
}

/** The room's status band while the order waits: "Draft Order" over "Not Drawn Yet" (one line on a phone). */
export const ORDER_WAITING_KICKER = "Draft Order";
export const ORDER_WAITING_HEADLINE = "Not Drawn Yet";
export const ORDER_WAITING_HEADLINE_PHONE = "Order Not Drawn Yet";

/** What stands in for the draft board while the order waits: a board is who picks where, and nobody knows yet. */
export function orderWaitingBoardNote(line: string): string {
  return `The draft order is not drawn yet, so the board has no picks to show. ${line}.`;
}

/**
 * The order panel's line under its title (DraftRoomTools.tsx OrderPanel), with its closing period: how the order was set,
 * or, while a random order waits for a full league, the draw still to come; then what happens to open seats while the draft is scheduled.
 * `sheet`: the live room's Draft Order sheet, which also says the order is locked once the draft has started.
 */
export function orderPanelNote(draft: OrderPanelDraft, x: { log: OrderLogLines | null | undefined; claimed: number; kind: string | null | undefined; openSeats: OpenSeatsMode | null | undefined; sheet: boolean; /** The host the draft's order came over from (the draft detail's hostOrder). */ hostOrder?: string | null }): { pending: boolean; note: string } {
  const scheduled = draft.status === "scheduled";
  const waiting = orderWaitingLine(draft, x.claimed);
  const pending = waiting != null;
  const how = waiting ?? orderHowLine(x.log, x.hostOrder);
  const seatsLine = scheduled ? openSeatsStartLine(x.kind, x.openSeats) : "";
  return { pending, note: `${how}.${seatsLine ? ` ${seatsLine}` : ""}${x.sheet && !scheduled ? " The draft has started, so the order is locked." : ""}` };
}
