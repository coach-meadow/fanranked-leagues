/**
 * The desktop hosted card's Overview.
 * "Remove the form (last 7 days, next game, this week, and season), and just get right into it with the stats by
 * range"), then the week, his splits and recent games beside the latest on him, Statcast, this league and his rankings.
 * In the offseason it keeps the offseason view's own parts in the same frame. Every figure and word comes from
 * shared/hosted/cardOverview.ts and cardOverviewInSeason.ts, off the reads the other card's Overview uses.
 */
import type { ReactNode } from "react";
import { boardMoves, boardStrip, etClock, LATEST_TAGS, latestDate, latestItems, leagueRows, overviewStatSeason, overviewView, rankTiles, seasonCategoryLine, sevenWindow, statcastBars, type LatestItem } from "@shared/hosted/cardOverview";
import { dynastyMoveText, leagueFacts, rangeColumns, rangeLines, recentColumns, recentGames, splitTiles, weekGames } from "@shared/hosted/cardOverviewInSeason";
import { scoringContext } from "@shared/hosted/scoringFormats";
import type { PlayerFeedKind } from "@shared/news/playerFeed";
import { SOURCE_LINK_REL } from "@shared/rankings/sourceCredit";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { fmtDay } from "../AppShell";
import type { CardOverviewProps } from "../cardOverview/CardOverview";
import { BoardDots, SevenBars } from "../cardOverview/OffseasonOverview";
import { Pending, Safe } from "../cardOverview/parts";
import { useOverviewReads, type OverviewReads } from "../cardOverview/reads";
import { KeyMark } from "../leagueFrame";
import { CardTable, COLUMN, FactList, Figures, KindWord, Line, LINK, MUTED_LINE, PercentRow, Sec, SHADE, TWO_COL } from "./parts";

type Link = (tab: string) => (() => void) | null;
type Props = Omit<CardOverviewProps, "footer">;

export function DeskOverview(p: Props) {
  // A site with no player pages shows the league's own numbers all year, as the other card does.
  const view = HAS_PLAYER_PAGES ? overviewView(p.today) : "in_season";
  const season = overviewStatSeason(p.today);
  const reads = useOverviewReads(p.playerId, { offseason: view === "offseason", sevenYearUrl: p.sevenYearUrl, season });
  const link: Link = (tab) => (p.tabs.includes(tab) ? () => p.onTab(tab) : null);
  return <Safe>{view === "offseason" ? <Offseason p={p} r={reads} season={season} link={link} /> : <InSeason p={p} r={reads} season={season} link={link} />}</Safe>;
}

const None = ({ children }: { children: ReactNode }) => <div className={MUTED_LINE}>{children}</div>;
const Go = ({ to, children }: { to: (() => void) | null; children: string }) => (to ? <button type="button" onClick={to} className={LINK}>{children}</button> : null);
const valuesOf = (d: any) => (d?.values ? { dollars: Number(d.values.dollars), rank: d.values.rank ?? null } : null);

const FEED_KIND: Record<LatestItem["kind"], PlayerFeedKind> = { game: "game", article: "article", rank: "rank", move: "move" };
const OUT = /^https?:\/\//;
/** The latest on him: a day, the line (a ranking move opens with its board, linked to the board's own page), its kind. */
function Latest({ r, n, news }: { r: OverviewReads; n?: number; news: (() => void) | null }) {
  const items = latestItems({ news: r.news.data?.items, articles: r.articles.data?.articles, moves: boardMoves(r.boards.data, r.page.data), ...(n ? { n } : {}) });
  return (
    <Sec title="Latest" right={<Go to={news}>All News</Go>}>
      {r.news.isLoading && r.articles.isLoading ? <None>Loading the latest.</None> : !items.length ? <None>Nothing new on him yet.</None> : items.map((it, i) => (
        <Line key={`${it.kind}-${it.date}-${i}`}>
          <span className="w-12 flex-none text-[12px] text-muted-foreground">{latestDate(it.date)}</span>
          <span className="min-w-0 flex-1 leading-[1.45]">
            {it.source && <>{it.source.url ? <a href={it.source.url} target="_blank" rel={SOURCE_LINK_REL} className={LINK}>{it.source.name}</a> : <b>{it.source.name}</b>}{" "}</>}
            {it.href ? <a href={it.href} {...(OUT.test(it.href) ? { target: "_blank", rel: "noopener noreferrer" } : {})} className="hover:text-primary hover:underline">{it.title}</a> : it.title}
          </span>
          <KindWord kind={FEED_KIND[it.kind]}>{LATEST_TAGS[it.kind]}</KindWord>
        </Line>
      ))}
    </Sec>
  );
}

function Statcast({ r, pitcher, season, short, title }: { r: OverviewReads; pitcher: boolean; season: number; short: boolean; title: string }) {
  const rows = pitcher ? r.stats.data?.pitchingSeasons : r.stats.data?.hittingSeasons;
  const bars = statcastBars({ pitcher, season, rows, percentiles: r.percentiles.data?.[pitcher ? "pitching" : "hitting"], short });
  return (
    <Sec title={title} right="MLB percentile">
      {bars.length ? bars.map((b) => <PercentRow key={b.label} label={b.label} value={b.value} pct={b.pct} cols="112px 52px minmax(0,1fr) 40px" />)
        : r.percentiles.isLoading || r.percentiles.isError ? <div className={MUTED_LINE}><Pending q={r.percentiles} what="his Statcast percentiles" /></div> : <None>{`No Statcast percentiles for him in ${season}.`}</None>}
    </Sec>
  );
}

function InSeason({ p, r, season, link }: { p: Props; r: OverviewReads; season: number; link: Link }) {
  const d = p.d, page = r.page.data;
  const pitcher = !!d?.player?.pitcher;
  const cats: string[] = d?.cats ?? [];
  const sctx = scoringContext(d?.scoring ?? {});
  const ranges = d?.ranges ?? [], schedule = d?.schedule ?? [];
  const cols = rangeColumns(cats, pitcher, sctx);
  const lines = rangeLines({ ranges, cats, pitcher, sctx });
  const week = weekGames(schedule, p.today);
  const splits = pitcher ? [] : splitTiles({ splits: d?.splits ?? null, schedule, today: p.today });
  const recentCols = recentColumns(cats, pitcher, sctx);
  const recent = recentGames({ log: d?.gameLog ?? [], cats, pitcher, sctx });
  const move = dynastyMoveText(page?.summary?.dynastyMove ?? null);
  const redraft = page?.summary?.redraftLive?.rank ?? null, avg = page?.header?.dynasty?.averageRank ?? null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5" data-testid="overview-in-season">
      <Sec title="Stats by Range" info={<><span>Shaded against his own season pace.</span><KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${SHADE.g2}`}>Ahead</KeyMark><KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${SHADE.r2}`}>Behind</KeyMark></>}>
        {lines.length ? <CardTable label="Stats by range" cols={[{ key: "range", label: "Range", w: 90 }, { key: "g", label: "G" }, ...cols.map((c) => ({ key: c.key, label: c.label }))]}
          rows={lines.map((l) => ({ key: l.key, tone: l.season ? "me" as const : undefined, cells: { range: <b className="font-semibold">{l.label}</b>, g: l.games, ...Object.fromEntries(l.cells.map((c) => [c.key, { v: c.text, cls: c.shade ? SHADE[c.shade] : "" }])) } }))} />
          : <None>No MLB line for him this season yet.</None>}
      </Sec>
      <div className={TWO_COL}>
        <div className={COLUMN}>
          <Sec title="This Week">
            {week.length ? <CardTable label="This week's games" cols={[{ key: "day", label: "Day", w: "24%" }, { key: "opp", label: "Opp", w: "20%" }, { key: "et", label: "ET", w: "20%" }, { key: "who", label: "Probable", w: "36%" }].map((c) => ({ ...c, right: false }))}
              rows={week.map((g, i) => ({ key: `${g.date}-${i}`, cells: { day: fmtDay(g.date), opp: `${g.home ? "v" : "@"} ${g.opp ?? ""}`, et: etClock(g.start) || g.status || "", who: g.probable ?? "Not announced" } }))} />
              : <None>No games in the next week.</None>}
          </Sec>
          <Figures items={splits} testId="overview-split-tiles" />
          <Sec title="Recent Games" right={<Go to={link("log")}>Full Game Log</Go>}>
            {recent.length ? <CardTable label="Recent games" cols={[{ key: "date", label: "Date", w: 58 }, { key: "opp", label: "Opp", w: 62 }, ...recentCols.map((c) => ({ key: c.key, label: c.label }))]}
              rows={recent.map((g, i) => ({ key: `${g.date}-${i}`, cells: { date: g.date, opp: g.opp, ...Object.fromEntries(g.cells.map((c) => [c.key, c.text])) } }))} />
              : <None>No MLB games in the last 30 days.</None>}
          </Sec>
        </div>
        <div className={COLUMN}>
          {HAS_PLAYER_PAGES && <Safe><Latest r={r} n={4} news={link("news")} /></Safe>}
          {HAS_PLAYER_PAGES && <Safe><Statcast r={r} pitcher={pitcher} season={season} short title={`Statcast, ${season}`} /></Safe>}
          <div className="grid items-start gap-x-7 gap-y-5 xl:grid-cols-2 [&>*]:min-w-0">
            <Sec title="In This League"><FactList items={leagueFacts({ ownerText: p.ownerText, slot: d?.owner?.slot ?? null, values: valuesOf(d), ranges })} /></Sec>
            {HAS_PLAYER_PAGES && <Sec title="Rankings" right={<Go to={link("rankings")}>All Rankings</Go>}><FactList items={[
              { label: "Redraft Consensus", value: redraft != null ? `#${redraft}` : "-" },
              { label: "Dynasty Board Average", value: <>{avg != null ? avg.toFixed(1) : "-"}{move && <span className={`block whitespace-nowrap ${move.tone === "good" ? "text-primary" : "text-destructive"}`}>{move.text}</span>}</> },
              ...(p.rostered ? [p.rostered] : []),
            ]} /></Sec>}
          </div>
        </div>
      </div>
    </div>
  );
}

function Offseason({ p, r, season, link }: { p: Props; r: OverviewReads; season: number; link: Link }) {
  const d = p.d, page = r.page.data, values = valuesOf(d);
  const pitcher = !!d?.player?.pitcher;
  const rows = pitcher ? r.stats.data?.pitchingSeasons : r.stats.data?.hittingSeasons;
  const tiles = rankTiles({ page, adp: r.adp.data?.adp ?? null, league: values, leagueSeason: d?.statsSeason ?? null, seven: r.seven.data, loaded: { page: !!page, adp: !!r.adp.data, seven: !!r.seven.data } });
  const line = seasonCategoryLine({ cats: d?.cats ?? [], pitcher, sctx: scoringContext(d?.scoring ?? {}), season, rows, percentiles: r.percentiles.data?.[pitcher ? "pitching" : "hitting"], box: r.box.data });
  const strip = boardStrip({ history: r.boards.data, page });
  const seven = sevenWindow(r.seven.data, r.ages.data);
  const leagues = leagueRows({ leagueId: p.leagueId, status: p.status, dollars: values?.dollars, mine: r.mine.data });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5" data-testid="overview-offseason">
      <Safe><Figures items={tiles} testId="overview-rank-tiles" /></Safe>
      <Safe>
        <Sec title={`${season} in This League's Categories`} info={<span>Shaded by his percentile among qualified MLB {pitcher ? "pitchers" : "hitters"} that season.</span>}>
          {line && !r.box.isLoading ? <CardTable label={`${season} in this league's categories`} cols={line.tiles.map((t) => ({ key: t.cat, label: t.label }))} rows={[{ key: "line", cells: Object.fromEntries(line.tiles.map((t) => [t.cat, { v: t.value, cls: `text-[15px] font-semibold ${t.band ? SHADE[t.band] : ""}` }])) }]} />
            : r.box.isLoading || r.stats.isLoading || r.stats.isError ? <div className={MUTED_LINE}><Pending q={r.box.isLoading ? r.box : r.stats} what="his season" /></div> : <None>{`No MLB line for him in ${season}.`}</None>}
        </Sec>
      </Safe>
      <div className={TWO_COL}>
        <div className={COLUMN}>
          <Safe><Statcast r={r} pitcher={pitcher} season={season} short={false} title={`Statcast Profile, ${season}`} /></Safe>
          <Safe>
            <Sec title="In Your Leagues">
              <CardTable label="Your leagues he is in" cols={[{ key: "league", label: "League", w: "46%", right: false }, { key: "on", label: "On", w: "34%", right: false }, { key: "value", label: "Value", w: "20%", right: true }]}
                rows={leagues.map((l) => ({ key: l.league + l.on, testId: "overview-league-row", cells: { league: l.href ? <a href={l.href} className={LINK}>{l.league}</a> : <b className="font-semibold">{l.league}</b>, on: l.on, value: l.value } }))} />
            </Sec>
          </Safe>
          <Safe><Latest r={r} news={link("news")} /></Safe>
        </div>
        <div className={COLUMN}>
          <Safe>
            <Sec title="Where the Boards Have Him" info={<span>One dot a board. A gray one has not been updated lately.</span>}>
              <div className="flex flex-col gap-2 px-1 pt-3">
                {strip ? <div className="[&_[data-testid=overview-board-strip]_span]:!text-[11px]"><BoardDots strip={strip} /></div> : <Pending q={r.boards} what="the boards" />}
                {strip?.read && <div className="text-[12px] leading-[1.45] text-muted-foreground" data-testid="overview-boards-read">{strip.read}</div>}
                {!strip && !r.boards.isLoading && !r.boards.isError && <div className="text-[13px] text-muted-foreground">No dynasty board ranks him.</div>}
              </div>
            </Sec>
          </Safe>
          <Safe>
            <Sec title="Frank Seven-Year Window" right={seven?.note}>
              <div className="px-1 pt-3">{seven ? <div className="[&_span]:!text-[11px] [&_span]:first-letter:uppercase"><SevenBars w={seven} /></div> : r.seven.isLoading || r.seven.isError ? <Pending q={r.seven} what="Frank's seven years" /> : <div className="text-[13px] text-muted-foreground">Not in Frank's seven-year set.</div>}</div>
            </Sec>
          </Safe>
        </div>
      </div>
    </div>
  );
}
