/**
 * The league player card's Rankings tab: what everyone thinks of him. Four tiles
 * (Staff Board, Dynasty Consensus, Redraft Consensus, Market ADP), the views (Dynasty, Redraft, ADP by Site), then every
 * board by name with a link to its own page, its rank, the day it set that rank and its 30-day move (stale boards gray,
 * tagged with why the consensus leaves them out), beside Rank Over Time and What Moved.
 *
 * Its reads, each loaded with the tab and none added to the card's profile read: the player page's first read
 * (GET /api/players/page/:id: header, summary, boards, staff history), the board history and board moves for the view
 * (GET /api/players/:id/board-history, /board-moves), and his market ADP (GET /api/players/:id/market-adp, adpHistory.ts playerMarketAdp: the blend
 * the draft room uses). The card's player id is FanRanked's in a hosted league and in a synced league's look alike, so
 * these public reads need no league. Every figure and word comes from shared/baseball/playerRankings.ts.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { BoardHistory, BoardMoves, PlayerPagePayload } from "@shared/baseball/playerPage";
import type { PlayerMarketAdp } from "@shared/hosted/cardOverview";
import { cardBoardRowsOf, cardRankChartOf, expertRowsOf, rankTilesOf, rankViewChipsOf, whatMovedOf, adpText, type CardMarketAdp, type CardRankView } from "@shared/baseball/playerRankings";
import { shortDate } from "@shared/playerStatsCard";
import { playerKeys, usePlayerBoardHistory, usePlayerBoardMoves } from "@/hooks/queries/players";
import { SOURCE_LINK_REL } from "@/components/rankings/sourceCredit";
import { ChartLegend, TimeChart, chartVars } from "@/components/player/TimeChart";
import { Loading, LoadError } from "../AppShell";
import { CardChip, CardHead, CardNote, CardTile, CardTiles, TABLE, TD, TH } from "./parts";

const NAVY = "var(--pp-navy)";
const RED = "hsl(var(--destructive))";
export const MODE_WORD: Record<"dynasty" | "season_long", string> = { dynasty: "dynasty", season_long: "redraft" };

type StaffTakes = { takes?: { rank: number; updatedAt: string; history: { date: string; rank: number }[] }[] };

/** The tab's reads, the view picked, the view choices and the four tiles, for either card's look of them. */
export function useCardRankings(playerId: string) {
  const page = useQuery<PlayerPagePayload<StaffTakes>>({ queryKey: playerKeys.page(playerId, "baseball"), staleTime: 5 * 60_000 });
  const adpQ = useQuery<{ adp: PlayerMarketAdp | null }>({ queryKey: playerKeys.marketAdp(playerId), staleTime: 10 * 60_000 });
  const marketAdp: CardMarketAdp | undefined = adpQ.data ? adpQ.data.adp ?? { adp: null, sites: [] } : undefined;
  const [picked, setPicked] = useState<CardRankView | null>(null);
  const p = page.data;
  const chips = p ? rankViewChipsOf(p.comparison, marketAdp) : [];
  const view: CardRankView = picked ?? chips.find((c) => !c.off)?.key ?? "dynasty";
  const boardMode: "dynasty" | "season_long" = view === "season_long" ? "season_long" : "dynasty";
  const boards = view !== "adp" && !!p;
  const history = usePlayerBoardHistory<BoardHistory>(playerId, boardMode, { enabled: boards, staleTime: 10 * 60_000 });
  const moves = usePlayerBoardMoves<BoardMoves>(playerId, boardMode, { enabled: boards, staleTime: 10 * 60_000 });
  const take = p?.staffTakes?.takes?.[0];
  const staffHistory = take ? (take.history.length ? take.history : [{ date: take.updatedAt, rank: take.rank }]) : [];
  const tiles = p ? rankTilesOf({ header: p.header, summary: p.summary, comparison: p.comparison, staffHistory, adp: marketAdp }) : [];
  return { page, p, marketAdp, chips, view, setPicked, boardMode, history, moves, tiles } as const;
}

export function RankingsTab({ playerId }: { playerId: string }) {
  const { page, p, marketAdp, chips, view, setPicked, boardMode, history, moves, tiles } = useCardRankings(playerId);

  if (page.isLoading) return <Loading pad="px-0" />;
  if (page.error || !p) return <LoadError pad="px-0" error={page.error ?? new Error("No rankings for him.")} retry={() => page.refetch()} />;

  const offLines = chips.filter((c) => c.off);

  return (
    <div className={`flex flex-col gap-[18px] ${chartVars}`} data-testid="card-tab-rankings">
      <CardTiles>{tiles.map((t) => <CardTile key={t.label} label={t.label} value={t.value} sub={t.sub} tone={t.staff ? "pos" : null} />)}</CardTiles>
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap gap-2">{chips.map((c) => <CardChip key={c.key} on={view === c.key} off={!!c.off} onClick={() => setPicked(c.key)}>{c.label}</CardChip>)}</div>
        {offLines.map((c) => <CardNote key={c.key}>{c.off}</CardNote>)}
      </div>
      {view === "adp" ? <AdpBySite adp={marketAdp} /> : <BoardsView mode={boardMode} p={p} history={history} moves={moves} />}
    </div>
  );
}

function BoardsView({ mode, p, history, moves }: { mode: "dynasty" | "season_long"; p: PlayerPagePayload<StaffTakes>; history: ReturnType<typeof usePlayerBoardHistory<BoardHistory>>; moves: ReturnType<typeof usePlayerBoardMoves<BoardMoves>> }) {
  const list = mode === "dynasty" ? p.comparison.dynastyRankings : p.comparison.seasonLongRankings;
  const rows = cardBoardRowsOf(expertRowsOf(list, mode), history.data?.boards ?? [], moves.data?.rows ?? [], mode);
  const chart = history.data ? cardRankChartOf(history.data) : null;
  const moved = whatMovedOf(moves.data);
  const year = history.data?.start.slice(0, 4) ?? "";
  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
      <div className="flex min-w-0 flex-col gap-2 lg:flex-[1.25_1_0%]">
        <CardHead title="Every Board" note="each name links to that board" />
        <div className="overflow-x-auto">
          <table className={TABLE}>
            <thead><tr><th scope="col" className={`${TH} w-[44%] !text-left`}>Board</th><th scope="col" className={`${TH} w-[14%]`}>Rank</th><th scope="col" className={`${TH} w-[16%]`}>Rank Set</th><th scope="col" className={`${TH} w-[26%]`}>30-Day Move</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.stale ? "text-muted-foreground" : undefined} data-testid={`card-board-${r.id}`}>
                  <td className={`${TD} !text-left font-semibold`}>{r.url ? <a href={r.url} target="_blank" rel={SOURCE_LINK_REL} className="hover:text-primary hover:underline">{r.name}</a> : r.name}</td>
                  <td className={`${TD} font-bold`}>{r.rank == null ? "NR" : `#${r.rank}`}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.rankSet ? shortDate(r.rankSet) : "-"}</td>
                  <td className={TD}>
                    {r.staleTag
                      ? <span className="inline-block whitespace-nowrap rounded-full bg-muted px-[7px] py-0.5 text-[10.5px] font-bold text-muted-foreground">{r.staleTag}</span>
                      : <span className={`whitespace-nowrap font-semibold ${r.move.tone === "up" ? "text-primary" : r.move.tone === "down" ? "text-destructive" : "text-muted-foreground"}`}>{r.move.text}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <CardNote>{`No ${MODE_WORD[mode]} board ranks him yet.`}</CardNote>}
      </div>
      <div className="flex min-w-0 flex-col gap-2 lg:flex-[1_1_0%]">
        <CardHead title="Rank Over Time" note={year ? `${year}, ${MODE_WORD[mode]} boards` : undefined} />
        {history.isLoading ? <Loading pad="px-0" /> : history.error ? <LoadError pad="px-0" error={history.error} retry={() => history.refetch()} />
          : !chart || chart.line.every((pt) => pt.value == null) ? <CardNote>{`No ${MODE_WORD[mode]} board has ranked him this season.`}</CardNote>
          : (
            <>
              <TimeChart start={history.data!.start} end={history.data!.end} scale={{ kind: "rank" }} height={200} fmt={(v) => `#${Math.round(v)}`} compact
                ariaLabel={`${MODE_WORD[mode]} rank over ${year}${chart.pins.map((pin) => `, ${pin.tone === "low" ? "low" : "best"} ${pin.label}`).join("")}`}
                lines={[{ key: "line", label: chart.lineName, color: NAVY, width: 2.5, points: chart.line }]}
                bands={[{ key: "band", color: NAVY, opacity: 0.08, points: chart.band }]}
                pins={chart.pins.map((pin) => ({ date: pin.date, value: pin.value, label: pin.label, color: pin.tone === "low" ? RED : NAVY }))} />
              <ChartLegend items={[{ label: chart.lineName, color: NAVY }, { label: "Highest to Lowest Board", color: NAVY, band: true }]} />
            </>
          )}
        <div className="h-2" />
        <CardHead title="What Moved" />
        {moves.isLoading ? <Loading pad="px-0" /> : moves.error ? <LoadError pad="px-0" error={moves.error} retry={() => moves.refetch()} /> : (
          <div className="flex flex-col">
            {moved.boards.length === 0 && <div className="border-b border-border/60 py-[7px] text-[12.5px] text-muted-foreground">{moved.empty}</div>}
            {moved.boards.map((b) => <div key={b.name} className="border-b border-border/60 py-[7px] text-[12.5px]"><b>{b.name}</b> {b.text}</div>)}
            {moved.average && <div className="py-[7px] text-[12.5px]"><b>Average Board Rank</b> {moved.average}</div>}
          </div>
        )}
        <CardNote>Gray boards are stale: their list has not changed inside the window the consensus allows, so the consensus leaves them out. Rank Set is the day each board last moved him.</CardNote>
      </div>
    </div>
  );
}

function AdpBySite({ adp }: { adp: CardMarketAdp | undefined }) {
  if (!adp) return <Loading pad="px-0" />;
  return (
    <div className="flex max-w-[560px] flex-col gap-2">
      <CardHead title="ADP by Site" note="each site's own average draft position" />
      <table className={TABLE}>
        <thead><tr><th scope="col" className={`${TH} w-[44%] !text-left`}>Site</th><th scope="col" className={`${TH} w-[24%]`}>ADP</th><th scope="col" className={`${TH} w-[32%]`}>As Of</th></tr></thead>
        <tbody>
          {adp.sites.map((s) => <tr key={s.site}><td className={`${TD} !text-left font-semibold`}>{s.site}</td><td className={`${TD} font-bold`}>{adpText(s.adp)}</td><td className={TD}>{s.asOf ? shortDate(s.asOf) : "-"}</td></tr>)}
          {adp.adp != null && <tr><td className={`${TD} !text-left font-bold`}>Draft Room Blend</td><td className={`${TD} font-bold`}>{adpText(adp.adp)}</td><td className={TD} /></tr>}
        </tbody>
      </table>
      <CardNote>The draft room's ADP is NFBC's where NFBC has one, else the mean of the other current sites.</CardNote>
    </div>
  );
}
