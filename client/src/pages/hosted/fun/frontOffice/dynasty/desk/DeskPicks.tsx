/**
 * Draft Picks on the framed desktop: the
 * season's draft round by round (../../../picksDesk), or a card a team.
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { boardRounds, pickCardOrder, shownRounds } from "@shared/hosted/pickBoard";
import { Segmented } from "../../../leagueFrame";
import { usePicksView } from "../../../PicksBoard";
import { PendingPicks, PickSquares, PickSwitches, usePicksDesk } from "../../../picksDesk";
import { FoCard, type DeskProps } from "./deskParts";

const TEAM_ROUNDS = 3;

export function DeskPicks({ fo }: { fo: DeskProps }) {
  const { page, leagueId } = fo;
  const d = usePicksDesk(leagueId, page.teams.map((t) => ({ id: t.franchiseId, name: t.name, manager: t.manager })));
  const [view, setView] = usePicksView(leagueId);
  const { board } = d;
  const card = (body: ReactNode, right?: ReactNode) => (
    <FoCard fo={fo} info={board && <><span>{d.order}</span><span>Each square names the team that holds the pick. The greener it is, the earlier the pick. A navy edge is a pick that was traded, and green words are your own picks.</span></>}>
      <div data-testid="fo-picks">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border px-5 py-2.5"><h3 className="m-0 font-display text-[19px] font-normal leading-none text-secondary dark:text-foreground">Draft Picks</h3>{right && <span className="flex flex-wrap items-center gap-2.5">{right}</span>}</div>
        {body}
      </div>
    </FoCard>
  );
  if (!board) return card(<div className="px-5 py-4 text-[13px] text-muted-foreground">{d.line}</div>);

  const shown = view === "board" ? boardRounds(board) : Math.min(board.rounds, Math.max(TEAM_ROUNDS, shownRounds(board)));
  const rounds = Array.from({ length: shown }, (_, i) => i + 1);
  return card(<>
    <PendingPicks d={d} isCommissioner={page.isCommissioner} />
    {view === "board"
      ? <PickSquares d={d} rounds={shown} me={page.myFranchiseId} head={(s) => `Pick ${s}`} />
      : (
        <div className="-mb-px grid grid-cols-5 overflow-hidden max-[1100px]:grid-cols-4">
          {pickCardOrder(d.frs, page.myFranchiseId).map((x) => {
            const held = board.cells.filter((c) => c.ownerId === x.id), mine = x.id === page.myFranchiseId;
            return (
              <div key={x.id} className={cn("border-b border-r border-border px-3.5 py-3 text-[13px]", mine && "bg-primary/10 shadow-[inset_0_3px_hsl(var(--primary))]")} data-testid={`fo-picks-${x.id}`}>
                <b className="font-semibold">{d.nameOf(x.id)}</b>
                {rounds.map((r) => {
                  const list = held.filter((c) => c.round === r);
                  return (
                    <div key={r} className="mt-1.5 grid grid-cols-[26px_1fr] gap-1.5 text-[12px]">
                      <span className="text-muted-foreground">R{r}</span>
                      <span>{list.length ? list.map((c) => <span key={c.label} className={cn("block", c.used && "line-through")}>{c.label}{c.traded && <b className="font-semibold text-primary"> from {d.abbr(c.originalId)}</b>}</span>) : <span className="text-muted-foreground">None</span>}</span>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    {shown < board.rounds && <div className="border-t border-border bg-muted/60 px-5 py-2 text-[12px] text-muted-foreground"><b className="text-foreground">{shown + 1 === board.rounds ? `Round ${board.rounds}` : `Rounds ${shown + 1} to ${board.rounds}`}</b> Every team holds its own pick</div>}
  </>, <><Segmented label="Picks view" items={[{ key: "board" as const, label: "Board" }, { key: "team" as const, label: "By Team" }]} active={view} onChange={setView} /><PickSwitches d={d} /></>);
}
