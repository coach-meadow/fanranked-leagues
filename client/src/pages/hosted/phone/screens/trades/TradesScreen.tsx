/**
 * Spec block `trades` (Trade Market): On the Table and Trade Block as green underline tabs, then On the Table as the
 * trade flow's phone list: Propose Trade, Find a Trade and For Other Teams, Open N /
 * History / My Team, the deadline, and each trade as a card with its chip, clock, team, You Get and You Send, and Answer
 * or Open. The list is fun/TradesPanel.tsx's compact layout, so the hosted phone and the website answer through the same
 * code. The Trade Block tab is today's.
 */
import "./trades.css";
import { bestBallLeagueOn, BEST_BALL_MOVES_CLOSED } from "@shared/hosted/bestBallLeague";
import { draftHubShows } from "@shared/hosted/draftHub";
import { screenEmptyLine } from "../../../fun/leagueScreens";
import { TradesPanel, type PanelCtx } from "../../../fun/TradesPanel";
import { TradeBlockPanel } from "../../../fun/TradeBlockPanel";
import { HostedCard, HostedRoot, ViewTabs } from "../../primitives/HostedKit";
import type { HostedScreenProps } from "../../types";

export function TradesScreen({ ctx, today }: HostedScreenProps) {
  const pctx: PanelCtx = ctx.d.ctx;
  const note = screenEmptyLine("trades", { hasTeam: !!ctx.myFranchiseId, h2h: ctx.h2h, draftHub: draftHubShows(ctx.meta), preDraft: ctx.meta?.preDraft });
  if (note) return <>{today}</>;
  const tabs = (
    <ViewTabs items={[{ id: "table", label: "On the Table" }, { id: "block", label: "Trade Block" }]} active={ctx.tradeView} onChange={(v) => ctx.setTradeView(v as "table" | "block")} />
  );
  if (ctx.tradeView === "block") {
    return (
      <>
        <HostedRoot>{tabs}</HostedRoot>
        <TradeBlockPanel leagueId={ctx.leagueId} myFranchiseId={ctx.myFranchiseId ?? null} franchises={pctx.franchises} compact ctx={pctx} />
      </>
    );
  }
  // A best ball league never trades (TRADE-1): one closed line, and no trades read.
  if (bestBallLeagueOn(pctx.settings)) return <HostedRoot>{tabs}<div className="body" style={{ paddingTop: 10 }}><HostedCard><div className="onl" style={{ padding: "14px 12px" }}>{BEST_BALL_MOVES_CLOSED}</div></HostedCard></div></HostedRoot>;
  // The Trade Market's phone cards (P-List): the same list the website's phone layout draws, so both answer the same way.
  return (
    <>
      <HostedRoot>{tabs}</HostedRoot>
      <TradesPanel ctx={pctx} compact />
    </>
  );
}
