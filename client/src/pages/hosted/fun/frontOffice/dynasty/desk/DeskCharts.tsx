/**Every roster in a season four ways, age against value four
 * ways, the seven seasons as the league's stream, and each team's place as a line. The seven season boxes over them are
 * gone ("i may want to just remove this entirely"); the one chart that shows a single season carries a small Season menu.
 * A team picked on one chart is marked on all of them.
 */
import { useState } from "react";
import { cn } from "@/lib/utils";
import { ordinal, plural } from "@shared/hosted/ordinal";
import { CHART_AGE_MAX, ageColumns, ageHill, ageLanes, chartAges, chartPlayers, hillAges, partPct, placeLines, teamAges, type ChartSide } from "@shared/hosted/foDynastyCharts";
import type { DfoPlayer, DfoTeam } from "@shared/hosted/foDynastyTypes";
import { Card, CardHead } from "../../../DesktopShell";
import { KeyMark, Segmented } from "../../../leagueFrame";
import { sortRows } from "../../foParts";
import { share } from "../../kdParts";
import { plotName, roundTicks } from "../../plotLabels";
import { AGE, Bar, DotNames, Fig, FoCard, GRID, MarkTeam, NAME_ON_CHART, Pick, PlayerCell, Plot, SegBar, T, TeamCell, sideRoom, spread, useKeptLook, useWidth, type DeskProps } from "./deskParts";

type Pt = [number, number];
const n1 = (n: number) => n.toFixed(1);
interface Marked { fo: DeskProps; hi: DfoTeam; mark: (id: string) => void }

export function DeskCharts({ fo }: { fo: DeskProps }) {
  const { teams, myFranchiseId } = fo.page;
  const [id, mark] = useState<string | null>(myFranchiseId);
  const hi = teams.find((t) => t.franchiseId === id) ?? teams[0];
  const shared = { fo, hi, mark };
  return <div data-testid="fo-charts"><FoCard fo={fo} /><Rosters {...shared} /><Ages {...shared} /><Runway {...shared} /><Ranks {...shared} /></div>;
}

const AgeKeys = () => <>{AGE.map((g) => <KeyMark key={g.key} className={`h-[11px] w-[11px] rounded-[2px] ${g.fill}`}>{g.label}</KeyMark>)}</>;
const markedRow = (on: boolean) => cn("grid items-center gap-x-3 border-b border-border/70 px-5 py-1.5 last:border-b-0", on && "bg-primary/10");

// ── Every Roster ─────────────────────────────────────────────────────────────

const ROSTER_LOOKS = [{ key: "bars", label: "Stacked Bars" }, { key: "mosaic", label: "League Mosaic" }, { key: "hills", label: "Age Hills" }, { key: "wings", label: "Young and Old" }] as const;
type RosterLook = (typeof ROSTER_LOOKS)[number]["key"];
const ORDERS = [{ key: "value", label: "Most Frank $" }, { key: "u25", label: "Most From 25 and Under" }, { key: "age", label: "Youngest" }] as const;
type Order = (typeof ORDERS)[number]["key"];

function Rosters({ fo, hi, mark }: Marked) {
  const { page, si } = fo;
  const [look, setLook] = useKeptLook<RosterLook>("rosters", ROSTER_LOOKS.map((x) => x.key));
  const [order, setOrder] = useState<Order>("value");
  const teams = sortRows(page.teams, (t) => { const s = t.seasons[si]; return order === "age" ? (s.age == null ? null : -s.age) : s[order]; }, -1);
  const info = (<>
    <span>Each roster's Frank $ in {page.seasons[si]}, split by how old its players are today. Click a team to mark it on the other charts.</span>
    {look === "mosaic" && <span>Width is the roster's Frank $, height is the share from each age group.</span>}
    {look === "hills" && <span>Each hill is a roster's Frank $ spread over its players' ages today, on one scale for every team.</span>}
  </>);
  const shared = { fo, hi, mark, teams };
  return (
    <Card>
      <CardHead title={`Every Roster in ${page.seasons[si]}, to Scale`} info={info} right={<Segmented items={[...ROSTER_LOOKS]} active={look} onChange={setLook} />} />
      <div data-testid="fo-chart-bars">
        <Bar right={look !== "hills" && look !== "wings" && <AgeKeys />}>
          <Segmented items={[...ORDERS]} active={order} onChange={setOrder} label="Order" />
          <Pick label="Season" value={String(page.seasons[si])} onChange={(v) => fo.setPlace({ season: Number(v) })}>{page.seasons.map((y) => <option key={y} value={y}>{y}</option>)}</Pick>
        </Bar>
        {look === "bars" && <Stacked {...shared} />}
        {look === "mosaic" && <Mosaic {...shared} />}
        {look === "hills" && <Hills {...shared} />}
        {look === "wings" && <Wings {...shared} />}
      </div>
    </Card>
  );
}

interface RosterProps extends Marked { teams: DfoTeam[] }

function Stacked({ fo, hi, mark, teams }: RosterProps) {
  const { page, f, si } = fo;
  return <>{teams.map((t) => {
    const s = t.seasons[si];
    return (
      <div key={t.franchiseId} className={cn(markedRow(t.franchiseId === hi.franchiseId), "text-[13px]")} style={{ gridTemplateColumns: "210px minmax(0,1fr) 70px 104px 92px" }}>
        <TeamCell fo={fo} t={t} onTeam={mark} />
        <SegBar width={share(s.value, page.charts.max)} parts={AGE.map((g) => ({ key: g.key, v: s[g.key], fill: g.fill, ink: g.ink, text: f.usd0(s[g.key]), title: `${g.label} ${f.usd0(s[g.key])}` }))} />
        <b className="text-right font-semibold">{f.usd0(s.value)}</b>
        <span className="text-right"><Fig sub="25 and Under">{partPct(s.u25, s.value) ?? "-"}</Fig></span>
        <span className="text-right"><Fig sub="Average Age">{f.age(s.age)}</Fig></span>
      </div>
    );
  })}</>;
}

function Mosaic({ fo, hi, mark, teams }: RosterProps) {
  const { f, si } = fo;
  const on = (t: DfoTeam) => t.franchiseId === hi.franchiseId;
  const drawn = teams.filter((t) => t.seasons[si].value > 0);
  return (
    <div className="px-5 py-3.5">
      <div className="flex h-[360px] gap-1">
        {drawn.map((t) => {
          const s = t.seasons[si];
          return (
            <button key={t.franchiseId} type="button" data-no-touch-target="" title={t.name} aria-label={t.name} aria-pressed={on(t)} onClick={() => mark(t.franchiseId)} style={{ flex: `${s.value} 0 0` }} className={cn("flex min-w-0 flex-col gap-0.5", on(t) && "rounded-[3px] outline outline-[3px] outline-offset-1 outline-primary")}>
              {AGE.map((g) => <span key={g.key} title={`${t.name}, ${g.label} ${f.usd0(s[g.key])}`} className={cn("grid min-h-0 w-full place-items-center text-[12px] font-semibold", g.fill, g.ink)} style={{ flex: `${Math.max(0, s[g.key])} 0 0` }}>{share(s[g.key], s.value) > 6 ? f.usd0(s[g.key]) : ""}</span>)}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex gap-1">
        {drawn.map((t) => <div key={t.franchiseId} style={{ flex: `${t.seasons[si].value} 0 0` }} className="min-w-0 text-center text-[12px] leading-[1.4]"><b className={cn(on(t) && "text-primary")}>{t.abbr}</b><br />{f.usd0(t.seasons[si].value)}<br /><span className="text-[11px] text-muted-foreground">Age {f.age(t.seasons[si].age)}</span></div>)}
      </div>
    </div>
  );
}

function Hills({ fo, hi, mark, teams }: RosterProps) {
  const { page, f, si } = fo;
  const [box, w] = useWidth();
  const rh = 46, x0 = sideRoom(teams.map((t) => t.name), 13), x1 = w - 130, h = teams.length * rh + 70, foot = h - 24;
  const last = hillAges[hillAges.length - 1], x = (a: number) => x0 + ((x1 - x0) * (a - hillAges[0])) / (last - hillAges[0]);
  const hills = teams.map((t) => ageHill(page.players, t.franchiseId, si));
  const top = Math.max(1, ...hills.flat());
  return (
    <Plot box={box} w={w} h={h} label="Frank $ by player age, a hill a team">
      {hillAges.filter((a) => a % 2 === 0).map((a) => <g key={a}><line x1={x(a)} x2={x(a)} y1={16} y2={foot} className={GRID} /><T x={x(a)} y={h - 6} a="middle">{a}</T></g>)}
      {teams.map((t, j) => {
        const b = 66 + j * rh, on = t.franchiseId === hi.franchiseId;
        return (
          <g key={t.franchiseId} onClick={() => mark(t.franchiseId)} className="cursor-pointer">
            <path d={`M${x(hillAges[0])},${b}${hills[j].map((v, i) => `L${n1(x(hillAges[i]))},${n1(b - (v / top) * 78)}`).join("")}L${x(last)},${b}Z`} className={cn("stroke-background", on ? "fill-primary" : "fill-secondary dark:fill-[#8FA3C4]")} fillOpacity={on ? 0.85 : 0.55} strokeWidth={1.5} />
            <T x={0} y={b - 6} px={13} cls={NAME_ON_CHART}>{t.name}</T><T x={w} y={b - 6} a="end" on={on}>{f.usd0(t.seasons[si].value)}, age {f.age(t.seasons[si].age)}</T>
          </g>
        );
      })}
    </Plot>
  );
}

function Wings({ fo, hi, mark, teams }: RosterProps) {
  const { f, si } = fo;
  const max = Math.max(1, ...teams.flatMap((t) => [t.seasons[si].u25, t.seasons[si].old]));
  const cols = { gridTemplateColumns: "210px minmax(0,1fr) 74px minmax(0,1fr) 70px 90px" };
  const wing = (v: number, fill: string) => <i className={cn("block h-[22px] rounded-[3px]", fill)} style={{ width: `${share(v, max) * 0.82}%` }} />;
  return (<>
    <div className="grid gap-x-3 border-b border-border bg-muted/60 px-5 py-2 text-[12px] font-semibold text-muted-foreground" style={cols}><span>Team</span><span className="text-right">25 and Under</span><span className="text-center">26 to 29</span><span>30 and Over</span><span className="text-right">Frank $</span><span className="text-right">Average Age</span></div>
    {teams.map((t) => {
      const s = t.seasons[si];
      return (
        <div key={t.franchiseId} className={cn(markedRow(t.franchiseId === hi.franchiseId), "text-[13px]")} style={cols}>
          <TeamCell fo={fo} t={t} onTeam={mark} />
          <span className="flex items-center justify-end gap-2"><b className="font-semibold">{f.usd0(s.u25)}</b>{wing(s.u25, "bg-primary")}</span>
          <span className="text-center">{f.usd0(s.mid)}</span>
          <span className="flex items-center gap-2">{wing(s.old, "bg-[#8793A5]")}<b className="font-semibold">{f.usd0(s.old)}</b></span>
          <b className="text-right font-semibold">{f.usd0(s.value)}</b><span className="text-right">{f.age(s.age)}</span>
        </div>
      );
    })}
  </>);
}

// ── Age Against Value ────────────────────────────────────────────────────────

const AGE_LOOKS = [{ key: "map", label: "Dot Map" }, { key: "cols", label: "Age Columns" }, { key: "lanes", label: "Age Lanes" }, { key: "bubbles", label: "Team Bubbles" }] as const;
type AgeLook = (typeof AGE_LOOKS)[number]["key"];
const SIDES: { key: ChartSide; label: string }[] = [{ key: "all", label: "All" }, { key: "H", label: "Hitters" }, { key: "P", label: "Pitchers" }];
interface Dollars { yMax: number; yTicks: readonly number[] }
interface AgeProps extends Marked { players: DfoPlayer[]; /** The dollar scale: the page's own for the whole league, fitted to hitters or pitchers alone. */ dollars: Dollars }

function Ages({ fo, hi, mark }: Marked) {
  const { page } = fo;
  const [look, setLook] = useKeptLook<AgeLook>("ages", AGE_LOOKS.map((x) => x.key));
  const [side, setSide] = useState<ChartSide>("all");
  const players = chartPlayers(page.players, side), top = Math.max(1, ...players.map((p) => p.total ?? 0));
  const shared = { fo, hi, mark, players, dollars: side === "all" ? page.charts.plot : { yMax: top * 1.05, yTicks: roundTicks(top, 5) } };
  const dot = "h-[11px] w-[11px] rounded-full";
  return (
    <Card>
      <CardHead title="Age Against Value" info={<><span>{page.copy.plotFoot}</span>{look === "bubbles" && <span>The bigger the circle, the more Frank $ the team has at that age. Youngest team first.</span>}{look === "cols" && <span>Click an age for its players.</span>}</>} right={<Segmented items={[...AGE_LOOKS]} active={look} onChange={setLook} />} />
      <div data-testid="fo-chart-plot">
        <Bar right={look === "bubbles" ? null : look === "cols" ? <><KeyMark className="h-[11px] w-[11px] rounded-[2px] bg-[#B8C3D4] dark:bg-[#5A6B85]">League</KeyMark><KeyMark className="h-[11px] w-[11px] rounded-[2px] bg-primary">{hi.name}</KeyMark></>
          : <><KeyMark className={`${dot} bg-secondary`}>In the Majors</KeyMark>{page.shape.minors && <KeyMark className={`${dot} border-2 border-secondary bg-background`}>In the Minors</KeyMark>}<KeyMark className={`${dot} bg-primary`}>{hi.name}</KeyMark></>}>
          <Segmented items={SIDES} active={side} onChange={setSide} label="Which players" />
          <MarkTeam teams={page.teams} value={hi.franchiseId} onChange={mark} />
        </Bar>
        {look === "map" && <DotMap {...shared} />}
        {look === "cols" && <AgeCols {...shared} />}
        {look === "lanes" && <Lanes {...shared} />}
        {look === "bubbles" && <Bubbles {...shared} />}
      </div>
    </Card>
  );
}

/** One player: filled in the majors, open in the minors, green on the marked team. */
function Dot({ fo, p, x, y, on, r }: { fo: DeskProps; p: DfoPlayer; x: number; y: number; on: boolean; r: number }) {
  const team = fo.page.teams.find((t) => t.franchiseId === p.franchiseId)?.name;
  return <circle cx={n1(x)} cy={n1(y)} r={r} strokeWidth={p.minors ? 2 : 1} fillOpacity={on || p.minors ? 1 : 0.72} className={p.minors ? cn("fill-background", on ? "stroke-primary" : "stroke-[#8793A5]") : cn("stroke-background", on ? "fill-primary" : "fill-secondary dark:fill-[#8FA3C4]")}><title>{`${p.name}, ${team}, ${fo.f.fv(p.total)}`}</title></circle>;
}

function DotMap({ fo, hi, players, dollars }: AgeProps) {
  const { plot } = fo.page.charts;
  const [box, w] = useWidth();
  const h = 500, x0 = 50, x1 = w - 20;
  const x = (a: number) => x0 + ((x1 - x0) * (a - plot.x0)) / (plot.x1 - plot.x0 || 1), y = (v: number) => 14 + (h - 60) * (1 - v / (dollars.yMax || 1));
  const on = (p: DfoPlayer) => p.franchiseId === hi.franchiseId;
  const rich = sortRows(players, (p) => p.total, -1);
  const named = [...rich.filter(on).slice(0, 9), ...rich.filter((p) => !on(p)).slice(0, 26)];
  const taken = rich.slice(0, 90).map((p): [number, number, number, number] => [x(p.age!) - 5, y(p.total!) - 5, x(p.age!) + 5, y(p.total!) + 5]);
  taken.push([0, y(0) + 2, w, h]);
  return (
    <Plot box={box} w={w} h={h} label="Each player's age today against his seven-year Frank $">
      {dollars.yTicks.map((v) => <g key={v}><line x1={x0} x2={x1} y1={y(v)} y2={y(v)} className={GRID} /><T x={x0 - 8} y={y(v) + 4} a="end">{fo.f.usd0(v)}</T></g>)}
      {plot.xTicks.map((a) => <T key={a} x={x(a)} y={h - 26} a="middle">{a}</T>)}
      <T x={x1} y={h - 6} a="end">Age Today</T>
      {[false, true].map((mine) => rich.filter((p) => on(p) === mine).map((p) => <Dot key={p.key} fo={fo} p={p} x={x(p.age!)} y={y(p.total!)} on={mine} r={mine ? 6 : 4.5} />))}
      <DotNames w={w} taken={taken} names={named.map((p) => ({ key: p.key, x: x(p.age!), y: y(p.total!), text: plotName(p.name), on: on(p) }))} />
    </Plot>
  );
}

const ageLabel = (a: number) => (a === CHART_AGE_MAX ? `${a}+` : a);

function AgeCols({ fo, hi, players }: AgeProps) {
  const { f, page } = fo;
  const [box, w] = useWidth();
  const cols = ageColumns(players, hi.franchiseId);
  const richest = [...cols].sort((a, b) => b.total - a.total)[0];
  const [age, setAge] = useState<number>(richest.age);
  const [all, setAll] = useState(false);
  const at = cols.find((c) => c.age === age)!;
  const h = 360, top = Math.max(1, richest.total), bw = w / cols.length, tall = (v: number) => ((h - 60) * v) / top;
  const teamName = new Map(page.teams.map((t) => [t.franchiseId, t.name] as const));
  return (<>
    <Plot box={box} w={w} h={h} label="Seven-year Frank $ by player age">
      {cols.map((c, i) => (
        <g key={c.age} onClick={() => { setAge(c.age); setAll(false); }} className="cursor-pointer">
          <title>{`Age ${ageLabel(c.age)}, ${plural(c.players.length, "player")}`}</title>
          <rect x={i * bw} y={0} width={bw} height={h} className={c.age === age ? "fill-primary/10" : "fill-transparent"} />
          <rect x={i * bw + 5} y={h - 34 - tall(c.total)} width={bw - 10} height={tall(c.total)} rx={3} className="fill-[#B8C3D4] dark:fill-[#5A6B85]" />
          <rect x={i * bw + 5} y={h - 34 - tall(c.mine)} width={bw - 10} height={tall(c.mine)} rx={3} className="fill-primary" />
          <T x={(i + 0.5) * bw} y={h - 40 - tall(c.total)} a="middle" px={11} on>{f.usd0(c.total)}</T><T x={(i + 0.5) * bw} y={h - 14} a="middle" on={c.age === age}>{ageLabel(c.age)}</T>
        </g>
      ))}
    </Plot>
    <div className="flex items-center justify-between border-y border-border bg-muted/60 px-5 py-2 text-[12px] font-semibold"><span>Age {age === CHART_AGE_MAX ? `${age} and Over` : age}</span><span>{plural(at.players.length, "player")}, {f.usd0(at.total)}</span></div>
    <div className="-mb-px grid grid-cols-4 overflow-hidden">
      {(all ? at.players : at.players.slice(0, 8)).map((p) => <div key={p.key} className={cn("flex justify-between gap-2 border-b border-r border-border px-3.5 py-3 text-[13px]", p.franchiseId === hi.franchiseId && "bg-primary/10")}><span><PlayerCell p={p} /><span className="block text-[11px] text-muted-foreground">{teamName.get(p.franchiseId)}</span></span><b className="font-semibold">{f.usd0(p.total)}</b></div>)}
    </div>
    {at.players.length > 8 && <div className="border-t border-border px-5 py-2.5"><button type="button" data-no-touch-target="" onClick={() => setAll(!all)} className="text-[12px] font-semibold text-primary hover:underline">{all ? "Show the Top 8" : `Show All ${at.players.length}`}</button></div>}
  </>);
}

/** Dots side by side on a line, each moved up or down until it covers no other. */
function swarm(xs: readonly number[], mid: number): Pt[] {
  const out: Pt[] = [];
  for (const x of xs) {
    let y = mid;
    for (let q = 0; q < 60; q++) {
      y = mid + (q % 2 ? 1 : -1) * Math.ceil(q / 2) * 3.2;
      if (Math.abs(y - mid) > 45) { y = mid + (q % 2 ? 45 : -45); break; }
      if (!out.some((o) => (o[0] - x) ** 2 + (o[1] - y) ** 2 < 72)) break;
    }
    out.push([x, y]);
  }
  return out;
}

function Lanes({ fo, hi, players, dollars }: AgeProps) {
  const { f } = fo;
  const { yMax, yTicks } = dollars;
  const [box, w] = useWidth();
  const lanes = ageLanes(players), lh = 108, h = lanes.length * lh + 26, x = (v: number) => 130 + ((w - 230) * v) / (yMax || 1);
  const on = (p: DfoPlayer) => p.franchiseId === hi.franchiseId;
  return (
    <Plot box={box} w={w} h={h} label="Players by age group along seven-year Frank $">
      {yTicks.map((v) => <g key={v}><line x1={x(v)} x2={x(v)} y1={0} y2={h - 24} className={GRID} /><T x={x(v)} y={h - 6} a="middle">{f.usd0(v)}</T></g>)}
      {lanes.map((lane, j) => {
        const mid = j * lh + lh / 2, at = swarm(lane.players.map((p) => x(p.total!)), mid), dots = lane.players.map((p, i) => ({ p, x: at[i][0], y: at[i][1] }));
        const named = [...dots.filter((d) => on(d.p)).slice(0, 4), ...dots.slice(0, 9).filter((d) => !on(d.p))];
        return (
          <g key={lane.label}>
            {j > 0 && <line x1={0} x2={w} y1={j * lh} y2={j * lh} className="stroke-border" />}
            <T x={0} y={mid - 2} px={13} on>{lane.label}</T><T x={0} y={mid + 15}>{lane.players.length}, {f.usd0(lane.total)}</T>
            {[false, true].map((mine) => dots.filter((d) => on(d.p) === mine).map((d) => <Dot key={d.p.key} fo={fo} p={d.p} x={d.x} y={d.y} on={mine} r={mine ? 5.5 : 4.2} />))}
            <DotNames w={w} taken={dots.map((d): [number, number, number, number] => [d.x - 4, d.y - 4, d.x + 4, d.y + 4])} names={named.map((d) => ({ key: d.p.key, x: d.x, y: d.y, text: plotName(d.p.name), on: on(d.p) }))} />
          </g>
        );
      })}
    </Plot>
  );
}

function Bubbles({ fo, hi, mark, players }: AgeProps) {
  const { f, page } = fo;
  const [box, w] = useWidth();
  const rows = teamAges(page.teams, players), rh = 42, h = rows.length * rh + 30, x0 = sideRoom(page.teams.map((t) => t.name), 13, 40);
  const x = (i: number) => x0 + (i * (w - x0 - 120)) / (chartAges.length - 1), top = Math.max(1, ...rows.flatMap((r) => r.cells.map((c) => c.total)));
  return (
    <Plot box={box} w={w} h={h} label="Each team's Frank $ at each age">
      {rows.map(({ team, cells }, j) => {
        const on = team.franchiseId === hi.franchiseId, y = j * rh + rh / 2;
        return (
          <g key={team.franchiseId} onClick={() => mark(team.franchiseId)} className="cursor-pointer">
            <rect x={-20} y={j * rh} width={w + 40} height={rh} className={on ? "fill-primary/10" : j % 2 ? "fill-card" : "fill-background"} />
            <T x={0} y={y + 4} px={13} cls={NAME_ON_CHART}>{team.name}</T><T x={w} y={y + 4} a="end" on>{f.age(team.age)}</T>
            {cells.map((c, i) => c.total > 1 && <circle key={c.age} cx={n1(x(i))} cy={y} r={n1(Math.max(2, 20 * Math.sqrt(c.total / top)))} fillOpacity={on ? 0.9 : 0.7} className={on ? "fill-primary" : "fill-secondary dark:fill-[#8FA3C4]"}><title>{`${team.name}, age ${ageLabel(c.age)}: ${f.usd0(c.total)} (${c.players.slice(0, 4).map((p) => plotName(p.name)).join(", ")})`}</title></circle>)}
          </g>
        );
      })}
      {chartAges.map((a, i) => <T key={a} x={x(i)} y={h - 8} a="middle">{ageLabel(a)}</T>)}<T x={w} y={h - 8} a="end">Average Age</T>
    </Plot>
  );
}

// ── The seven seasons ────────────────────────────────────────────────────────

const curve = (p: readonly Pt[]) => p.slice(1).map((b, k) => { const a = p[k], m = (a[0] + b[0]) / 2; return `C${n1(m)},${n1(a[1])} ${n1(m)},${n1(b[1])} ${n1(b[0])},${n1(b[1])}`; }).join("");

/** The whole league as one stream, a band a team as wide as its dollars that season. */
function Runway({ fo, hi, mark }: Marked) {
  const { page, f } = fo;
  const [box, w] = useWidth();
  const n = page.seasons.length, h = 430, max = Math.max(1, ...page.charts.band.map((b) => b.value)), sc = (h - 60) / max;
  const pad = sideRoom(page.teams.map((t) => `${t.name} ${f.usd0(page.charts.max)}`), 12, 28), x = (k: number) => pad + ((w - 2 * pad) * k) / Math.max(1, n - 1);
  const order = sortRows(page.teams, (t) => t.seasons[n - 1].value, -1);
  // Each season's bands start half of its total over the middle line and stack down in one order.
  const tops: number[][] = [page.charts.band.map((b) => (h - 30) / 2 - (b.value * sc) / 2 + 6)];
  for (const t of order) { const prev = tops[tops.length - 1]; tops.push(prev.map((y, k) => y + Math.max(0, t.seasons[k].value) * sc)); }
  const ends = (k: number) => spread(order.map((t, j) => ({ t, y: (tops[j][k] + tops[j + 1][k]) / 2 })), 15.5, h - 26);
  const on = (t: DfoTeam) => t.franchiseId === hi.franchiseId;
  return (
    <Card>
      <CardHead title="Seven-Season Runway" info={<><span>Each roster's Frank $ in every season, on one scale. Each band is a team and the whole stream is the league.</span><span>Click a team to mark it.</span></>} right={<MarkTeam teams={page.teams} value={hi.franchiseId} onChange={mark} />} />
      <div data-testid="fo-chart-runway">
        <Plot box={box} w={w} h={h} label="The league's Frank $ by season, a band a team">
          {order.map((t, j) => {
            const top = tops[j].map((y, k): Pt => [x(k), y]), under = tops[j + 1].map((y, k): Pt => [x(k), y]).reverse();
            return (
              <g key={t.franchiseId} onClick={() => mark(t.franchiseId)} className="cursor-pointer"><title>{t.name}</title>
                <path d={`M${n1(top[0][0])},${n1(top[0][1])}${curve(top)}L${n1(under[0][0])},${n1(under[0][1])}${curve(under)}Z`} strokeWidth={1.5} className={cn("stroke-background", on(t) ? "fill-primary" : j % 2 ? "fill-[#C5CEDA] dark:fill-[#4A5B75]" : "fill-[#D9DFE7] dark:fill-[#38475E]")} />
                {on(t) && t.seasons.map((s, k) => k > 0 && k < n - 1 && s.value * sc > 13 && <T key={s.season} x={x(k)} y={(tops[j][k] + tops[j + 1][k]) / 2 + 4} a="middle" cls="fill-white font-bold">{f.usd0(s.value)}</T>)}
              </g>
            );
          })}
          {page.charts.band.map((b, k) => <g key={b.season}><T x={x(k)} y={h - 4} a="middle">{b.season}</T><T x={x(k)} y={Math.max(12, tops[0][k] - 7)} a="middle" on>{f.usd0(b.value)}</T></g>)}
          {[0, n - 1].map((k) => ends(k).map((e) => <g key={`${k}-${e.t.franchiseId}`} onClick={() => mark(e.t.franchiseId)} className="cursor-pointer"><T x={k ? x(k) + 20 : x(k) - 20} y={e.y + 4} a={k ? "start" : "end"} on={on(e.t)}>{e.t.name} {f.usd0(e.t.seasons[k].value)}</T></g>))}
        </Plot>
      </div>
    </Card>
  );
}

/** Every team's place as a line from season to season. */
function Ranks({ fo, hi, mark }: Marked) {
  const { page } = fo;
  const [box, w] = useWidth();
  const n = page.seasons.length, count = page.teams.length, h = 40 * count, pad = sideRoom(page.teams.map((t) => t.name), 12, 30);
  const x = (k: number) => pad + ((w - 2 * pad) * k) / Math.max(1, n - 1), y = (p: number) => 14 + ((h - 46) * (p - 1)) / Math.max(1, count - 1);
  const lines = placeLines(page).map((l) => ({ ...l, t: page.teams.find((t) => t.franchiseId === l.franchiseId)!, on: l.franchiseId === hi.franchiseId })).sort((a, b) => Number(a.on) - Number(b.on));
  return (
    <Card>
      <CardHead title="League Rank by Season" info={<span>Who holds each place in Frank $ on the roster, {page.seasons[0]} to {page.seasons[n - 1]}. Click a team to mark it.</span>} right={<MarkTeam teams={page.teams} value={hi.franchiseId} onChange={mark} />} />
      <div data-testid="fo-chart-ranks">
        <Plot box={box} w={w} h={h} label="Each team's place by season">
          {page.seasons.map((s, k) => <T key={s} x={x(k)} y={h - 4} a="middle">{s}</T>)}
          {lines.map((l) => {
            const at = l.places.flatMap((p, k) => (p == null ? [] : [{ p, k }]));
            const path = at.map((q) => `${n1(x(q.k))},${n1(y(q.p))}`).join(" "), first = at[0], last = at[at.length - 1];
            return (
              <g key={l.franchiseId} onClick={() => mark(l.franchiseId)} className="cursor-pointer">
                <polyline points={path} fill="none" stroke="transparent" strokeWidth={14} /><polyline points={path} fill="none" strokeLinejoin="round" strokeWidth={l.on ? 3.5 : 1.75} className={l.on ? "stroke-primary" : "stroke-[#A9B5C6]"} />
                {at.map((q) => <g key={q.k}><title>{`${l.t.name}, ${ordinal(q.p)} in ${page.seasons[q.k]}, ${fo.f.usd0(l.t.seasons[q.k].value)}`}</title><circle cx={x(q.k)} cy={y(q.p)} r={l.on ? 12 : 10} strokeWidth={1.75} className={l.on ? "fill-primary stroke-primary" : "fill-background stroke-[#A9B5C6]"} /><T x={x(q.k)} y={y(q.p) + 4} a="middle" px={11} cls={l.on ? "fill-white font-semibold" : "fill-muted-foreground font-semibold"}>{q.p}</T></g>)}
                {first && <T x={x(first.k) - 18} y={y(first.p) + 4} a="end" on={l.on}>{l.t.name}</T>}{last && <T x={x(last.k) + 18} y={y(last.p) + 4} on={l.on}>{l.t.name}</T>}
              </g>
            );
          })}
        </Plot>
      </div>
    </Card>
  );
}
