/**
 * Dynasty Front Office, Charts: the band of seven seasons, every roster that season as a bar split
 * by how old its players are now, every projected player by age and seven-year dollars, each team's seven seasons as
 * small columns on one scale, and who holds each place season by season. A team picked in one chart is marked in all
 * of them. The page sends every number; these draw them to scale.
 */
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Panel, PanelFoot, Seg } from "@/components/leagues/look/kit";
import { ordinal } from "@shared/hosted/ordinal";
import type { DfoTeam } from "@shared/hosted/foDynastyTypes";
import { Cell, GHead, GRow, HC, Head, HeadNote, NAME_GREEN, PhoneHead, Scroll, sortRows } from "../foParts";
import { AxisLabel, Band, BoardBox, GridTable, KD_FILL, LegendKey, PhoneNote, Plot, RunCard, RunCards, TeamButton, Track, V, share, yy, type Col, type PlotPoint } from "../kdParts";
import { plotName } from "../plotLabels";
import type { DfoProps } from "./dfoParts";

type ChartSort = "value" | "u25" | "age";
const SORT_LABEL: Record<ChartSort, string> = { value: "Most Frank $", u25: "Most From 25 and Under", age: "Youngest" };
const GROUPS = [["u25", KD_FILL.u25], ["mid", KD_FILL.mid], ["old", KD_FILL.old]] as const;

function useCharts(fo: DfoProps) {
  const { page, si } = fo;
  const [sort, setSort] = useState<ChartSort>("value");
  const [hiPick, setHi] = useState<string | null>(page.myFranchiseId);
  const hi = page.teams.find((t) => t.franchiseId === hiPick) ?? page.teams[0];
  const rows = sortRows(page.teams, (t) => (sort === "u25" ? t.seasons[si].u25 : sort === "age" ? (t.seasons[si].age == null ? null : -t.seasons[si].age!) : t.seasons[si].value), -1);
  const points: PlotPoint[] = page.players.filter((p) => p.plotted).map((p) => ({ key: p.key, x: p.age!, y: p.total!, hi: p.franchiseId === hi?.franchiseId, on: p.franchiseId === hi?.franchiseId || !p.minors }))
    .sort((a, b) => Number(a.hi) - Number(b.hi));
  return { sort, setSort, hi, setHi, rows, points };
}

/** The plot's points with a label on the marked team's best few. */
const labelled = (fo: DfoProps, points: PlotPoint[], n: number): PlotPoint[] => {
  const best = new Set(sortRows(fo.page.players.filter((p) => p.plotted), (p) => p.total, -1).filter((p) => points.find((q) => q.key === p.key)?.hi).slice(0, n).map((p) => p.key));
  const names = new Map(fo.page.players.map((p) => [p.key, p.name] as const));
  return points.map((p) => (best.has(p.key) ? { ...p, label: plotName(names.get(p.key) ?? "") } : p));
};

const runCols = (fo: DfoProps, t: DfoTeam, h: number, labels: boolean) => t.seasons.map((b, k) => ({
  key: String(b.season), label: labels ? yy(b.season) : "", sub: labels && b.rank.value != null ? ordinal(b.rank.value) : null, on: k === fo.si,
  segs: GROUPS.map(([g, fill]) => ({ fill, px: Math.round((share(b[g], fo.page.charts.max) / 100) * h) })),
}));

export function DfoCharts({ fo }: { fo: DfoProps }) {
  const { page, f, si } = fo;
  const c = useCharts(fo);
  const season = page.seasons[si];
  const max = page.charts.max;
  const plot = page.charts.plot;
  const cols: Col<DfoTeam>[] = [
    { k: "name", label: "Team", w: "minmax(140px,1.2fr)", l: true, cell: (t) => <TeamButton mine={t.mine} aria-pressed={t.franchiseId === c.hi?.franchiseId} onClick={() => c.setHi(t.franchiseId)} teamId={t.franchiseId}>{t.name}</TeamButton> },
    { k: "bar", label: `${f.usd0(0)} to ${f.usd0(max)}`, w: "minmax(80px,3fr)", l: true, cell: (t) => <Track segs={GROUPS.map(([g, fill]) => ({ fill, w: share(t.seasons[si][g], max) }))} /> },
    { k: "val", label: "Frank $", w: "minmax(60px,.6fr)", cell: (t) => <V b>{f.usd0(t.seasons[si].value)}</V> },
    { k: "u25", label: "25 and Under", w: "minmax(84px,.7fr)", cell: (t) => f.usd0(t.seasons[si].u25) },
    { k: "age", label: "Average Age", w: "minmax(80px,.7fr)", cell: (t) => f.age(t.seasons[si].age) },
  ];
  const colsRank = `60px repeat(${page.seasons.length},minmax(0,1fr))`;
  return (
    <div data-testid="fo-charts">
      <Band items={page.charts.band.map((y) => ({ key: String(y.season), title: String(y.season), lines: [`Frank ${f.usd0(y.value)}`, ...(y.leader ? [`Leader ${y.leader.abbr} ${f.usd0(y.leader.value)}`] : [])] }))} active={String(season)} onPick={(k) => fo.setPlace({ season: Number(k) })} />

      <div className="mt-3.5 flex flex-wrap items-start gap-3.5">
        <Panel className="flex-[1_1_520px]" data-testid="fo-chart-bars">
          <Head title={<>Every Roster in {season}, to Scale</>}>
            <Seg items={(["value", "u25", "age"] as const).map((key) => ({ key, label: SORT_LABEL[key] }))} active={c.sort} onChange={c.setSort} itemClassName="min-h-[28px]" label="Order" />
          </Head>
          <div className="px-5 pb-2 pt-3 text-[11.5px] text-muted-foreground">
            <LegendKey className={KD_FILL.u25}>Players 25 and Under</LegendKey><LegendKey className={KD_FILL.mid}>26 to 29</LegendKey><LegendKey className={KD_FILL.old}>30 and Over</LegendKey><span>Ages as of today</span>
          </div>
          <Scroll minWidth={520}>
            <GridTable cols={cols} rows={c.rows} rowKey={(t) => t.franchiseId} tint={false} tone={(t, i) => (t.franchiseId === c.hi?.franchiseId ? "mine" : i % 2 === 1 ? "alt" : null)} />
          </Scroll>
          {!fo.bare && <PanelFoot>Each bar is a roster's Frank $ that season, split by how old its players are now. Click a team to mark it on the plot, the cards and the rank grid.</PanelFoot>}
        </Panel>

        <Panel className="max-w-full flex-[0_0_664px]" data-testid="fo-chart-plot">
          <Head title="Age Against Value"><HeadNote>Every projected player · {c.hi?.name} in green</HeadNote></Head>
          <div className="px-5 pb-0 pt-3 text-[11.5px] text-muted-foreground">
            <LegendKey round className="bg-secondary">In the Majors</LegendKey>
            {page.shape.minors && <LegendKey round className="border-[1.5px] border-[#a9b4c4] bg-background">In the Minors</LegendKey>}
            <LegendKey round className="bg-primary">{c.hi?.name}</LegendKey>
          </div>
          <AxisLabel className="px-5 pt-2.5">Seven-Year Frank $</AxisLabel>
          <Plot w={560} h={320} points={labelled(fo, c.points, 6)} x0={plot.x0} x1={plot.x1} yMax={plot.yMax} xTicks={plot.xTicks.map((at) => ({ at, text: String(at) }))} yTicks={plot.yTicks.map((at) => ({ at, text: f.usd0(at) }))} />
          <AxisLabel className="px-6 pb-1.5 text-right">Age Today</AxisLabel>
          {!fo.bare && <PanelFoot className="border-t border-border/70">{page.copy.plotFoot}</PanelFoot>}
        </Panel>
      </div>

      <Panel className="mt-3.5" data-testid="fo-chart-runway">
        <Head title="Seven-Season Runway">{!fo.bare && <HeadNote>{page.copy.runwayNote}</HeadNote>}</Head>
        <RunCards>
          {page.teams.map((t) => <RunCard key={t.franchiseId} name={t.name} foot={`${f.usd0(t.total.value)} over seven`} cols={runCols(fo, t, 84, true)} sel={t.franchiseId === c.hi?.franchiseId} mine={t.mine} onPick={() => c.setHi(t.franchiseId)} testId={`fo-run-${t.franchiseId}`} />)}
        </RunCards>
      </Panel>

      <Panel className="mt-3.5" data-testid="fo-chart-ranks">
        <Head title="League Rank by Season"><HeadNote>Who holds each place in Frank $ on the roster, {page.seasons[0]} to {page.seasons[page.seasons.length - 1]} · {c.hi?.name} filled</HeadNote></Head>
        <Scroll minWidth={760}>
          <GHead cols={colsRank}><HC l>Place</HC>{page.seasons.map((s) => <HC key={s} c>{s}</HC>)}</GHead>
          {page.charts.ranks.map((r, i) => (
            <GRow key={r.place} cols={colsRank} minH={34} tone={i % 2 === 1 ? "alt" : null}>
              <Cell l b>{ordinal(r.place)}</Cell>
              {r.cells.map((cell, k) => <Cell key={page.seasons[k]} className="px-1.5 py-[3px]">{cell && <BoardBox text on={cell.franchiseId === c.hi?.franchiseId}>{cell.abbr} · {f.usd0(cell.value)}</BoardBox>}</Cell>)}
            </GRow>
          ))}
        </Scroll>
      </Panel>
    </div>
  );
}

// ── Phone ────────────────────────────────────────────────────────────────────

/** The phone's season card:
 */
function PhoneRun({ fo, t, sel, onPick }: { fo: DfoProps; t: DfoTeam; sel: boolean; onPick: () => void }) {
  return (
    <button type="button" aria-pressed={sel} onClick={onPick} data-testid={`fo-run-${t.franchiseId}`}
      className={cn("block min-h-11 w-full rounded-lg border bg-background px-1.5 py-[7px] text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", sel ? "border-secondary shadow-[inset_0_0_0_1px_hsl(var(--secondary))]" : "border-[#d5dae0] dark:border-border")}>
      <span className={cn("whitespace-nowrap", t.mine ? cn("font-bold", NAME_GREEN) : "font-semibold")}>{t.abbr}</span> <span className="whitespace-nowrap text-[10.5px] text-muted-foreground">{fo.f.usd0(t.total.value)}</span>
      <span className="mt-1.5 grid gap-0.5" style={{ gridTemplateColumns: `repeat(${t.seasons.length},minmax(0,1fr))` }}>
        {runCols(fo, t, 64, false).map((col) => (
          <span key={col.key} className={cn("relative flex h-16 flex-col-reverse border-b border-[#9aa6b8]", col.on ? "bg-[#e4eede] dark:bg-primary/15" : "bg-[#f3f5f7] dark:bg-muted")}>
            {col.segs.map((seg, i) => <span key={i} className={cn("block w-full flex-none", seg.fill)} style={{ height: seg.px }} />)}
          </span>
        ))}
      </span>
    </button>
  );
}

export function DfoChartsPhone({ fo }: { fo: DfoProps }) {
  const { page, f, si } = fo;
  const c = useCharts(fo);
  const season = page.seasons[si];
  const max = page.charts.max;
  const plot = page.charts.plot;
  const cols: Col<DfoTeam>[] = [
    { k: "name", label: "Team", w: "56px", l: true, cell: (t) => <TeamButton mine={t.mine} className="min-h-[34px]" aria-pressed={t.franchiseId === c.hi?.franchiseId} onClick={() => c.setHi(t.franchiseId)}>{t.abbr}</TeamButton> },
    { k: "bar", label: "To Scale", w: "minmax(80px,3fr)", l: true, cell: (t) => <Track segs={GROUPS.map(([g, fill]) => ({ fill, w: share(t.seasons[si][g], max) }))} /> },
    { k: "val", label: "Frank $", w: "58px", cell: (t) => <V b>{f.usd0(t.seasons[si].value)}</V> },
    { k: "age", label: "Age", w: "48px", cell: (t) => f.age(t.seasons[si].age) },
  ];
  const colsRank = `38px repeat(${page.seasons.length},minmax(0,1fr))`;
  return (
    <div data-testid="fo-charts">
      <Band phone items={page.charts.band.map((y) => ({ key: String(y.season), title: yy(y.season) }))} active={String(season)} onPick={(k) => fo.setPlace({ season: Number(k) })} />
      <PhoneHead>Every Roster in {season}, to Scale</PhoneHead>
      <PhoneNote top><LegendKey className={KD_FILL.u25}>25 and Under</LegendKey><LegendKey className={KD_FILL.mid}>26 to 29</LegendKey><LegendKey className={KD_FILL.old}>30 and Over</LegendKey></PhoneNote>
      <GridTable cols={cols} rows={c.rows} rowKey={(t) => t.franchiseId} tint={false} phone minH={44} tone={(t, i) => (t.franchiseId === c.hi?.franchiseId ? "mine" : i % 2 === 1 ? "alt" : null)} />

      <PhoneHead>Age Against Value</PhoneHead>
      {!fo.bare && <PhoneNote top>{c.hi?.name} in green. Up is seven-year Frank $; across is age today, {plot.xTicks[0]} to {plot.xTicks[plot.xTicks.length - 1]}. Tap a team above to mark it.</PhoneNote>}
      <Plot phone w={318} h={230} points={labelled(fo, c.points, 3)} x0={plot.x0} x1={plot.x1} yMax={plot.yMax} xTicks={plot.xTicks.map((at) => ({ at, text: String(at) }))} yTicks={plot.yTicks.map((at) => ({ at, text: f.usd0(at) }))} />

      <PhoneHead>Seven-Season Runway</PhoneHead>
      <RunCards phone>
        {page.teams.map((t) => <PhoneRun key={t.franchiseId} fo={fo} t={t} sel={t.franchiseId === c.hi?.franchiseId} onPick={() => c.setHi(t.franchiseId)} />)}
      </RunCards>
      {!fo.bare && <PhoneNote top>Seven columns, {page.seasons[0]} to {page.seasons[page.seasons.length - 1]}, on one scale for every team.</PhoneNote>}

      <PhoneHead>League Rank by Season</PhoneHead>
      <GHead phone cols={colsRank}><HC l>Place</HC>{page.seasons.map((s) => <HC key={s} c className="px-[3px]">{yy(s)}</HC>)}</GHead>
      {page.charts.ranks.map((r, i) => (
        <GRow key={r.place} phone cols={colsRank} minH={32} tone={i % 2 === 1 ? "alt" : null}>
          <Cell l b>{ordinal(r.place)}</Cell>
          {r.cells.map((cell, k) => <Cell key={page.seasons[k]} className="px-0.5 py-[3px]">{cell && <BoardBox text on={cell.franchiseId === c.hi?.franchiseId}>{cell.abbr}</BoardBox>}</Cell>)}
        </GRow>
      ))}
    </div>
  );
}
