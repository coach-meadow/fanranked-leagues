/**
 * The phone's Draft screen: where the league's drafts stand with the way into each room and
 * the commissioner's tools (DraftHub), then the first round of the next draft as it would go today.
 */
import { draftHubShows } from "@shared/hosted/draftHub";
import { orderNote } from "@shared/hosted/pickBoard";
import { Card, CardHead } from "../DesktopShell";
import { DraftHub } from "../DraftHub";
import { LeagueFrameProvider } from "../leagueFrame";
import { RankNum, RowBand, TeamRow, TeamTag } from "../teamRows";
import { usePickBoards } from "./PhoneDraftPicks";

export function PhoneDraft({ meta, myFranchiseId, onTeam }: { meta: any; myFranchiseId: string | null; onTeam: (id: string) => void }) {
  const { q, boards, name, logo } = usePickBoards(meta.league.id, meta.franchises);
  const board = boards[0];
  const first = board ? board.cells.filter((c) => c.round === 1).sort((a, b) => a.slot - b.slot) : [];
  const today = board?.orderSource === "standings";
  return (
    <Card>
      <CardHead title="Draft" info={board ? orderNote(board.orderSource, q.data?.basis, board.orderFrom) : undefined} />
      {draftHubShows(meta) && <LeagueFrameProvider value={null}><div className="-mx-4 [&>div]:border-b-0"><DraftHub meta={meta} compact /></div></LeagueFrameProvider>}
      {board && first.length > 0 && <>
        <RowBand>{board.season} First Round{today ? " if the Season Ended Today" : ""}</RowBand>
        {first.map((c) => (
          <TeamRow key={c.slot} mine={c.ownerId === myFranchiseId}>
            <RankNum n={c.slot} />
            <span className="min-w-0 flex-1">
              <TeamTag id={c.ownerId} name={name(c.ownerId)} size={28} logoOf={logo} onTeam={onTeam} />
            </span>
            {c.traded && <span className="shrink-0 text-right text-[12px] font-normal text-muted-foreground">from {name(c.originalId)}</span>}
          </TeamRow>
        ))}
      </>}
    </Card>
  );
}
