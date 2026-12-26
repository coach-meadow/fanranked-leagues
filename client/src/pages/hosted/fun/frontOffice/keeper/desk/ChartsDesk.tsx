/**
 * Charts in the navy frame, a full-width card a chart. Frank $ Kept: each team's bar built from its own
 * keepers, named where a block is wide enough, with a switch to every keeper on one dollar scale ("toggle between named
 * blocks and keepers on a scale"), and to today's cost and surplus bars where keeping costs something. The map: every
 * player, last season's dollars (or his cost) across and next season's up, the ones off the line named. The runway: a dot
 * a season for each team on one line, and what it gains or loses by the last. The team marked is marked on all three.
 */
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { KfoPlayer, KfoTeam } from "@shared/hosted/foKeeperTypes";
import { plural } from "@shared/hosted/ordinal";
import { keptTotal, over0, runwayRows, v0, type RunwayBy } from "@shared/hosted/foKeeperCharts";
import { KeyMark, Segmented } from "../../../leagueFrame";
import { Card, CardHead } from "../../../DesktopShell";
import { seasonsWord, sortRows } from "../../foParts";
import { KD_FILL, LegendKey, Track, share, toneCls, yy } from "../../kdParts";
import { barSegments, chartMax, chartOrders, chartPriced, chartTeams, mapAxes, mapMarks, type ChartOrder } from "../../keeperChartModel";
import { placeNames, plotName, roundTicks, spreadApart, type Box } from "../../plotLabels";
import { keptOf } from "./deskModel";
import { DeskBar, INK, TeamCell, TeamSelect, type DeskProps } from "./deskParts";
import { useBoxWidth } from "../../useBoxWidth";

interface Marked { hi: string; setHi: (id: string) => void }

/** The blocks of a bar, the best keeper darkest. */
const NAVY_STEPS = ["#1C3155", "#33496F", "#4B6187", "#5B7096", "#64799D"], GREEN_STEPS = ["var(--brand-deep)", "color-mix(in srgb, var(--brand-deep), var(--brand-ink))", "var(--brand-ink)", "color-mix(in srgb, var(--brand-ink), var(--brand-mid))", "var(--brand-mid)"];
/** A team that has not saved: grey, dark enough for its white names. */
const UNSAVED_STEPS = ["#525E70", "#5B6779", "#647082", "#6B7789"];
const step = (list: readonly string[], i: number) => list[Math.min(i, list.length - 1)];

function ChartCard({ fo, m, title, info, tools, children, testId }: { fo: DeskProps; m: Marked; title: ReactNode; info: ReactNode; tools?: ReactNode; children: ReactNode; testId: string }) {
  return (
    <div data-testid={testId}><Card className="text-[13px]">
      <CardHead title={title} info={info} right={<span className="flex flex-wrap items-center gap-3.5">{tools}<TeamSelect teams={fo.page.teams} value={m.hi} onPick={m.setHi} label="Mark" showLabel /></span>} />
      {children}
    </Card></div>
  );
}

// ── Frank $ kept ─────────────────────────────────────────────────────────────

const ROW = "grid grid-cols-[180px_minmax(0,1fr)_64px_84px] items-center gap-x-4 border-b border-border/70 px-5 py-1.5 last:border-b-0";

interface Block { key: string; name: string; value: number; wide: number; title: (fv: (n: number | null) => string) => string }
/** A team's blocks, the best keeper first. The ones at the end too narrow for a name are one block, "3 more" over what they add up to. */
function blocksOf(kept: readonly KfoPlayer[], width: (n: number) => number): Block[] {
  const fits = (p: KfoPlayer) => width(over0(v0(p))) >= plotName(p.name).length * 6.6 + 10;
  const named = kept.map(fits).lastIndexOf(true) + 1, small = kept.slice(named);
  const alone = small.length > 1 ? kept.slice(0, named) : kept;
  const each = alone.map((p): Block => ({ key: p.playerId, name: plotName(p.name), value: over0(v0(p)), wide: width(over0(v0(p))), title: (fv) => `${p.name} ${fv(v0(p))}` }));
  if (alone.length === kept.length) return each;
  const value = keptTotal(small);
  return [...each, { key: "more", name: `${small.length} more`, value, wide: width(value), title: (fv) => small.map((p) => `${p.name} ${fv(v0(p))}`).join(", ") }];
}

function Blocks({ fo, m }: { fo: DeskProps; m: Marked }) {
  const { page, f } = fo;
  const [ref, w] = useBoxWidth(880);
  const teams = chartTeams(page.teams, "val");
  const kept = new Map(teams.map((t) => [t.franchiseId, keptOf(page.players, t.franchiseId)] as const));
  const max = Math.max(1, ...teams.map((t) => keptTotal(kept.get(t.franchiseId)!)));
  return (<>
    {teams.map((t, r) => {
      const on = t.franchiseId === m.hi;
      return (
        <div key={t.franchiseId} className={cn(ROW, on && "bg-primary/10")} data-testid={`fo-blocks-${t.franchiseId}`}>
          <TeamCell fo={fo} id={t.franchiseId} name={t.name} onClick={() => m.setHi(t.franchiseId)} testId={`fo-chart-team-${t.franchiseId}`} />
          <div ref={r === 0 ? ref : undefined} className="flex h-9 overflow-hidden rounded-[4px]">
            {blocksOf(kept.get(t.franchiseId)!, (n) => (n / max) * w).map(({ key, name, value, title, wide }, i) => {
              const named = wide >= name.length * 6.6 + 10;
              return (
                <span key={key} title={title(f.fv)} className="flex flex-col items-center justify-center overflow-hidden whitespace-nowrap border-r border-white text-[11px] leading-[1.25] text-white last:border-r-0 dark:border-background" style={{ width: `${share(value, max)}%`, background: step(on ? GREEN_STEPS : t.unsaved ? UNSAVED_STEPS : NAVY_STEPS, i) }}>
                  {named && <b className="font-semibold">{name}</b>}{wide >= 26 && <span>{f.usd0(value)}</span>}
                </span>
              );
            })}
          </div>
          <span className="text-right font-semibold">{f.usd0(t.books[0].value)}</span>
          <span className="text-right">{t.unsaved ? <span className="text-muted-foreground">Not Saved</span> : plural(t.books[0].n, "keeper")}</span>
        </div>
      );
    })}
  </>);
}

function OnAScale({ fo, m }: { fo: DeskProps; m: Marked }) {
  const { page, f } = fo;
  const [ref, w] = useBoxWidth(1240);
  const teams = chartTeams(page.teams, "val");
  const H = 420, L = 44, T = 18, B = 74, base = H - B;
  const kept = teams.map((t) => keptOf(page.players, t.franchiseId));
  const top = Math.max(1, ...kept.flat().map((p) => over0(v0(p)))) * 1.02;
  const y = (n: number) => base - (n / top) * (base - T);
  const col = (w - L) / teams.length;
  // Every name clears the next column's line, or the column carries none and the dots answer on hover.
  const fits = (name: string) => name.length * 5.8 < col - 16;
  return (
    <div ref={ref} className="px-5 py-2" data-testid="fo-swarm">
      <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} className="block text-[12px] tabular-nums" role="group" aria-label="Every keeper by team on one dollar scale">
        {teams.map((t, i) => t.franchiseId === m.hi && <rect key={t.franchiseId} x={L + i * col} y={4} width={col} height={H - 6} rx={6} className="fill-primary/10" />)}
        {roundTicks(top, 5).map((n) => <g key={n}><line x1={L} x2={w} y1={y(n)} y2={y(n)} className={INK.grid} /><text x={L - 8} y={y(n) + 4} textAnchor="end" className={INK.mute}>{f.usd0(n)}</text></g>)}
        {teams.map((t, i) => {
          const on = t.franchiseId === m.hi, x = L + i * col + Math.min(16, col * 0.18), mid = L + (i + 0.5) * col, list = kept[i];
          const ys = list.map((p) => y(over0(v0(p)))), at = spreadApart(ys, 13, T, base);
          return (
            <g key={t.franchiseId} onClick={() => m.setHi(t.franchiseId)} className="cursor-pointer">
              <rect x={L + i * col} y={4} width={col} height={H - 6} className="fill-transparent" />
              {ys.length > 1 && <line x1={x} x2={x} y1={ys[0]} y2={ys[ys.length - 1]} strokeWidth={4} strokeLinecap="round" className={on ? "stroke-[#A5D08C] dark:stroke-[#4F7A3A]" : "stroke-[#C9D1DE] dark:stroke-[#3B4A63]"} />}
              {list.map((p, k) => <circle key={p.playerId} cx={x} cy={ys[k]} r={5.5} strokeWidth={1.5} className={cn("stroke-background", on ? INK.green : t.unsaved ? "fill-[#6B7789]" : INK.navy)}><title>{`${p.name} ${f.fv(v0(p))}`}</title></circle>)}
              {list.map((p, k) => fits(plotName(p.name)) && <text key={p.playerId} x={x + 10} y={at[k] + 4} className={cn("text-[11px]", on ? INK.text : INK.mute)}>{plotName(p.name)}</text>)}
              <text x={mid} y={H - 46} textAnchor="middle" className="fill-foreground font-bold">{t.abbr}</text>
              <text x={mid} y={H - 29} textAnchor="middle" className={INK.text}>{f.usd0(t.books[0].value)}</text>
              {col > 62 && <text x={mid} y={H - 13} textAnchor="middle" className={cn("text-[11px]", INK.mute)}>{t.unsaved ? "Not Saved" : plural(t.books[0].n, "keeper")}</text>}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Today's bars, for a league whose keepers cost something: the cost, and the surplus over it. */
function CostBars({ fo, m, order }: { fo: DeskProps; m: Marked; order: ChartOrder }) {
  const { page, f } = fo;
  const { shape } = page;
  const max = chartMax(page.teams);
  const grid = shape.values ? "grid-cols-[180px_minmax(0,1fr)_76px_76px_76px_76px]" : "grid-cols-[180px_minmax(0,1fr)_76px_76px]";
  return (<>
    <div className={`grid gap-x-4 border-b border-border bg-muted/60 px-5 py-2 text-right text-[12px] font-bold text-muted-foreground ${grid}`}>
      <span className="text-left">Team</span><span className="text-left">{f.usd0(0)} to {f.usd0(max)}</span><span>{shape.cost === "salary" ? "Salary" : "Rd Value"}</span>{shape.values && <><span>Proj $</span><span>Surplus</span></>}<span>Keepers</span>
    </div>
    {chartTeams(page.teams, order).map((t) => {
      const b = t.books[0];
      return (
        <div key={t.franchiseId} className={cn(`grid items-center gap-x-4 border-b border-border/70 px-5 py-1.5 text-right last:border-b-0 ${grid}`, t.franchiseId === m.hi && "bg-primary/10")}>
          <span className="text-left"><TeamCell fo={fo} id={t.franchiseId} name={t.name} onClick={() => m.setHi(t.franchiseId)} testId={`fo-chart-team-${t.franchiseId}`} /></span>
          <Track segs={barSegments(b, shape, max).map((g) => ({ fill: KD_FILL[g.fill], w: g.w }))} />
          <span>{f.usd0(b.cost)}</span>{shape.values && <><span>{f.usd0(b.value)}</span><span className={toneCls(b.net)}>{f.signed0(b.net)}</span></>}<span>{b.n}</span>
        </div>
      );
    })}
  </>);
}

type BarView = "blocks" | "scale" | "cost";

function KeptChart({ fo, m }: { fo: DeskProps; m: Marked }) {
  const { page } = fo;
  const { shape, copy } = page;
  const priced = chartPriced(shape);
  const items: { key: BarView; label: string }[] = [
    ...(shape.values ? [{ key: "blocks" as const, label: "Named Blocks" }, { key: "scale" as const, label: "Keepers on a Scale" }] : []),
    ...(priced ? [{ key: "cost" as const, label: shape.values ? "Cost and Surplus" : "Cost" }] : []),
  ];
  const [pick, setPick] = useState<BarView>(items[0]?.key ?? "cost");
  const [orderPick, setOrder] = useState<ChartOrder>("net");
  const { order, orders } = chartOrders(shape, orderPick);
  const title = pick === "cost" ? copy.barsTitle : pick === "scale" ? "Every Keeper by Team" : "Proj $ Kept by Team, to Scale";
  return (
    <ChartCard fo={fo} m={m} title={title} testId="fo-chart-bars"
      info={<><span>{pick === "cost" ? "The whole bar is the Proj $ a team keeps, set against what its keepers cost." : pick === "scale" ? "Every dot is a keeper, placed at his Proj $ for next season." : "Each block is a keeper, as wide as his Proj $ for next season. Hold the pointer on a block for who is in it."}</span><span>Press a team to mark it on every chart. A grey team has not saved its keepers.</span></>}
      tools={items.length > 1 && <Segmented items={items} active={pick} onChange={(v: BarView) => setPick(v)} />}>
      {pick === "cost" && shape.values && (
        <DeskBar><span className="mr-auto text-[12px] text-muted-foreground"><LegendKey className={KD_FILL.sal}>{copy.keptHead}</LegendKey><LegendKey className={KD_FILL.val}>Surplus: Proj $ Over the Cost</LegendKey><LegendKey className={KD_FILL.dead}>Cost Over Proj $</LegendKey></span>{orders.length > 1 && <Segmented items={orders} active={order} onChange={(v: ChartOrder) => setOrder(v)} label="Order" />}</DeskBar>
      )}
      {pick === "blocks" ? <Blocks fo={fo} m={m} /> : pick === "scale" ? <OnAScale fo={fo} m={m} /> : <CostBars fo={fo} m={m} order={order} />}
    </ChartCard>
  );
}

// ── The map ──────────────────────────────────────────────────────────────────

type MapView = "all" | "kept" | "back";
/** Players the map tries to name off the line, the farthest first. */
const NAMED_OFF = 34;

function MapChart({ fo, m }: { fo: DeskProps; m: Marked }) {
  const { page, f } = fo;
  const [ref, w] = useBoxWidth(1240);
  const [show, setShow] = useState<MapView>("all");
  const every = mapMarks(page);
  const { xMax, yMax } = mapAxes(every);
  const marks = every.filter((k) => (show === "all" ? true : k.p.kept === (show === "kept")));
  const H = 480, L = 46, R = 24, T = 16, B = 46;
  const x = (n: number) => L + (n / xMax) * (w - L - R), y = (n: number) => H - B - (n / yMax) * (H - B - T);
  const mine = (p: KfoPlayer) => p.franchiseId === m.hi;
  const drawn = [...marks].sort((a, b) => Number(mine(a.p)) - Number(mine(b.p)) || Number(a.p.kept) - Number(b.p.kept));
  // The marked team's players by name first, then the ones farthest from the line, the richest of them ahead.
  const far = sortRows(marks.filter((k) => !mine(k.p)), (k) => Math.abs(k.y - k.x) + Math.max(k.x, k.y), -1).slice(0, NAMED_OFF);
  const want = [...sortRows(marks.filter((k) => mine(k.p)), (k) => Math.max(k.x, k.y), -1), ...far];
  const taken: Box[] = marks.map((k) => [x(k.x) - 5, y(k.y) - 5, x(k.x) + 5, y(k.y) + 5]);
  taken.push([0, 0, L - 4, H], [0, H - B + 4, w, H]);
  const names = placeNames(want.map((k) => ({ key: `${k.p.franchiseId}:${k.p.playerId}`, x: x(k.x), y: y(k.y), text: plotName(k.p.name) })), taken, w);
  const my = new Set(marks.filter((k) => mine(k.p)).map((k) => `${k.p.franchiseId}:${k.p.playerId}`));
  const line = Math.min(xMax, yMax);
  const team = page.teams.find((t) => t.franchiseId === m.hi)?.name;
  if (!every.length) return null;
  return (
    <ChartCard fo={fo} m={m} title={page.copy.mapTitle} testId="fo-chart-map" info={<><span>Every dot is a player on a roster. Up is {page.copy.mapY}; across is {page.copy.mapX}.</span><span>{page.copy.mapNote}</span></>}
      tools={<Segmented items={[{ key: "all", label: "All Players" }, { key: "kept", label: "Kept" }, { key: "back", label: "Thrown Back" }]} active={show} onChange={(v: MapView) => setShow(v)} label="Which players" />}>
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-b border-border px-5 py-2.5 text-[12px] text-muted-foreground">
        <KeyMark className="h-[11px] w-[11px] rounded-full bg-secondary dark:bg-[#8FA3C4]">Kept</KeyMark><KeyMark className="h-[11px] w-[11px] rounded-full border-2 border-[#8793A5]">Not Kept</KeyMark>
        <KeyMark className="h-[11px] w-[11px] rounded-full bg-[color:var(--brand-ink)] dark:bg-primary">{team}, Kept</KeyMark><KeyMark className="h-[11px] w-[11px] rounded-full border-2 border-[color:var(--brand-ink)] dark:border-primary">{team}, Not Kept</KeyMark>
      </div>
      <div ref={ref} className="px-5 pb-3 pt-2">
        <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} className="block text-[12px] tabular-nums" role="img" aria-label={`${page.copy.mapY} against ${page.copy.mapX}`}>
          {roundTicks(yMax, 5).map((n) => <g key={n}><line x1={L} x2={w - R} y1={y(n)} y2={y(n)} className={INK.grid} /><text x={L - 8} y={y(n) + 4} textAnchor="end" className={INK.mute}>{f.usd0(n)}</text></g>)}
          {roundTicks(xMax, 6).map((n) => <text key={n} x={x(n)} y={H - B + 18} textAnchor="middle" className={INK.mute}>{f.usd0(n)}</text>)}
          <line x1={x(0)} y1={y(0)} x2={x(line)} y2={y(line)} strokeDasharray="4 4" className={INK.greyLine} />
          <text x={L} y={T - 3} className={INK.mute}>{page.copy.mapY}</text>
          <text x={w - R} y={H - 6} textAnchor="end" className={INK.mute}>{page.copy.mapX}</text>
          {drawn.map((k) => {
            const on = mine(k.p);
            return <circle key={`${k.p.franchiseId}:${k.p.playerId}`} cx={x(k.x)} cy={y(k.y)} r={on ? 6 : 4.75} strokeWidth={k.p.kept ? 1.25 : on ? 2 : 1.5}
              className={k.p.kept ? cn("stroke-background", on ? INK.green : INK.navy) : cn("fill-background", on ? INK.greenLine : INK.greyLine)}><title>{`${k.p.name}: ${f.fv(k.x)} across, ${f.fv(k.y)} up`}</title></circle>;
          })}
          {names.map((n) => <text key={n.key} x={n.tx} y={n.ty} textAnchor={n.anchor} className={my.has(n.key) ? "fill-foreground font-bold" : INK.mute}>{n.text}</text>)}
        </svg>
      </div>
    </ChartCard>
  );
}

// ── The runway ───────────────────────────────────────────────────────────────

const RUN = "grid grid-cols-[170px_minmax(0,1fr)_72px] items-center gap-x-4 px-5";

function RunwayChart({ fo, m }: { fo: DeskProps; m: Marked }) {
  const { page, f } = fo;
  const { shape } = page;
  const both = shape.values && chartPriced(shape);
  const [by, setBy] = useState<RunwayBy>(shape.values ? "value" : "cost");
  const rows = runwayRows(page.teams, by);
  const max = Math.max(1, ...rows.map((r) => r.hi)), end = max * 1.1;
  const ticks = roundTicks(max, 6), at = (n: number) => `${share(n, end)}%`;
  const what = by === "value" ? "Proj $ of today's keepers" : `${page.copy.keptHead} of today's keepers`;
  const label = (t: KfoTeam, a: { season: number; v: number }, first: boolean) => <span className={first ? cn("font-semibold", t.unsaved ? "text-muted-foreground" : "text-foreground") : "text-muted-foreground"}>{yy(a.season)} {f.usd0(a.v)}</span>;
  return (
    <ChartCard fo={fo} m={m} title={`${seasonsWord(page.seasons.length)} Runway`} testId="fo-chart-runway"
      info={<><span>A dot a season: the {what} if they are kept again each year. The big dot is {page.seasons[0]}, the open one {page.seasons[page.seasons.length - 1]}.</span><span>The figure at the right is the last season less the first.</span></>}
      tools={both && <Segmented items={[{ key: "value", label: "Proj $" }, { key: "cost", label: page.copy.keptHead }]} active={by} onChange={(v: RunwayBy) => setBy(v)} label="Drawn by" />}>
      <div className="relative py-2 text-[12px] tabular-nums">
        <div aria-hidden className={`pointer-events-none absolute inset-0 pb-9 ${RUN}`}><span /><span className="relative h-full">{ticks.map((n) => <i key={n} className="absolute inset-y-0 w-px bg-border" style={{ left: at(n) }} />)}</span><span /></div>
        {rows.map(({ team: t, at: dots, lo, hi, change }) => {
          const on = t.franchiseId === m.hi, first = dots[0], last = dots[dots.length - 1], falls = last.v <= first.v;
          return (
            <div key={t.franchiseId} className={cn("relative h-9", RUN, on && "bg-primary/10")} data-testid={`fo-run-${t.franchiseId}`}>
              <button type="button" data-no-touch-target="" onClick={() => m.setHi(t.franchiseId)} className="text-left text-[13px] font-semibold leading-tight text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">{t.name}</button>
              <span className="relative block h-full">
                <i aria-hidden className={cn("absolute top-4 h-1 rounded", on ? "bg-[#A5D08C] dark:bg-[#4F7A3A]" : "bg-[#C9D1DE] dark:bg-[#3B4A63]")} style={{ left: at(lo), width: `${share(hi - lo, end)}%` }} />
                {[...dots].reverse().map((a) => {
                  const big = a === first, open = a === last;
                  return <i key={a.season} title={`${a.season}: ${f.usd0(a.v)}`} className={cn("absolute rounded-full", big ? "top-[10px] -ml-2 h-4 w-4" : open ? "top-3 -ml-1.5 h-3 w-3 border-2 bg-background" : "top-[13px] -ml-[5px] h-2.5 w-2.5", open ? (on ? "border-[color:var(--brand-ink)] dark:border-primary" : "border-secondary dark:border-[#8FA3C4]") : on ? "bg-[color:var(--brand-ink)] dark:bg-primary" : "bg-secondary dark:bg-[#8FA3C4]")} style={{ left: at(a.v) }} />;
                })}
                <span className="absolute top-[9px] -translate-x-full whitespace-nowrap pr-3" style={{ left: at(lo) }}>{falls ? label(t, last, false) : label(t, first, true)}</span>
                <span className="absolute top-[9px] whitespace-nowrap pl-3.5" style={{ left: at(hi) }}>{falls ? label(t, first, true) : label(t, last, false)}</span>
              </span>
              <span className={cn("text-right text-[13px]", by === "value" ? toneCls(change) : "font-semibold")}>{f.signed0(change)}</span>
            </div>
          );
        })}
        <div className={`pt-2 text-muted-foreground ${RUN}`}><span /><span className="relative block h-5">{ticks.map((n) => <span key={n} className="absolute -translate-x-1/2" style={{ left: at(n) }}>{f.usd0(n)}</span>)}</span><span /></div>
      </div>
    </ChartCard>
  );
}

export function ChartsDesk({ fo }: { fo: DeskProps }) {
  const { page } = fo;
  const [hi, setHi] = useState<string>(page.myFranchiseId ?? page.teams[0]?.franchiseId ?? "");
  const m = { hi, setHi };
  return <div data-testid="fo-charts"><KeptChart fo={fo} m={m} />{page.shape.values && <MapChart fo={fo} m={m} />}<RunwayChart fo={fo} m={m} /></div>;
}
