/**
 * A contract league's own cards on the desktop's My Team tab, over the roster: the offseason
 * drawn to the calendar, the deals that ran out or the arbitration board beside their rail, and the raises after the
 * close. An every-player-kept league's contracts sit in their own card under the roster (KeptDesk). Nothing draws in a
 * league without contracts, or in the season with nothing to decide. The phone keeps ../ContractOffseasonPanel.tsx and
 * its neighbors, whose reads and writes these run.
 */
import { resolveContracts } from "@shared/hosted/keeperSalaryCap";
import { useArbitration } from "../ArbitrationPanel";
import { useContractOffseason } from "../ContractOffseasonPanel";
import { LeagueFrameProvider } from "../leagueFrame";
import type { PanelCtx } from "../TradesPanel";
import { ArbitrationBoard, BudgetCard, RaisesCard } from "./ArbitrationCards";
import { CapSlotsCard, DealsCard, OwedCard } from "./DecisionCards";
import { KeptColumns } from "./KeptColumns";
import { OffseasonCalendar } from "./OffseasonCalendar";

export function ContractDesk({ ctx }: { ctx: PanelCtx }) {
  const read = useContractOffseason(ctx);
  const arb = useArbitration(ctx);
  const settings = resolveContracts(ctx.settings).arbitration;
  const deals = !!read && read.players.length > 0;
  const board = !!arb.data && !arb.data.applied && arb.teams.length > 0;
  const budget = board && arb.data.mode !== "commissioner" && !!arb.data.teamId;
  // Who still owes shows while the window runs, and after it only while a team has something left to decide.
  const owes = !!read?.data.window?.rolled && (read.data.window.open || read.data.owed.length > 0);
  const slots = !!read && (deals || read.lockable.length > 0 || owes);
  if (!read && !arb.data) return null;
  const rail = slots || owes || budget;
  return (
    <LeagueFrameProvider value="navy">
      <div data-testid="contract-offseason">
        {read?.data.calendar && <OffseasonCalendar calendar={read.data.calendar} line={deals || board ? null : read.data.line} />}
        {(deals || board) ? (
          <div className={`grid items-start gap-x-5 ${rail ? "xl:grid-cols-[minmax(0,1fr)_380px]" : ""}`}>
            <div className="min-w-0">
              {deals && <DealsCard read={read} />}
              {board && <div data-testid="arbitration"><ArbitrationBoard arb={arb} settings={settings} /></div>}
            </div>
            {rail && (
              <LeagueFrameProvider value="open">
                <div className="min-w-0">
                  {slots && <CapSlotsCard ctx={ctx} read={read} />}
                  {budget && <BudgetCard arb={arb} settings={settings} />}
                  {owes && <OwedCard ctx={ctx} read={read!} />}
                </div>
              </LeagueFrameProvider>
            )}
          </div>
        ) : rail && (
          <LeagueFrameProvider value="open">
            <div className="grid items-start gap-x-5 lg:grid-cols-2">{slots && <CapSlotsCard ctx={ctx} read={read} />}{owes && <OwedCard ctx={ctx} read={read!} />}</div>
          </LeagueFrameProvider>
        )}
        {arb.data?.applied && <RaisesCard arb={arb} myFranchiseId={ctx.myFranchiseId} />}
      </div>
    </LeagueFrameProvider>
  );
}

/** The kept model's contracts for the team in view, under its roster. */
export function KeptDesk({ ctx, franchiseId }: { ctx: PanelCtx; franchiseId: string | null }) {
  const own = useContractOffseason(ctx);
  return <LeagueFrameProvider value="navy"><KeptColumns ctx={ctx} franchiseId={franchiseId} offseason={franchiseId === ctx.myFranchiseId ? own : null} /></LeagueFrameProvider>;
}
