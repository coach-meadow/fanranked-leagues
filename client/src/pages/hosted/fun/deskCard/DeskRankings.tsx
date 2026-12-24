/**
 * The desktop hosted card's Rankings: the four figures, every board by name linked to its own
 * page, and beside it the average over the year and what moved. The reads, the views and every word are the other
 * card's (cardTabs/RankingsTab.tsx, shared/baseball/playerRankings.ts).
 */
import { adpText, cardBoardRowsOf, cardRankChartOf, expertRowsOf, whatMovedColumnsOf } from "@shared/baseball/playerRankings";
import { shortDate } from "@shared/playerStatsCard";
import { SOURCE_LINK_REL } from "@/components/rankings/sourceCredit";
import { chartVars, TimeChart } from "@/components/player/TimeChart";
import { Loading, LoadError } from "../AppShell";
import { MODE_WORD, useCardRankings } from "../cardTabs/RankingsTab";
import { KeyMark, Segmented } from "../leagueFrame";
import { CardTable, COLUMN, Figures, Line, LINK, MUTED_LINE, Sec, TWO_COL } from "./parts";

const NAVY = "var(--pp-navy)";

export function DeskRankings({ playerId }: { playerId: string }) {
  const s = useCardRankings(playerId);
  if (s.page.isLoading) return <Loading pad="px-0" />;
  if (s.page.error || !s.p) return <LoadError pad="px-0" error={s.page.error ?? new Error("No rankings for him.")} retry={() => s.page.refetch()} />;
  const off = s.chips.filter((c) => c.off);
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)] gap-5 ${chartVars}`} data-testid="card-tab-rankings">
      <Figures items={s.tiles.map((t) => ({ label: t.label, value: t.value, sub: t.sub, tone: t.staff ? "pos" : null }))} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-muted-foreground">
        <Segmented label="Boards shown" items={s.chips.filter((c) => !c.off).map((c) => ({ key: c.key, label: c.label }))} active={s.view} onChange={s.setPicked} />
        {off.map((c) => <span key={c.key}>{c.off}</span>)}
      </div>
      {s.view === "adp" ? <Adp s={s} /> : <Boards s={s} />}
    </div>
  );
}
type State = ReturnType<typeof useCardRankings>;

function Boards({ s }: { s: State }) {
  const { p, boardMode: mode, history, moves } = s;
  const word = MODE_WORD[mode];
  const rows = cardBoardRowsOf(expertRowsOf(mode === "dynasty" ? p!.comparison.dynastyRankings : p!.comparison.seasonLongRankings, mode), history.data?.boards ?? [], moves.data?.rows ?? [], mode);
  const chart = history.data ? cardRankChartOf(history.data) : null;
  const moved = whatMovedColumnsOf(moves.data);
  const year = history.data?.start.slice(0, 4) ?? "";
  return (
    <div className={TWO_COL}>
      <Sec title="Every Board" info={<><span>Gray boards are stale: their list has not changed inside the window the consensus allows, so the consensus leaves them out.</span><span>Rank Set is the day each board last moved him. Each name links to that board.</span></>}>
        {rows.length === 0 ? <div className={MUTED_LINE}>{`No ${word} board ranks him yet.`}</div> : (
          <CardTable label="Every board's rank" cols={[{ key: "board", label: "Board", w: "40%", right: false }, { key: "rank", label: "Rank", w: "11%", right: true }, { key: "set", label: "Rank Set", w: "15%", right: true }, { key: "move", label: "30-Day Move", w: "34%", right: true }]}
            rows={rows.map((r) => ({ key: r.id, testId: `card-board-${r.id}`, cells: {
              board: { v: r.url ? <a href={r.url} target="_blank" rel={SOURCE_LINK_REL} className={LINK}>{r.name}</a> : <b className="font-semibold">{r.name}</b>, cls: r.stale ? "opacity-70" : "" },
              rank: { v: r.rank == null ? "NR" : `#${r.rank}`, cls: `font-semibold ${r.stale ? "text-muted-foreground" : ""}` },
              set: { v: r.rankSet ? shortDate(r.rankSet) : "-", cls: r.stale ? "text-muted-foreground" : "" },
              move: r.staleTag ? { v: r.staleTag, cls: "whitespace-nowrap text-[12px] text-muted-foreground" } : { v: r.move.tone === "even" ? "Even" : r.move.text, cls: r.move.tone === "up" ? "font-semibold text-primary" : r.move.tone === "down" ? "font-semibold text-destructive" : "text-muted-foreground" },
            } }))} />
        )}
      </Sec>
      <div className={COLUMN}>
        <Sec title="Rank Over Time" right={year ? `${year}, ${word} boards` : undefined} info={chart && <><KeyMark style={{ background: NAVY }}>{chart.lineName}</KeyMark><KeyMark style={{ background: NAVY, opacity: 0.18 }}>Highest to Lowest Board</KeyMark></>}>
          <div className="pt-2.5">
            {history.isLoading ? <Loading pad="px-0" /> : history.error ? <LoadError pad="px-0" error={history.error} retry={() => history.refetch()} />
              : !chart || chart.line.every((x) => x.value == null) ? <div className={MUTED_LINE}>{`No ${word} board has ranked him this season.`}</div>
              : <TimeChart start={history.data!.start} end={history.data!.end} scale={{ kind: "rank" }} height={250} fmt={(v) => `#${Math.round(v)}`} compact axisPx={11}
                  ariaLabel={`${word} rank over ${year}${chart.pins.map((x) => `, ${x.tone === "low" ? "low" : "best"} ${x.label}`).join("")}`}
                  lines={[{ key: "line", label: chart.lineName, color: NAVY, width: 2.5, points: chart.line }]}
                  bands={[{ key: "band", color: NAVY, opacity: 0.12, points: chart.band }]}
                  pins={chart.pins.map((x) => ({ date: x.date, value: x.value, label: x.label, place: x.tone === "low" ? "below" as const : "above" as const, color: x.tone === "low" ? "hsl(var(--destructive))" : "hsl(var(--primary))" }))} />}
          </div>
        </Sec>
        <Sec title="What Moved" right={moved.since ?? undefined}>
          {moves.isLoading ? <Loading pad="px-0" /> : moves.error ? <LoadError pad="px-0" error={moves.error} retry={() => moves.refetch()} /> : <>
            {moved.empty && <div className={MUTED_LINE}>{moved.empty}</div>}
            {moved.rows.map((r) => <Line key={r.name}><b className="min-w-0 flex-1 font-semibold">{r.name}</b><span className="whitespace-nowrap tabular-nums">{r.change}</span></Line>)}
          </>}
        </Sec>
      </div>
    </div>
  );
}

function Adp({ s }: { s: State }) {
  const adp = s.marketAdp;
  if (!adp) return <Loading pad="px-0" />;
  return (
    <div className="max-w-[560px]">
      <Sec title="ADP by Site" info={<span>Each site's own average draft position. The draft room's ADP is NFBC's where NFBC has one, else the mean of the other current sites.</span>}>
        <CardTable label="ADP by site" cols={[{ key: "site", label: "Site", w: "50%", right: false }, { key: "adp", label: "ADP", w: "25%", right: true }, { key: "asOf", label: "As Of", w: "25%", right: true }]}
          rows={[...adp.sites.map((x) => ({ key: x.site, cells: { site: <b className="font-semibold">{x.site}</b>, adp: { v: adpText(x.adp), cls: "font-semibold" }, asOf: x.asOf ? shortDate(x.asOf) : "-" } })), ...(adp.adp != null ? [{ key: "blend", tone: "me" as const, cells: { site: "Draft Room Blend", adp: adpText(adp.adp), asOf: "-" } }] : [])]} />
      </Sec>
    </div>
  );
}
