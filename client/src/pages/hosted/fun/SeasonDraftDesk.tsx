/**
 * A past season's Draft on the desktop: the first six rounds as a board, a column a team, with the rest
 * a click away here and in Drafts. An auction has no board, so each team's five dearest players show instead. The phone
 * keeps PastDraft.
 */
import { useMemo, useState } from "react";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { draftTeamPicks, importedDraftDetail, importedDraftId, type DraftHistoryDetail } from "@shared/hosted/draftHistory";
import { fmtMoney } from "@shared/hosted/money";
import { ordinal } from "@shared/hosted/ordinal";
import { plural } from "@shared/words";
import { TeamBadge } from "@/components/ui/team-badge";
import { finishedBoardView, leagueBoardView } from "@/components/draft/room/leagueBoardView";
import { DraftCards } from "./DraftCards";
import { boardStateOf } from "./draftParts";
import { ShowAllRow, useShowAll } from "./historyDesk";
import { LoadError, SeasonBody } from "./AppShell";
import { Card, CardHead, DeskTable } from "./DesktopShell";
import { useSeasonDraft } from "./historyQueries";
import { FRAME_CELL, FRAME_TH, MY_ROW, Segmented } from "./leagueFrame";
import { TeamMark } from "./leagueTeamParts";
import type { HistoryDraft } from "@shared/hosted/historyShapes";
import { draftRoundCell } from "@shared/hosted/historyParts";
import type { SeasonFinalProps } from "./SeasonFinal";

/** Rounds the board opens on. */
const ROUNDS = 6;
/** Prices a team shows in an auction. */
const PRICES = 5;
const SHOW = [{ key: "all" as const, label: "All Picks" }, { key: "mine" as const, label: "My Picks" }];

function Board({ d, order, mine }: { d: DraftHistoryDetail; order: number[]; mine: string | null }) {
  const view = useMemo(() => finishedBoardView(leagueBoardView(boardStateOf(d, order, mine ? d.teams.findIndex((t) => t.franchiseId === mine) : -1))), [d, order, mine]);
  const s = useShowAll(view.rounds, ROUNDS);
  return (
    <>
      <DraftCards d={d} order={order} view={view} rounds={s.shown} color="plain" />
      <ShowAllRow s={s} n={ROUNDS} total={view.rounds.length} unit="rounds" />
    </>
  );
}

/** An auction: each team's dearest players across. */
function Prices({ d, mine, flogo, onTeam }: { d: DraftHistoryDetail; mine: string | null } & Pick<SeasonFinalProps, "flogo" | "onTeam">) {
  const col = Array.from({ length: PRICES }, (_, i) => i);
  const edge = (i: number) => (i === PRICES - 1 ? `pl-2.5 ${FRAME_CELL.navy.last}` : "px-2.5");
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead><tr><th className={`${FRAME_CELL.navy.first} ${FRAME_TH.navy} border-b py-2 pr-2.5 text-left text-[12px] font-bold`}>Team</th>{col.map((i) => <th key={i} className={`${edge(i)} ${FRAME_TH.navy} border-b py-2 text-left text-[12px] font-bold`}>{ordinal(i + 1)} Price</th>)}</tr></thead>
        <tbody>{d.teams.map((t, n) => {
          const top = draftTeamPicks(d, n).slice(0, PRICES);
          return (
            <tr key={t.key} className={mine && t.franchiseId === mine ? MY_ROW : n % 2 ? "bg-card" : ""}>
              <td className={`${FRAME_CELL.navy.first} border-b border-border/70 py-2.5 pr-2.5 text-[13px]`}><TeamMark id={t.franchiseId} name={t.name} logo={t.franchiseId ? flogo(t.franchiseId) : null} onTeam={onTeam} muted={!t.franchiseId} /></td>
              {col.map((i) => { const p = top[i]; return <td key={i} className={`${edge(i)} border-b border-border/70 py-2.5 text-[13px]`}>{p ? <><span className="block whitespace-nowrap font-semibold">{p.name}</span><span className="mt-0.5 flex items-center gap-1.5 text-[12px] font-normal text-muted-foreground">{p.cost != null ? fmtMoney(p.cost) : "-"} · {p.positions[0] ?? "-"}{p.club && <TeamBadge team={p.club} className="text-[11px]" />}</span></> : <span className="text-muted-foreground">-</span>}</td>; })}
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

/** Picks one to a line: the viewer's own, or every pick of a draft that makes no board (then with its team). */
function PickTable({ draft, only, me, flogo, onTeam }: { draft: HistoryDraft; only: string | null; me: string | null } & Pick<SeasonFinalProps, "flogo" | "onTeam">) {
  const picks = only ? draft.picks.filter((p) => p.franchiseId === only) : draft.picks;
  return (
    <DeskTable
      cols={[{ key: "round", label: "Round", align: "r", width: "80px" }, { key: "pick", label: "Pick", align: "r", width: "80px" }, { key: "player", label: "Player" }, ...(only ? [] : [{ key: "team", label: "Team" }]), ...(draft.auction ? [{ key: "cost", label: "Price", align: "r" as const, width: "90px" }] : [])]}
      rows={picks.map((p) => ({
        key: String(p.pick), className: `[&>td]:!py-[7px] ${!only && p.franchiseId && p.franchiseId === me ? MY_ROW : ""}`,
        cells: {
          round: draftRoundCell(p.round, draft.auction), pick: p.pick, cost: p.cost != null ? fmtMoney(p.cost) : "-",
          player: <span className="flex items-center gap-1.5"><b className="font-semibold">{p.name}</b><span className="text-[12px] text-muted-foreground">{p.position}</span>{p.team && <TeamBadge team={p.team} size={{ fontSize: 11 }} />}</span>,
          team: <TeamMark id={p.franchiseId} name={p.teamName} logo={p.franchiseId ? flogo(p.franchiseId) : null} onTeam={onTeam} muted={!p.franchiseId} />,
        },
      }))} />
  );
}

export function SeasonDraftDesk({ leagueId, season, myFranchiseId, flogo, onTeam, onOpen }: Pick<SeasonFinalProps, "leagueId" | "season" | "myFranchiseId" | "flogo" | "onTeam"> & { /** Opens this draft in the hub's Drafts view. */ onOpen: () => void }) {
  const q = useSeasonDraft(leagueId, season);
  const [state, setState] = useState<{ season: number; show: "all" | "mine" }>({ season, show: "all" });
  const show = state.season === season ? state.show : "all";
  const draft = q.data?.draft ?? null;
  const d = useMemo(() => (draft?.picks.length ? importedDraftDetail({ id: importedDraftId(season), season, name: draft.auction ? "Auction Draft" : "Draft", auction: draft.auction, rounds: draft.rounds, picks: draft.picks.length, at: draft.draftAt ?? null }, draft) : null), [draft, season]);
  const hasMine = !!myFranchiseId && !!draft?.picks.some((p) => p.franchiseId === myFranchiseId);
  const line = (words: string) => <p className="px-5 py-4 text-[13px] text-muted-foreground">{words}</p>;
  const facts = d && draft ? [
    d.draft.auction ? "Auction" : d.order ? (d.orderType === "linear" ? "Linear" : "Snake") : null,
    d.draft.auction || !draft.rounds ? plural(draft.picks.length, "pick") : plural(draft.rounds, "round"),
    draft.draftAt ? fmtIsoMonthDay(draft.draftAt.slice(0, 10)) : null,
  ].filter(Boolean).join(" · ") : null;
  // Picks that make no board (uneven rounds, an unknown order) list one by one, as My Picks does.
  const table = draft && <PickTable draft={draft} only={show === "mine" ? myFranchiseId : null} me={myFranchiseId} flogo={flogo} onTeam={onTeam} />;
  return (
    <Card>
      <CardHead title={`${season} Draft`} info={d?.order ? <span>A column is the team that held most of its picks. A team named in bold under a pick made it in another team&#39;s column.</span> : undefined} right={d ? <>
        <span className="text-[12px] text-muted-foreground">{facts}</span>
        {hasMine && <Segmented label="Picks shown" items={SHOW} active={show} onChange={(k) => setState({ season, show: k })} />}
        <button type="button" onClick={onOpen} className="text-[12px] font-semibold text-primary hover:underline">Open in Drafts</button>
      </> : undefined} />
      {q.isLoading ? line(`Loading ${season}.`) : q.isError ? <LoadError pad="px-5" error={q.error} retry={() => q.refetch()} /> : !d ? line(`No draft is stored for ${season}.`) : (
        <SeasonBody busy={q.isPlaceholderData}>
          {show === "mine" ? table : d.draft.auction ? <Prices d={d} mine={myFranchiseId} flogo={flogo} onTeam={onTeam} /> : d.order ? <Board key={season} d={d} order={d.order} mine={myFranchiseId} /> : table}
        </SeasonBody>
      )}
    </Card>
  );
}
