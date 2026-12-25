/**
 * Every Contract on the desktop: three views on a toggle. Table is every deal in one
 * sortable list. Cost Against Value is every deal as a dot, cost across and Frank's dollars up. Payroll Blocks by Team is
 * each team's cap as a row of blocks as wide as the salaries. The two pictures open a deal's figures on a click and keep
 * the same sortable list under them. Every figure is a field the server sent.
 */
import { useState, type ReactNode } from "react";
import { usePlotSize } from "@/hooks/usePlotSize";
import { cn } from "@/lib/utils";
import { deadAndRetained } from "@shared/hosted/capWhatIf";
import type { FoContract } from "@shared/hosted/frontOfficeTypes";
import { FOCUS } from "../../AppShell";
import { Card, CardHead } from "../../DesktopShell";
import { Segmented } from "../../leagueFrame";
import { anyOf, isHeld, nextSort, pct, sortRows, toneOf, type FoProps, type SortState } from "../foParts";
import { lastName } from "@shared/mockDraft/oddsView";
import { axisStep, dotLabels, type Dot } from "./plot";
import { DealStrip, MoreRow, NAVY_FILL, PlayerOne, PlayerTwo, RED_FILL, SortBtn, TeamTag, ToolRow, WorthKey, ariaSort, figureWidth, listRow, useTdClass, useThClass } from "./parts";

type Look = "table" | "map" | "blocks";
type Filter = "all" | "ending" | "multi" | "mine";
type CSort = "name" | "team" | "sal" | "left" | "v" | "n" | "vDeal" | "cDeal" | "nDeal" | "cut";

/** What he counts against the cap this season. */
const hitNow = (c: FoContract) => c.seasons[0]?.hit ?? null;
const FIELD: Record<CSort, (c: FoContract) => number | string | null | undefined> = {
  name: (c) => c.name, team: (c) => c.teamName, sal: hitNow, left: (c) => c.yearsLeft, v: (c) => c.seasons[0]?.value, n: (c) => c.netNow,
  vDeal: (c) => c.valueOverDeal, cDeal: (c) => c.costOverDeal, nDeal: (c) => c.netOverDeal, cut: (c) => c.cutCost,
};

const INFO: Record<Look, ReactNode> = {
  table: null,
  map: <span>Each dot is a contract. Above the dashed line he is worth more than he costs. Click a dot for its figures.</span>,
  blocks: <span>Each block is a contract, as wide as its salary. Click one for its figures. A player who counts $0 shows only in the table.</span>,
};
export function contractsInfo({ page }: Pick<FoProps, "page">, look: Look): ReactNode {
  return <><span>{page.copy.contracts}</span>{INFO[look]}</>;
}

export function EveryContract({ fo }: { fo: FoProps }) {
  const { page, values } = fo;
  const [lookPick, setLook] = useState<Look>("table");
  const [filter, setFilter] = useState<Filter>("all");
  const [picked, setPicked] = useState<string | null>(null);
  const every = page.teams.flatMap((t) => t.contracts);
  const mineId = page.myFranchiseId;
  // The map needs Frank's dollars for its height, so it is not offered where they are off.
  const vNow = values && anyOf(every, (c) => c.seasons[0]?.value);
  const vDeal = values && anyOf(every, (c) => c.valueOverDeal);
  const looks: { key: Look; label: string }[] = [{ key: "table", label: "Table" }, ...(vNow || vDeal ? [{ key: "map" as const, label: "Cost Against Value" }] : []), { key: "blocks", label: "Payroll Blocks by Team" }];
  const look = looks.some((l) => l.key === lookPick) ? lookPick : "table";
  const filters: { key: Filter; label: string }[] = [
    { key: "all", label: "All Contracts" }, { key: "ending", label: `Ending After ${page.season}` }, { key: "multi", label: "Two Years or More Left" },
    ...(mineId ? [{ key: "mine" as const, label: "My Team" }] : []),
  ];
  const list = every.filter((c) => (filter === "ending" ? c.finalSeason === page.season : filter === "multi" ? c.yearsLeft > 1 : filter === "mine" ? c.franchiseId === mineId : true));
  // The deal the pictures open with: the reader's biggest, else the league's.
  const big = sortRows(list, hitNow, -1);
  const pick = list.find((c) => c.playerId === picked) ?? big.find((c) => c.franchiseId === mineId) ?? big[0];
  const tools = (extra?: ReactNode) => (
    <ToolRow>
      <Segmented items={filters} active={filter} onChange={setFilter} label="Which contracts" />
      <span className="text-[12px] text-muted-foreground">{list.length === 1 ? "1 contract" : `${list.length} contracts`}</span>
      {extra}
    </ToolRow>
  );
  return (
    <div data-testid="fo-contracts">
      <Card>
        <CardHead title="Every Contract" info={contractsInfo(fo, look)} right={<Segmented items={looks} active={look} onChange={setLook} label="Layout" />} />
        {look === "map" ? <ContractMap fo={fo} list={list} pick={pick} onPick={setPicked} tools={tools} canNow={vNow} canDeal={vDeal} />
          : look === "blocks" ? <PayrollBlocks fo={fo} list={list} pick={pick} onPick={setPicked} tools={tools} whole={filter === "all"} />
            : tools()}
        <ContractTable key={look === "table" ? "full" : "under"} fo={fo} list={list} vNow={vNow} vDeal={vDeal} dense={look !== "table"} top={look === "table" ? 20 : 8} />
      </Card>
    </div>
  );
}

function ContractTable({ fo, list, vNow, vDeal, dense, top }: { fo: FoProps; list: FoContract[]; vNow: boolean; vDeal: boolean; dense: boolean; top: number }) {
  const { page, f } = fo;
  const [sortPick, setSort] = useState<SortState<CSort> | null>(null);
  const [all, setAll] = useState(false);
  const th = useThClass(), td = useTdClass();
  const sort: SortState<CSort> = sortPick ?? { key: vDeal ? "nDeal" : "sal", dir: -1 };
  const head = page.valuesHead, season = page.season;
  const rows = sortRows(list, FIELD[sort.key], sort.dir);
  const net = (n: number | null) => <span className={toneOf(n)}>{f.signedTenth(n)}</span>;
  const figs: { k: CSort; label: string; sep?: boolean; bold?: boolean; text: (c: FoContract) => string; draw?: (c: FoContract) => ReactNode }[] = [
    { k: "sal", label: `${season} Salary`, bold: true, text: (c) => f.usd(hitNow(c)) },
    { k: "left", label: "Years Left", text: (c) => (c.yearsLeft > 0 ? String(c.yearsLeft) : c.yearsText), draw: (c) => (dense ? <>{c.yearsLeft > 0 ? c.yearsLeft : c.yearsText}, <span className="text-muted-foreground">through {c.finalSeason}</span></> : <>{c.yearsLeft > 0 ? c.yearsLeft : c.yearsText}<span className="block text-[11px] leading-[1.25] text-muted-foreground">Through {c.finalSeason}</span></>) },
    ...(vNow ? [{ k: "v" as const, label: `${head} ${season}`, sep: true, text: (c: FoContract) => f.fv(c.seasons[0]?.value) }, { k: "n" as const, label: "Less Salary", text: (c: FoContract) => f.signedTenth(c.netNow), draw: (c: FoContract) => net(c.netNow) }] : []),
    ...(vDeal ? [{ k: "vDeal" as const, label: `${head} Over Deal`, sep: true, text: (c: FoContract) => f.fv(c.valueOverDeal) }] : []),
    { k: "cDeal", label: "Cost Over Deal", sep: !vDeal, text: (c) => f.usd(c.costOverDeal) },
    ...(vDeal ? [{ k: "nDeal" as const, label: "Net Over Deal", text: (c: FoContract) => f.signedTenth(c.netOverDeal), draw: (c: FoContract) => net(c.netOverDeal) }] : []),
    { k: "cut", label: "Cut Cost", sep: true, text: (c) => f.usd(c.cutCost) },
  ];
  // With few columns the headers have room for one line.
  const wrap = figs.length > 5;
  const width = Math.max(dense ? 104 : 92, figureWidth(figs.map((x) => x.label), rows.map((c) => figs.map((x) => x.text(c))), wrap));
  const onSort = (k: CSort) => setSort(nextSort(sort, k));
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-[13px]">
          <thead><tr>
            <th scope="col" className={cn(th({ first: true, wrap }), "w-12")}>#</th>
            <th scope="col" aria-sort={ariaSort(sort, "name")} className={th({ wrap })}><SortBtn k="name" label="Player" sort={sort} onSort={onSort} /></th>
            <th scope="col" aria-sort={ariaSort(sort, "team")} className={cn(th({ wrap }), dense ? "min-w-[140px]" : "min-w-[178px]")}><SortBtn k="team" label="Team" sort={sort} onSort={onSort} /></th>
            {figs.map((x, i) => <th key={x.k} scope="col" aria-sort={ariaSort(sort, x.k)} style={{ width }} className={th({ right: true, wrap, sep: x.sep, last: i === figs.length - 1 })}><SortBtn k={x.k} label={x.label} sort={sort} onSort={onSort} /></th>)}
          </tr></thead>
          <tbody>
            {(all ? rows : rows.slice(0, top)).map((c, i) => (
              <tr key={c.playerId} className={listRow(i, !!page.myFranchiseId && c.franchiseId === page.myFranchiseId)}>
                <td className={cn(td({ first: true }), "text-muted-foreground")}>{i + 1}</td>
                <td className={td()}>{dense ? <PlayerOne p={c} /> : <PlayerTwo p={c} note={isHeld(c) ? c.note : null} />}</td>
                <td className={td()}><TeamTag id={c.franchiseId} name={c.teamName} size={dense ? 0 : 24} /></td>
                {figs.map((x, j) => <td key={x.k} className={cn(td({ right: true, sep: x.sep, last: j === figs.length - 1 }), "whitespace-nowrap tabular-nums", x.bold && "font-semibold")}>{x.draw ? x.draw(c) : x.text(c)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <MoreRow all={all} onAll={setAll} count={rows.length} top={top} />
    </>
  );
}

interface PictureProps { fo: FoProps; list: FoContract[]; pick: FoContract | undefined; onPick: (id: string) => void; tools: (extra?: ReactNode) => ReactNode }

/** Every deal as a dot: what he costs across, what Frank has him worth up, and the line where the two are even. */
function ContractMap({ fo, list, pick, onPick, tools, canNow, canDeal }: PictureProps & { canNow: boolean; canDeal: boolean }) {
  const { page, f, values } = fo;
  const [spanPick, setSpan] = useState<"now" | "deal">("now");
  const span = spanPick === "now" ? (canNow ? "now" : "deal") : canDeal ? "deal" : "now";
  const [ref, W, H] = usePlotSize(520);
  const head = page.valuesHead;
  const cost = (c: FoContract) => (span === "deal" ? c.costOverDeal : hitNow(c)) ?? null;
  const worth = (c: FoContract) => (span === "deal" ? c.valueOverDeal : c.seasons[0]?.value) ?? null;
  const pts = list.flatMap((c) => { const x = cost(c), y = worth(c); return x == null || y == null ? [] : [{ c, x, y, net: span === "deal" ? c.netOverDeal : c.netNow }]; });
  const maxX = Math.max(10, ...pts.map((p) => p.x)) * 1.04, maxY = Math.max(10, ...pts.map((p) => p.y)) * 1.06;
  const stepX = axisStep(maxX, 7), stepY = axisStep(maxY, 5);
  const x0 = 50, x1 = W - 20, y0 = H - 58, y1 = 14;
  // A value under zero sits just below the axis line.
  const px = (v: number) => x0 + ((x1 - x0) * v) / maxX, py = (v: number) => y0 - ((y0 - y1) * Math.max(-maxY * 0.04, v)) / maxY;
  const ticks = (step: number, max: number) => Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step);
  const even = Math.min(maxX, maxY);
  // Names go on the widest gaps and the best players, as many as fit.
  const wide = [...pts].sort((a, b) => Math.abs(b.net ?? 0) - Math.abs(a.net ?? 0)).slice(0, 9), top = [...pts].sort((a, b) => b.y - a.y).slice(0, 8);
  const named = new Set([...wide, ...top].map((p) => p.c.playerId));
  const dots: Dot[] = pts.map((p) => ({ id: p.c.playerId, x: px(p.x), y: py(p.y), name: p.c.name, named: named.has(p.c.playerId) }));
  const labels = dotLabels(dots, pick?.playerId ?? null, W, x0 - 10);
  const order = pts.map((p, i) => ({ ...p, d: dots[i] })).sort((a, b) => Number(a.c === pick) - Number(b.c === pick));
  const grid = "stroke-[#EEF1F4] dark:stroke-border", small = "fill-muted-foreground text-[12px]", strong = "fill-secondary text-[12px] font-bold dark:fill-foreground";
  const across = span === "deal" ? "Cost Over Deal" : `${page.season} Salary`, up = span === "deal" ? `${head} Over Deal` : `${head} ${page.season}`;
  return (
    <>
      {tools(<>
        {canNow && canDeal && <Segmented items={[{ key: "now", label: String(page.season) }, { key: "deal", label: "Whole Deal" }]} active={span} onChange={setSpan} label="Which seasons" />}
        <span className="ml-auto flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-foreground"><WorthKey /></span>
      </>)}
      <div className="px-5 py-3.5">
        <div ref={ref} className="relative h-[520px]">
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 tabular-nums" role="group" aria-label={`Every contract by ${across} and ${up}`}>
            {ticks(stepX, maxX).map((v) => <g key={`x${v}`}><line x1={px(v)} x2={px(v)} y1={y1} y2={y0} className={grid} /><text x={px(v)} y={H - 22} textAnchor="middle" className={small}>{f.usd(v)}</text></g>)}
            {ticks(stepY, maxY).map((v) => <g key={`y${v}`}><line x1={x0} x2={x1} y1={py(v)} y2={py(v)} className={grid} /><text x={x0 - 8} y={py(v) + 4} textAnchor="end" className={small}>{f.usd(v)}</text></g>)}
            <line x1={px(0)} y1={py(0)} x2={px(even)} y2={py(even)} className="stroke-[#8793A5]" strokeDasharray="5 4" />
            <text x={px(even) - 14} y={py(even) + 8} textAnchor="end" className={small}>Worth What He Costs</text>
            <text x={(x0 + x1) / 2} y={H - 3} textAnchor="middle" className={strong}>{across}</text>
            <text x={x0 + 6} y={y1 + 8} className={strong}>{up}</text>
            {order.map(({ c, x, y, net, d }) => {
              const on = c === pick, l = labels.get(c.playerId);
              const say = `${c.name}, ${c.teamName}: ${f.usd(x)} for ${f.fv(y)}`;
              return (
                <g key={c.playerId} role="button" tabIndex={0} aria-pressed={on} aria-label={say} onClick={() => onPick(c.playerId)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(c.playerId); } }} className={cn("cursor-pointer", FOCUS)} data-testid="fo-map-dot">
                  <title>{say}</title>
                  <circle cx={d.x} cy={d.y} r={on ? 9 : 6} fillOpacity={on ? 1 : 0.72} strokeWidth={on ? 2.5 : 1.5} className={cn((net ?? 0) >= 0 ? "fill-primary" : "fill-secondary dark:fill-[#7E97BF]", on ? "stroke-foreground" : "stroke-background")} />
                  {l && <text x={l.x} y={d.y + 4} textAnchor={l.anchor} strokeWidth={3} paintOrder="stroke" className={cn("stroke-background", on ? strong : "fill-foreground text-[12px]")}>{c.name}</text>}
                </g>
              );
            })}
          </svg>
        </div>
      </div>
      {pick && <DealStrip c={pick} page={page} f={f} values={values} />}
    </>
  );
}

/** Each team's cap as one bar, a block a contract, on one scale. */
function PayrollBlocks({ fo, list, pick, onPick, tools, whole }: PictureProps & { /** No filter is on, so a team's whole payroll shows, its dead and retained money with it. */ whole: boolean }) {
  const { page, f, values } = fo;
  const rows = [...page.teams].map((t) => ({ t, now: t.seasons[0], blocks: sortRows(list.filter((c) => c.franchiseId === t.franchiseId && (hitNow(c) ?? 0) > 0), hitNow, -1) }))
    .filter((r) => r.blocks.length > 0 || (whole && (r.now?.used ?? 0) > 0)).sort((a, b) => (b.now?.used ?? 0) - (a.now?.used ?? 0));
  const end = Math.max(page.cap, ...rows.map((r) => r.now?.used ?? 0));
  const other = (r: (typeof rows)[number]) => (whole && r.now ? deadAndRetained(r.now) : 0);
  // With no Frank figure on any deal there is no telling who is worth his cost: every block is a salary.
  const worth = values && anyOf(list, (c) => c.netOverDeal);
  const anyOther = rows.some((r) => other(r) > 0);
  return (
    <>
      {tools(<span className="ml-auto flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-foreground"><WorthKey worth={worth} room dead={anyOther ? "Dead and Retained" : null} /></span>)}
      {pick && <DealStrip c={pick} page={page} f={f} values={values} />}
      <div className="overflow-x-auto border-b border-border px-5 pb-2 pt-3" data-testid="fo-payroll-blocks">
        <div className="min-w-[760px]">
          {rows.map((r) => (
            <div key={r.t.franchiseId} className={cn("grid grid-cols-[190px_minmax(0,1fr)] items-center gap-3.5 py-[5px]", r.t.mine && "-mx-5 bg-primary/10 px-5")}>
              <TeamTag id={r.t.franchiseId} name={r.t.name} size={26} sub={`${f.usd(r.now?.used)} payroll`} />
              <span className="flex h-10 overflow-hidden rounded bg-background shadow-[inset_0_0_0_1px_#D5DBE5] dark:shadow-[inset_0_0_0_1px_hsl(var(--border))]">
                {r.blocks.map((c) => {
                  const w = pct(hitNow(c), end), on = c === pick;
                  return (
                    <button key={c.playerId} type="button" data-no-touch-target aria-pressed={on} aria-label={`${c.name}, ${f.usd(hitNow(c))}`} title={`${c.name}, ${f.usd(hitNow(c))}`} onClick={() => onPick(c.playerId)} style={{ width: `${w}%` }}
                      className={cn("h-full shrink-0 overflow-hidden border-r border-background text-center text-[11px] leading-[1.25] text-white", FOCUS, worth && c.netOverDeal != null && c.netOverDeal >= 0 ? "bg-primary" : NAVY_FILL, on && "shadow-[inset_0_0_0_3px_#fff,inset_0_0_0_5px_#1A2233]")}>
                      {w >= lastName(c.name).length * 0.62 + 0.7 && <span className="block whitespace-nowrap">{lastName(c.name)}</span>}
                      {w >= f.usd(hitNow(c)).length * 0.7 + 0.6 && <b className="whitespace-nowrap tabular-nums">{f.usd(hitNow(c))}</b>}
                    </button>
                  );
                })}
                {other(r) > 0 && <span title={`Dead and retained, ${f.usd(other(r))}`} className={cn("block h-full shrink-0", RED_FILL)} style={{ width: `${pct(other(r), end)}%` }} />}
              </span>
            </div>
          ))}
          <div className="grid grid-cols-[190px_minmax(0,1fr)] gap-3.5 py-[5px]"><span /><span className="relative block h-[18px]">{[0, 1, 2, 3, 4].map((i) => <em key={i} className={cn("absolute text-[12px] not-italic tabular-nums text-muted-foreground", i === 0 ? "" : i === 4 && end === page.cap ? "-translate-x-full" : "-translate-x-1/2")} style={{ left: `${pct((page.cap * i) / 4, end)}%` }}>{f.usd((page.cap * i) / 4)}</em>)}</span></div>
        </div>
      </div>
    </>
  );
}
