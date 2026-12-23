/**
 * The Commissioner Tools rows that open under their row although their tool lives on a League tab screen: each draws that screen's own piece, so the routes, rules and chat posts are the screen's.
 *   Review Trades: the moves list's trades waiting on the commissioner, each with Approve and Veto.
 *   Process Claims: the Waivers screen's run, then the claims it decided.
 *   Set Waiver Order and Adjust FAAB: the Waivers screen's two forms.
 *   Reverse a Move: the last ten moves with Reverse; All Moves goes to the Moves screen for older ones.
 */
import type { HubRow } from "@shared/hosted/commishHub";
import type { PanelCtx } from "./TradesPanel";
import { TransactionLedger } from "./TransactionLedger";
import { FaabAdjustTool, ProcessClaimsTool, WaiverOrderTool } from "./WaiversPanel";

/** How many moves Reverse a Move lists before All Moves. */
const REVERSE_LIMIT = 10;

export function HubScreenTool({ row, ctx, compact, onMoves }: { row: HubRow; ctx: PanelCtx; compact: boolean; /** Opens the League tab's Moves screen. */ onMoves?: () => void }) {
  switch (row.key) {
    case "reviewTrades": return <TransactionLedger leagueId={ctx.leagueId} compact={compact} waiting />;
    case "processClaims": return <div className="tool-pad"><ProcessClaimsTool ctx={ctx} /></div>;
    case "waiverOrder": return <div className="tool-pad"><WaiverOrderTool ctx={ctx} /></div>;
    case "adjustFaab": return <div className="tool-pad"><FaabAdjustTool ctx={ctx} /></div>;
    case "reverseMove": return <TransactionLedger leagueId={ctx.leagueId} compact={compact} limit={REVERSE_LIMIT} onMore={onMoves} />;
    default: return null;
  }
}
