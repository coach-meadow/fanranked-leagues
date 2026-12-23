/**
 * The Overview in season: Right Now (form, next game, this week, a
 * milestone or his season), Stats by Range shaded against his own season pace, then on the left the week ahead, his
 * splits and his recent games, and on the right the latest on him, his Statcast percentiles, who has him here and his
 * rankings. Layout only: shared/hosted/cardOverviewInSeason.ts and cardOverview.ts say every figure and word.
 */
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { boardMoves, etClock, latestItems, statcastBars } from "@shared/hosted/cardOverview";
import { dynastyMoveText, formTile, fourthTile, leagueTiles, nextGameTile, rangeColumns, rangeLines, recentColumns, recentGames, splitTiles, thisWeekTile, weekGames, type OverviewLogGame, type OverviewRange, type OverviewScheduleGame, type OverviewSplit } from "@shared/hosted/cardOverviewInSeason";
import type { ScoringContext } from "@shared/hosted/scoringFormats";
import { fmtDay } from "../AppShell";
import { Head, LatestList, LEAGUE_HEAD, PctBar, Pending, Safe, SHADE_CLASS, TABLE, LinkTo, TD, TH, Tile } from "./parts";
import type { OverviewReads } from "./reads";

export interface InSeasonProps {
  reads: OverviewReads;
  pitcher: boolean;
  cats: readonly string[];
  sctx: ScoringContext;
  season: number;
  today: string;
  ranges: readonly OverviewRange[];
  gameLog: readonly OverviewLogGame[];
  schedule: readonly OverviewScheduleGame[];
  splits: { vl: OverviewSplit | null; vr: OverviewSplit | null; h: OverviewSplit | null; a: OverviewSplit | null } | null;
  values: { dollars: number; rank: number | null } | null;
  /** Who has him here, or null for a free agent; the roster slot he holds. */
  ownerText: string | null;
  slot: string | null;
  /** The card's rostered fact ("Rostered 42%", the host's own in a synced league), or null. */
  rostered: { label: string; value: string } | null;
  /** A handler that opens another tab of the card, or null when the card has no such tab. */
  link: (tab: string) => (() => void) | null;
}

export function InSeasonOverview(p: InSeasonProps) {
  const r = p.reads;
  const page = r.page.data;
  const kind = p.pitcher ? "pitching" : "hitting";
  const rows = p.pitcher ? r.stats.data?.pitchingSeasons : r.stats.data?.hittingSeasons;
  const now = [formTile({ ranges: p.ranges, pitcher: p.pitcher }), nextGameTile(p.schedule, p.today), thisWeekTile(p.schedule, p.today), fourthTile({ ranges: p.ranges, pitcher: p.pitcher, schedule: p.schedule, today: p.today })];
  const rangeCols = rangeColumns(p.cats, p.pitcher, p.sctx);
  const lines = rangeLines({ ranges: p.ranges, cats: p.cats, pitcher: p.pitcher, sctx: p.sctx });
  const splits = p.pitcher ? [] : splitTiles({ splits: p.splits, schedule: p.schedule, today: p.today });
  const recentCols = recentColumns(p.cats, p.pitcher, p.sctx);
  const recent = recentGames({ log: p.gameLog, cats: p.cats, pitcher: p.pitcher, sctx: p.sctx });
  const bars = statcastBars({ pitcher: p.pitcher, season: p.season, rows, percentiles: r.percentiles.data?.[kind], short: true });
  const latest = latestItems({ news: r.news.data?.items, articles: r.articles.data?.articles, moves: boardMoves(r.boards.data, page), n: 4 });
  const here = leagueTiles({ ownerText: p.ownerText, slot: p.slot, values: p.values, ranges: p.ranges });
  const move = dynastyMoveText(page?.summary?.dynastyMove ?? null);
  const redraft = page?.summary?.redraftLive?.rank ?? null;
  const avg = page?.header?.dynasty?.averageRank ?? null;
  const week = weekGames(p.schedule, p.today);

  return (
    <div className="flex flex-col gap-[18px]" data-testid="overview-in-season">
      <Safe>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" data-testid="overview-now-tiles">
          {now.map((t, i) => <Tile key={t.label} t={t} tinted={i === 0} />)}
        </div>
      </Safe>
      <Safe>
        <Head title="Stats by Range" right="shaded against his own season pace: green ahead, red behind" />
        {lines.length ? (
          <div className="overflow-x-auto">
            <table className={TABLE}>
              <thead><tr><th scope="col" className={`${TH} w-[18%] !text-left`}>Range</th><th scope="col" className={`${TH} w-[7%]`}>G</th>{rangeCols.map((c) => <th key={c.key} scope="col" className={`${TH} ${c.league ? LEAGUE_HEAD : ""}`}>{c.label}</th>)}</tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.key} className={l.season ? "bg-muted" : undefined}>
                    <td className={`${TD} !text-left font-semibold`}>{l.label}</td>
                    <td className={TD}>{l.games}</td>
                    {l.cells.map((c) => <td key={c.key} className={`${TD} ${c.shade ? SHADE_CLASS[c.shade] : ""} ${c.key === "OPS" ? "font-bold" : ""}`}>{c.text}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="text-[12px] text-muted-foreground">No MLB line for him this season yet.</div>}
      </Safe>
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-col gap-2 lg:flex-[1.15_1_0]">
          <Safe>
            <Head title="This Week" right="probable starters he faces" />
            {week.length ? (
              <table className={TABLE}>
                <thead><tr><th scope="col" className={`${TH} w-[22%] !text-left`}>Day</th><th scope="col" className={`${TH} w-[16%] !text-left`}>Opp</th><th scope="col" className={`${TH} w-[18%] !text-left`}>ET</th><th scope="col" className={`${TH} !text-left`}>Probable</th></tr></thead>
                <tbody>
                  {week.map((g, i) => (
                    <tr key={`${g.date}-${i}`}>
                      <td className={`${TD} !text-left font-semibold`}>{fmtDay(g.date)}</td>
                      <td className={`${TD} !text-left`}>{g.home ? "v" : "@"} {g.opp ?? ""}</td>
                      <td className={`${TD} !text-left text-muted-foreground`}>{etClock(g.start) || g.status || ""}</td>
                      <td className={`${TD} whitespace-normal !text-left`}>{g.probable ?? "Not announced"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="text-[12px] text-muted-foreground">No games in the next week.</div>}
            {splits.length > 0 && <div className="grid grid-cols-3 gap-2" data-testid="overview-split-tiles">{splits.map((t) => <Tile key={t.label} t={t} big={20} tinted />)}</div>}
          </Safe>
          <div className="h-1.5" />
          <Safe>
            <Head title="Recent Games" right={<LinkTo label="Full Game Log" on={p.link("log")} />} />
            {recent.length ? (
              <div className="overflow-x-auto">
                <table className={TABLE}>
                  <thead><tr><th scope="col" className={`${TH} w-[14%] !text-left`}>Date</th><th scope="col" className={`${TH} w-[14%] !text-left`}>Opp</th>{recentCols.map((c) => <th key={c.key} scope="col" className={`${TH} ${c.league ? LEAGUE_HEAD : ""}`}>{c.label}</th>)}</tr></thead>
                  <tbody>
                    {recent.map((g, i) => (
                      <tr key={`${g.date}-${i}`}>
                        <td className={`${TD} !text-left font-semibold`}>{g.date}</td>
                        <td className={`${TD} !text-left`}>{g.opp}</td>
                        {g.cells.map((c) => <td key={c.key} className={`${TD} ${c.key === g.lead ? `font-bold ${g.shade ? SHADE_CLASS[g.shade] : ""}` : ""}`}>{c.text}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <div className="text-[12px] text-muted-foreground">No MLB games in the last 30 days.</div>}
          </Safe>
        </div>
        <div className="flex min-w-0 flex-col gap-2 lg:flex-[1_1_0]">
          {HAS_PLAYER_PAGES && <>
          <Safe>
            <Head title="Latest" right={<LinkTo label="All News" on={p.link("news")} />} />
            {r.news.isLoading && r.articles.isLoading ? <Pending q={r.news} what="the latest" /> : <LatestList items={latest} />}
          </Safe>
          <div className="h-1.5" />
          <Safe>
            <Head title={`Statcast, ${p.season}`} right="MLB percentile" />
            {bars.length ? <div className="flex flex-col gap-[7px]">{bars.map((b) => <PctBar key={b.label} b={b} />)}</div>
              : r.percentiles.isLoading || r.percentiles.isError ? <Pending q={r.percentiles} what="his Statcast percentiles" /> : <div className="text-[12px] text-muted-foreground">No Statcast percentiles for him yet this season.</div>}
          </Safe>
          <div className="h-1.5" />
          </>}
          <Safe>
            <Head title="In This League" />
            <div className="grid grid-cols-2 gap-2">{here.map((t) => <Tile key={t.label} t={t} big={20} />)}</div>
          </Safe>
          {HAS_PLAYER_PAGES && <>
          <div className="h-1.5" />
          <Safe>
            <Head title="Rankings" />
            <div className="flex flex-wrap gap-3.5 rounded-[10px] bg-muted px-3 py-2.5 text-[12.5px] text-muted-foreground" data-testid="overview-rankings-line">
              <span>Redraft Consensus <b className="text-foreground">{redraft != null ? `#${redraft}` : "-"}</b></span>
              <span>Dynasty Board Average <b className="text-foreground">{avg != null ? avg.toFixed(1) : "-"}</b>{move && <span className={`ml-1 font-semibold ${move.tone === "good" ? "text-primary" : "text-destructive"}`}>{move.text}</span>}</span>
              {p.rostered && <span>{p.rostered.label} <b className="text-foreground">{p.rostered.value}</b></span>}
              <LinkTo label="All Rankings" on={p.link("rankings")} />
            </div>
          </Safe>
          </>}
        </div>
      </div>
    </div>
  );
}
