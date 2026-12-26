/**
 * The Overview in the offseason: six rank tiles; on the
 * left his last season in this league's categories, his Statcast profile and the leagues he is in; on the right where
 * the boards have him, Frank's seven-year window and the latest on him. Layout only: shared/hosted/cardOverview.ts
 * says every figure and word.
 */
import type { CSSProperties } from "react";
import { SOURCE_LINK_REL } from "@shared/rankings/sourceCredit";
import { boardMoves, boardStrip, latestItems, leagueRows, rankTiles, seasonCategoryLine, sevenWindow, statcastBars, type BoardStrip } from "@shared/hosted/cardOverview";
import type { ScoringContext } from "@shared/hosted/scoringFormats";
import { Head, LatestList, PctBar, Pending, Safe, SHADE_CLASS, TABLE, LinkTo, TD, TH, Tile } from "./parts";
import type { OverviewReads } from "./reads";

export interface OffseasonProps {
  reads: OverviewReads;
  leagueId: string;
  pitcher: boolean;
  cats: readonly string[];
  sctx: ScoringContext;
  season: number;
  /** The card's season value here (`values`) and the season it is of. */
  values: { dollars: number; rank: number | null } | null;
  valuesSeason: number | null;
  /** Who has him here, or his draft status ("Available"). */
  status: string;
  /** A handler that opens another tab of the card, or null when the card has no such tab. */
  link: (tab: string) => (() => void) | null;
}

export function OffseasonOverview(p: OffseasonProps) {
  const r = p.reads;
  const page = r.page.data;
  const kind = p.pitcher ? "pitching" : "hitting";
  const rows = p.pitcher ? r.stats.data?.pitchingSeasons : r.stats.data?.hittingSeasons;
  const pcts = r.percentiles.data?.[kind];
  const tiles = rankTiles({
    page, adp: r.adp.data?.adp ?? null, league: p.values, leagueSeason: p.valuesSeason, seven: r.seven.data,
    loaded: { page: !!page, adp: !!r.adp.data, seven: !!r.seven.data },
  });
  const line = seasonCategoryLine({ cats: p.cats, pitcher: p.pitcher, sctx: p.sctx, season: p.season, rows, percentiles: pcts, box: r.box.data });
  const bars = statcastBars({ pitcher: p.pitcher, season: p.season, rows, percentiles: pcts });
  const strip = boardStrip({ history: r.boards.data, page });
  const seven = sevenWindow(r.seven.data, r.ages.data);
  const latest = latestItems({ news: r.news.data?.items, articles: r.articles.data?.articles, moves: boardMoves(r.boards.data, page) });
  const leagues = leagueRows({ leagueId: p.leagueId, status: p.status, dollars: p.values?.dollars, mine: r.mine.data });
  const cols = Math.min(9, Math.max(1, line?.tiles.length ?? 1));
  // On a phone more than five tiles split into two even rows.
  const phoneCols = cols > 5 ? Math.ceil(cols / 2) : cols;

  return (
    <div className="flex flex-col gap-[18px]" data-testid="overview-offseason">
      <Safe>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" data-testid="overview-rank-tiles">
          {tiles.map((t) => <Tile key={t.label} t={t} />)}
        </div>
      </Safe>
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-col gap-2 lg:flex-[1.15_1_0]">
          <Safe>
            {/* No playing-time note beside the title, so the title holds one line on a phone. */}
            <Head title={`${p.season} in This League's Categories`} />
            {line && !r.box.isLoading ? (
              // A short last row sits centered under the full one, so the tiles are a wrapping row of fixed widths.
              <div className="flex flex-wrap justify-center gap-1.5" style={{ "--cat-cols": cols, "--cat-cols-phone": phoneCols } as CSSProperties}>
                {line.tiles.map((t) => <div key={t.cat} className="w-[calc((100%_-_(var(--cat-cols-phone)_-_1)*0.375rem)/var(--cat-cols-phone))] sm:w-[calc((100%_-_(var(--cat-cols)_-_1)*0.375rem)/var(--cat-cols))]"><Tile t={{ label: t.label, value: t.value, sub: null, tone: null }} big={20} bandClass={t.band ? SHADE_CLASS[t.band] : undefined} /></div>)}
              </div>
            ) : r.box.isLoading ? <Pending q={r.box} what="his season" /> : r.stats.isLoading || r.stats.isError ? <Pending q={r.stats} what="his season" /> : <div className="text-[12px] text-muted-foreground">No MLB line for him in {p.season}.</div>}
          </Safe>
          <div className="h-1.5" />
          <Safe>
            <Head title="Statcast Profile" right={`${p.season} percentiles`} />
            {bars.length ? <div className="flex flex-col gap-[7px]">{bars.map((b) => <PctBar key={b.label} b={b} />)}</div>
              : r.percentiles.isLoading || r.percentiles.isError ? <Pending q={r.percentiles} what="his Statcast profile" /> : <div className="text-[12px] text-muted-foreground">No Statcast profile for him in {p.season}.</div>}
          </Safe>
          <div className="h-1.5" />
          <Safe>
            <Head title="In Your Leagues" />
            <table className={TABLE}>
              <thead><tr><th scope="col" className={`${TH} w-[46%] !text-left`}>League</th><th scope="col" className={`${TH} w-[34%] !text-left`}>On</th><th scope="col" className={`${TH} w-[20%]`}>Value</th></tr></thead>
              <tbody>
                {leagues.map((l) => (
                  <tr key={l.league + l.on} data-testid="overview-league-row">
                    <td className={`${TD} whitespace-normal !text-left font-semibold`}>{l.href ? <a href={l.href} className="hover:text-primary hover:underline">{l.league}</a> : l.league}</td>
                    <td className={`${TD} whitespace-normal !text-left`}>{l.on}</td>
                    <td className={TD}>{l.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Safe>
        </div>
        <div className="flex min-w-0 flex-col gap-2 lg:flex-[1_1_0]">
          <Safe>
            <Head title="Where the Boards Have Him" right="gray: not updated lately" />
            {strip ? <BoardDots strip={strip} /> : <Pending q={r.boards} what="the boards" />}
            {strip?.read && <div className="text-[11.5px] leading-[1.45] text-muted-foreground" data-testid="overview-boards-read">{strip.read}</div>}
            {!strip && !r.boards.isLoading && !r.boards.isError && <div className="text-[12px] text-muted-foreground">No dynasty board ranks him.</div>}
          </Safe>
          <div className="h-1.5" />
          <Safe>
            <Head title="Seven-Year Window" right={seven?.note} />
            {seven ? <SevenBars w={seven} /> : r.seven.isLoading || r.seven.isError ? <Pending q={r.seven} what="The seven projected years" /> : <div className="text-[12px] text-muted-foreground">Not in the seven-year set.</div>}
          </Safe>
          <div className="h-1.5" />
          <Safe>
            <Head title="Latest" right={<LinkTo label="All News" on={p.link("news")} />} />
            {r.news.isLoading && r.articles.isLoading ? <Pending q={r.news} what="the latest" /> : <LatestList items={latest} />}
          </Safe>
        </div>
      </div>
    </div>
  );
}

/** A dot per board on one axis (stale boards gray), the consensus marker, and every board's name linked under it. */
export function BoardDots({ strip }: { strip: BoardStrip }) {
  const c = strip.consensus;
  return (
    <>
      <div className="relative mx-2 mb-1.5 mt-1 h-[84px]" data-testid="overview-board-strip">
        <div className="absolute inset-x-0 bottom-3 h-0.5 bg-border" />
        {c && <>
          <span className="absolute bottom-3 h-[66px] w-0.5 bg-primary" style={{ left: `calc(${c.pos}% - 1px)` }} />
          {/* The label reads to the right of the marker, or to its left near the strip's end so it stays inside. */}
          <span className="absolute top-0 whitespace-nowrap text-[10.5px] font-bold text-primary" style={c.pos > 70 ? { right: `calc(${100 - c.pos}% + 4px)` } : { left: `calc(${c.pos}% + 4px)` }}>Consensus #{c.rank}</span>
        </>}
        {strip.dots.map((d) => <span key={d.sourceId} title={`${d.name} #${d.rank}`} className={`absolute h-3 w-3 rounded-full border-2 border-card ${d.stale ? "bg-[#C3C9D6] dark:bg-muted-foreground/50" : "bg-secondary dark:bg-foreground"}`} style={{ left: `calc(${d.pos}% - 6px)`, bottom: 14 + d.level * 11 }} />)}
        {strip.ticks.map((t) => <span key={t.value} className="absolute -bottom-1 w-4 text-center text-[10px] text-muted-foreground" style={{ left: `calc(${t.pos}% - 8px)` }}>{t.value}</span>)}
      </div>
      <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11.5px]" data-testid="overview-board-names">
        {strip.dots.map((d) => (
          <span key={d.sourceId} className={d.stale ? "text-muted-foreground" : undefined}>
            #{d.rank} {d.url ? <a href={d.url} target="_blank" rel={SOURCE_LINK_REL} className="font-semibold underline-offset-2 hover:text-primary hover:underline">{d.name}</a> : <span className="font-semibold">{d.name}</span>}
          </span>
        ))}
      </div>
    </>
  );
}

/** One bar per season, the value on top and the season and his age under it; the peak season darker. */
export function SevenBars({ w }: { w: NonNullable<ReturnType<typeof sevenWindow>> }) {
  const H = 70;
  return (
    <div className="flex items-end gap-1.5" data-testid="overview-seven-bars">
      {w.bars.map((b) => (
        <div key={b.season} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1" style={{ height: H + 52 }}>
          <span className="text-[11px] font-bold">{b.value}</span>
          <div className={`w-[70%] rounded-t ${b.peak ? "bg-[color:var(--brand-deep)]" : "bg-primary"}`} style={{ height: Math.max(2, Math.round(b.share * H)) }} />
          <span className="text-[11px] font-semibold">{b.season}</span>
          {b.age && <span className="text-[10px] text-muted-foreground">{b.age}</span>}
        </div>
      ))}
    </div>
  );
}
