/**
 * Draft Picks in the navy frame: the coming draft round by round, each square the team that holds the pick, with one
 * light green that fades as the picks get later so the board reads at a glance. The By Team cards are gone from
 * this page. The board is ../../../picksDesk; where keepers cost a pick it keeps Round Value and the Keeper mark. A
 * league with no picks on file yet draws the draft's open picks from the page itself.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { PicksKeeperPayload } from "@shared/hosted/keeperBoards";
import { boardRounds, pickIsKept } from "@shared/hosted/pickBoard";
import { PendingPicks, PickSquares, PickSwitches, usePicksDesk } from "../../../picksDesk";
import { TryButton } from "../../foParts";
import { openPicksBoard } from "./deskModel";
import { DeskBar, DeskFoot, type DeskProps } from "./deskParts";
import type { FrontCard } from "./KeeperDesk";

export function PicksDesk({ fo, card }: { fo: DeskProps; card: FrontCard }) {
  const { page, leagueId } = fo;
  const d = usePicksDesk(leagueId, page.teams.map((t) => ({ id: t.franchiseId, name: t.name, abbrev: t.abbr, manager: t.manager })), () => openPicksBoard(page));
  const kq = useQuery<PicksKeeperPayload>({ queryKey: [`/api/hosted/leagues/${leagueId}/keeper-outlook?view=picks`], enabled: page.shape.cost === "pick", staleTime: 5 * 60_000 });
  const keep = kq.data?.available ? kq.data : null;
  const [all, setAll] = useState(false);
  const { board } = d;
  if (!board) return card({ children: <div className="px-5 py-4 text-muted-foreground" data-testid="fo-picks">{d.line}</div> });

  const marks = keep && keep.season === board.season ? keep.marks : [];
  const short = boardRounds(board, marks.map((m) => m.round));
  return card({
    info: <><span>{d.order ?? `The open picks of the ${board.season} draft in its projected order. A team's keepers take its other rounds.`}</span><span>Each square names the team that holds the pick. The greener it is, the earlier the pick. A navy edge is a traded pick, and green words are your own picks.</span>{keep && <span>{keep.note}</span>}</>,
    children: (
      <div data-testid="fo-picks">
        <DeskBar title={`${board.season} Draft Picks`}><PickSwitches d={d} /></DeskBar>
        <PendingPicks d={d} isCommissioner={page.isCommissioner} />
        <PickSquares d={d} rounds={all ? board.rounds : short} me={page.myFranchiseId} under={(c) => <>
          {keep?.labels[c.round - 1] && <span className="text-[11px] font-normal text-foreground/75">{keep.labels[c.round - 1]}</span>}
          {!c.used && pickIsKept(marks, c) && <span className="text-[11px] font-bold text-foreground/75" data-testid="pick-keeper-tag">Keeper</span>}
        </>} />
        {board.rounds > short && <DeskFoot><TryButton onClick={() => setAll(!all)}>{all ? `Show ${short} rounds` : `Show all ${board.rounds} rounds`}</TryButton></DeskFoot>}
      </div>
    ),
  });
}
