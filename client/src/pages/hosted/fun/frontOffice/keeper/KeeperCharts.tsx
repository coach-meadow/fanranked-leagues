/**
 * Keeper Front Office, Charts: every team's keepers as a bar to scale (what they cost, and the
 * surplus over it), every player on a roster plotted at his real cost and value (the Cost vs Value Map the Keepers desk
 * had, now for the whole league), and each team's seasons ahead as small columns. Where keeping is free the bars and
 * columns are Frank's dollars alone and the map sets last season's dollars earned against next season's. A click on a
 * team marks it on all three. The server sent every figure; this draws them to scale.
 */
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Panel, PanelBody, PanelFoot, Seg } from "@/components/leagues/look/kit";
import type { KfoTeam } from "@shared/hosted/foKeeperTypes";
import { shortNameOf } from "@shared/baseball/sevenYearSeasons";
import { GridButton, Head, HeadNote, PhoneHead, rowTone, seasonsWord } from "../foParts";
import { useFoEndpoints } from "../foEndpoints";
import { AxisLabel, GridTable, KD_FILL, LegendKey, PhoneNote, Plot, RunCard, RunCards, TeamButton, Track, toneCls, yy, type Col, type PlotPoint } from "../kdParts";
import type { KfoProps } from "./kfoProps";
import { axisTicks, barSegments, chartMax, chartOrders, chartPriced, chartTeams, labelledMarks, mapAxes, mapMarks, runwayMax, type ChartOrder } from "../keeperChartModel";
import { plural } from "@shared/hosted/ordinal";

type Order = ChartOrder;

function useCharts(fo: KfoProps, phone: boolean) {
  const { page, f } = fo;
  const { shape } = page;
  const priced = chartPriced(shape);
  const [hi, setHi] = useState<string>(page.myFranchiseId ?? page.teams[0]?.franchiseId ?? "");
  const [orderPick, setOrder] = useState<Order>("net");
  const { order, orders } = chartOrders(shape, orderPick);
  const b0 = (t: KfoTeam) => t.books[0];
  const rows = chartTeams(page.teams, order);
  const max = chartMax(page.teams);
  const cols: Col<KfoTeam>[] = [
    { k: "name", label: "Team", w: phone ? "56px" : "minmax(150px,1.3fr)", l: true, cell: (t) => <TeamButton mine={t.mine} onClick={() => setHi(t.franchiseId)} className={phone ? "min-h-[34px]" : undefined} data-testid={`fo-chart-team-${t.franchiseId}`}>{phone ? t.abbr : t.name}</TeamButton> },
    {
      k: "bar", label: phone ? "To Scale" : `${f.usd0(0)} to ${f.usd0(max)}`, w: "minmax(80px,3fr)", l: true,
      cell: (t) => <Track segs={barSegments(b0(t), shape, max).map((g) => ({ fill: KD_FILL[g.fill], w: g.w }))} />,
    },
    ...(priced ? [{ k: "cost", label: shape.cost === "salary" ? "Salary" : "Rd Value", w: phone ? "58px" : "minmax(60px,.6fr)", cell: (t: KfoTeam) => f.usd0(b0(t).cost) }] : []),
    ...(shape.values ? [{ k: "val", label: "Proj $", w: phone ? "56px" : "minmax(60px,.6fr)", cell: (t: KfoTeam) => <span className={!priced ? "font-semibold text-[color:var(--brand-ink)] dark:text-primary" : undefined}>{f.usd0(b0(t).value)}</span> }] : []),
    ...(priced && shape.values ? [{ k: "net", label: "Surplus", w: phone ? "60px" : "minmax(60px,.6fr)", cell: (t: KfoTeam) => <span className={cn("font-semibold", toneCls(b0(t).net))}>{f.signed0(b0(t).net)}</span> }] : []),
    ...(phone ? [] : [{ k: "n", label: "Keepers", w: "minmax(56px,.5fr)", cell: (t: KfoTeam) => b0(t).n }]),
  ];
  // The map: every player with a cost (or, where keeping is free, last season's dollars) and a value.
  const marks = mapMarks(page);
  const { xMax, yMax } = mapAxes(marks);
  const labelled = new Set(labelledMarks(marks, hi, phone ? 3 : 5).map((m) => m.p.playerId));
  const rank = (m: (typeof marks)[number]) => (m.p.franchiseId === hi ? 2 : 0) + (m.p.kept ? 1 : 0);
  const points: PlotPoint[] = [...marks].sort((a, c) => rank(a) - rank(c)).map((m) => ({ key: `${m.p.franchiseId}:${m.p.playerId}`, x: m.x, y: m.y, on: m.p.kept, hi: m.p.franchiseId === hi, label: labelled.has(m.p.playerId) && m.p.franchiseId === hi ? shortNameOf(m.p.name) : null }));
  const ticks = (top: number, n: number) => axisTicks(top, n).map((at) => ({ at, text: f.usd0(at) }));
  const runMax = runwayMax(page.teams);
  const hiTeam = page.teams.find((t) => t.franchiseId === hi) ?? page.teams[0];
  return { hi, setHi, order, orders, setOrder, rows, cols, points, xMax, yMax, xTicks: ticks(xMax, 4), yTicks: ticks(yMax, 5), runMax, hiTeam, priced, showMap: shape.values && marks.length > 0 };
}

function Runway({ fo, c, phone }: { fo: KfoProps; c: ReturnType<typeof useCharts>; phone: boolean }) {
  const { page, f } = fo;
  const h = phone ? 64 : 84;
  const px = (n: number | null) => Math.round((Math.max(0, n ?? 0) / c.runMax) * h);
  return (
    <RunCards phone={phone}>
      {page.teams.map((t) => (
        <RunCard key={t.franchiseId} name={phone ? t.abbr : t.name} foot={phone ? null : plural(t.books[0].n, "keeper")} sel={c.hi === t.franchiseId} mine={t.mine} onPick={() => c.setHi(t.franchiseId)} phone={phone} testId={`fo-run-${t.franchiseId}`}
          cols={t.books.map((b) => ({
            key: String(b.season), label: yy(b.season),
            sub: phone ? null : c.priced ? (page.shape.values ? f.signed0(b.net) : f.usd0(b.cost)) : f.usd0(b.value),
            segs: [c.priced ? { fill: KD_FILL.sal, px: px(b.cost) } : { fill: KD_FILL.val, px: px(b.value) }],
            mark: c.priced && page.shape.values && b.value != null ? px(b.value) : null,
          }))} />
      ))}
    </RunCards>
  );
}

export function KeeperCharts({ fo }: { fo: KfoProps }) {
  const { page } = fo;
  const { copy, shape } = page;
  const { bare } = useFoEndpoints();
  const c = useCharts(fo, false);
  return (
    <div data-testid="fo-charts">
      <div className="flex flex-wrap items-start gap-3.5">
        <Panel className="flex-[1_1_520px]" data-testid="fo-chart-bars">
          <Head title={copy.barsTitle}>{c.orders.length > 0 && <Seg items={c.orders} active={c.order} onChange={c.setOrder} itemClassName="min-h-[28px]" label="Order" />}</Head>
          {c.priced && shape.values && (
            <PanelBody className="pb-2 text-[11.5px] text-muted-foreground">
              <LegendKey className={KD_FILL.sal}>{copy.keptHead}</LegendKey><LegendKey className={KD_FILL.val}>Surplus: Proj $ Over the Cost</LegendKey><LegendKey className={KD_FILL.dead}>Cost Over Proj $</LegendKey>
            </PanelBody>
          )}
          <GridTable cols={c.cols} rows={c.rows} rowKey={(t) => t.franchiseId} tint={false} tone={(t, i) => (t.franchiseId === c.hi ? "mine" : rowTone(i))} />
          {!bare && <PanelFoot>{shape.values ? "The whole bar is the Proj $ a team keeps. " : ""}Click a team to mark {c.showMap ? "its players on the map and " : ""}its card below.</PanelFoot>}
        </Panel>
        {c.showMap && (
          <Panel className="max-w-full flex-[0_0_664px]" data-testid="fo-chart-map">
            <Head title={copy.mapTitle}><HeadNote>Every player on a roster · {c.hiTeam?.name} in green</HeadNote></Head>
            <PanelBody className="pb-0 text-[11.5px] text-muted-foreground">
              <LegendKey round className="bg-secondary">Kept</LegendKey><LegendKey round className="border-[1.5px] border-[#a9b4c4] bg-background">Not Kept</LegendKey>
              <LegendKey round className="bg-primary">{c.hiTeam?.name}, Kept</LegendKey><LegendKey round className="border-2 border-primary bg-background">{c.hiTeam?.name}, Not Kept</LegendKey>
            </PanelBody>
            <AxisLabel className="px-5 pt-2.5">{copy.mapY}</AxisLabel>
            <Plot w={560} h={320} points={c.points} x1={c.xMax} yMax={c.yMax} xTicks={c.xTicks} yTicks={c.yTicks} even />
            <AxisLabel className="px-6 pb-1.5 text-right">{copy.mapX}</AxisLabel>
            {!bare && <PanelFoot className="border-t border-border/70">{copy.mapNote}</PanelFoot>}
          </Panel>
        )}
      </div>
      <Panel className="mt-3.5" data-testid="fo-chart-runway">
        <Head title={`${seasonsWord(page.seasons.length)} Runway`}>{!bare && <HeadNote>{shape.values ? copy.runNote : "Each column is one season: what today's keepers cost if they are kept again."}</HeadNote>}</Head>
        <Runway fo={fo} c={c} phone={false} />
      </Panel>
    </div>
  );
}

// ── Phone ────────────────────────────────────────────────────────────────────

export function KeeperChartsPhone({ fo }: { fo: KfoProps }) {
  const { page } = fo;
  const { copy, shape } = page;
  const { bare } = useFoEndpoints();
  const c = useCharts(fo, true);
  return (
    <div data-testid="fo-charts">
      <PhoneHead>{copy.barsTitle}</PhoneHead>
      {c.orders.length > 1 && (
        <div className="grid gap-1.5 px-3 py-2.5" style={{ gridTemplateColumns: `repeat(${c.orders.length},minmax(0,1fr))` }}>
          {c.orders.map((o) => <GridButton key={o.key} on={o.key === c.order} onClick={() => c.setOrder(o.key)}>{o.label}</GridButton>)}
        </div>
      )}
      <GridTable cols={c.cols} rows={c.rows} rowKey={(t) => t.franchiseId} tint={false} phone minH={44} tone={(t, i) => (t.franchiseId === c.hi ? "mine" : rowTone(i))} />
      {!bare && <PhoneNote>{c.priced && shape.values ? "Navy is the cost, green the surplus over it. " : ""}Tap a team to mark it below.</PhoneNote>}
      {c.showMap && (<>
        <PhoneHead>{copy.mapTitle}</PhoneHead>
        {!bare && <PhoneNote top>{c.hiTeam?.name} in green. Up is {copy.mapY}; across is {copy.mapX}.</PhoneNote>}
        <Plot w={318} h={230} points={c.points} x1={c.xMax} yMax={c.yMax} xTicks={c.xTicks} yTicks={c.yTicks} even phone />
        {!bare && <PhoneNote top>{copy.mapNote}</PhoneNote>}
      </>)}
      <PhoneHead>{seasonsWord(page.seasons.length)} Runway</PhoneHead>
      <Runway fo={fo} c={c} phone />
      {!bare && <PhoneNote top>{shape.values ? copy.runNote : "Each column is one season: what today's keepers cost if they are kept again."}</PhoneNote>}
    </div>
  );
}
