/**
 * Draft Pool in the navy frame. The Pool Curve: everyone thrown back as bars in the order the draft
 * should take them, so the drops show, and the round pressed is listed under it. Beside it on the Open Sheet, what each
 * team keeps against what it throws back; an auction keeps its Who Can Bid table there, and a league whose keepers cost a
 * pick its early picks. Without Frank's dollars there is nothing to draw to scale, so the players are a plain list.
 */
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import type { KfoPlayer, KfoPoolTeam } from "@shared/hosted/foKeeperTypes";
import { plural } from "@shared/hosted/ordinal";
import { KeyMark, LeagueFrameProvider } from "../../../leagueFrame";
import { Card, CardHead } from "../../../DesktopShell";
import { FOCUS } from "../../../AppShell";
import { Sub, TeamName, TryButton, nextSort, type SortState } from "../../foParts";
import { V, share } from "../../kdParts";
import { poolOf, teamCols } from "../DraftPool";
import type { GCol } from "../kfoProps";
import { over0, v0 } from "@shared/hosted/foKeeperCharts";
import { roundTicks } from "../../plotLabels";
import { poolGroups } from "./deskModel";
import { BG, DeskBar, DeskFoot, DeskGrid, INK, Place, PlayerCell, ownerOf, type DeskProps } from "./deskParts";
import { useBoxWidth } from "../../useBoxWidth";
import type { FrontCard } from "./KeeperDesk";

const H = 256, PAD = { l: 48, r: 20, t: 14, b: 28 };
const NO_SORT: SortState<string> = { key: "", dir: -1 };

function Curve({ fo, back, at, pick }: { fo: DeskProps; back: KfoPlayer[]; at: string; pick: (key: string) => void }) {
  const { page, f } = fo;
  const [ref, w] = useBoxWidth(908);
  const groups = poolGroups(back, page.teams.length);
  const my = page.teams.find((t) => t.franchiseId === page.myFranchiseId) ?? null;
  const picks = back.some((p) => p.pick);
  const isMine = (p: KfoPlayer) => !!my && (picks ? p.pickTeam === my.abbr : p.franchiseId === my.franchiseId);
  const top = Math.max(1, ...back.map((p) => over0(v0(p))));
  const step = (w - PAD.l - PAD.r) / Math.max(1, back.length);
  const base = H - PAD.b, y = (n: number) => base - (n / top) * (base - PAD.t);
  // Where each round starts, and whether it has room for its name.
  const every = Math.max(1, Math.ceil(26 / Math.max(1, step * (groups[0]?.players.length ?? 1))));
  const starts = groups.map((_, g) => groups.slice(0, g).reduce((n, x) => n + x.players.length, 0));
  return (
    <div ref={ref} className="pt-2" data-testid="fo-pool-curve">
      <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} className="block text-[12px] tabular-nums" role="group" aria-label="Players thrown back in draft order">
        {roundTicks(top, 4).map((n) => <g key={n}><line x1={PAD.l} x2={w - PAD.r} y1={y(n)} y2={y(n)} className={INK.grid} /><text x={PAD.l - 8} y={y(n) + 4} textAnchor="end" className={INK.mute}>{f.usd0(n)}</text></g>)}
        {groups.map((g, gi) => {
          const from = starts[gi], on = g.key === at, x0 = PAD.l + from * step, wide = g.players.length * step, mid = x0 + wide / 2;
          const tick = on || gi % every === 0;
          return (
            <g key={g.key} role="button" tabIndex={0} aria-pressed={on} aria-label={`Show ${g.label}`} className={`group cursor-pointer outline-none ${FOCUS}`} onClick={() => pick(g.key)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(g.key); } }} data-testid={`fo-pool-round-${g.key}`}>
              <rect x={x0} y={PAD.t - 8} width={wide} height={H - PAD.t + 4} className={on ? "fill-primary/10" : "fill-transparent group-hover:fill-muted/70 group-focus-visible:fill-primary/10"} />
              {g.players.map((p, k) => {
                const v = over0(v0(p)), top0 = Math.min(y(v), base - 1);
                return <rect key={p.playerId} x={x0 + k * step + step * 0.12} y={top0} width={step * 0.76} height={base - top0} className={isMine(p) ? INK.green : on ? INK.slate : INK.grey}><title>{[p.pick, p.name, f.fv(v0(p))].filter(Boolean).join(", ")}</title></rect>;
              })}
              {tick && <text x={mid} y={H - 9} textAnchor="middle" className={on ? "fill-foreground font-bold" : INK.mute}>{g.tick}</text>}
            </g>
          );
        })}
      </svg>
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-b border-border px-5 pb-3 pt-1 text-[12px] text-muted-foreground">
        {my && <KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${BG.green}`}>{picks ? `${ownerOf(my.name)} Picks` : `Thrown Back by ${my.name}`}</KeyMark>}
        <KeyMark className="h-[11px] w-[11px] rounded-[2px] bg-[#4B6187] dark:bg-[#8FA3C4]">{groups.find((g) => g.key === at)?.label}</KeyMark>
      </div>
    </div>
  );
}

function PoolList({ fo, rows, head, from }: { fo: DeskProps; rows: KfoPlayer[]; head: string; /** His place in the pool, where no pick is projected. */ from: number }) {
  const { page, f } = fo;
  const { shape } = page;
  const [sort, setSort] = useState<SortState<string>>(NO_SORT);
  const { teamOf } = useMemo(() => poolOf(fo), [fo]);
  const byAbbr = useMemo(() => new Map(page.teams.map((t) => [t.abbr, t] as const)), [page.teams]);
  const place = useMemo(() => new Map(rows.map((p, i) => [p.playerId, from + i + 1] as const)), [rows, from]);
  const auction = shape.draft === "auction", picks = !auction && shape.values;
  const cols: GCol<KfoPlayer>[] = [
    { k: "at", label: head, w: "", l: true, cell: (p) => <Place n={p.pick ?? place.get(p.playerId)} /> },
    ...(picks ? [{ k: "clock", label: "Team on the Clock", w: "", l: true, sv: (p: KfoPlayer) => p.pickTeam, cell: (p: KfoPlayer) => (p.pickTeam ? byAbbr.get(p.pickTeam)?.name ?? p.pickTeam : "-") }] : []),
    { k: "name", label: "Player", w: "", l: true, sv: (p) => p.name, cell: (p) => <PlayerCell fo={fo} p={p} /> },
    { k: "by", label: "Thrown Back By", w: "", l: true, sv: (p) => teamOf.get(p.franchiseId)?.name, cell: (p) => <><TeamName mine={p.franchiseId === page.myFranchiseId}>{teamOf.get(p.franchiseId)?.name}</TeamName>{shape.cost !== "none" && p.backLine && <Sub>{p.backLine}</Sub>}</> },
    ...(shape.earned ? [{ k: "earned", label: `${page.baseSeason} Earned`, w: "", sv: (p: KfoPlayer) => p.earned, cell: (p: KfoPlayer) => f.fv(p.earned) }] : []),
    ...(shape.values ? [{ k: "v0", label: `Proj $ ${page.seasons[0]}`, w: "", sv: v0, cell: (p: KfoPlayer) => <V b={!auction}>{f.fv(v0(p))}</V> }] : []),
    ...(shape.values && auction ? [{ k: "price", label: "Projected Price", w: "", sv: (p: KfoPlayer) => p.price, cell: (p: KfoPlayer) => <V b>{f.usd(p.price)}</V> }] : []),
    ...(shape.values && page.seasons[1] != null ? [{ k: "v1", label: `Proj $ ${page.seasons[1]}`, w: "", sv: (p: KfoPlayer) => p.seasons[1]?.value, cell: (p: KfoPlayer) => f.fv(p.seasons[1]?.value) }] : []),
  ];
  const my = page.teams.find((t) => t.franchiseId === page.myFranchiseId);
  return <DeskGrid cols={cols} rows={rows} rowKey={(p) => `${p.franchiseId}:${p.playerId}`} sort={sort} onSort={(k) => setSort(nextSort(sort, k))} tight mine={(p) => (picks ? !!my && p.pickTeam === my.abbr : p.franchiseId === page.myFranchiseId)} />;
}

/** What each team keeps on the left of the line, what it throws back on the right, one scale for both. */
function Wings({ fo }: { fo: DeskProps }) {
  const { page, f } = fo;
  const teamOf = new Map(page.teams.map((t) => [t.franchiseId, t] as const));
  const rows = page.pool.teams.flatMap((r) => { const t = teamOf.get(r.franchiseId); return t ? [t] : []; });
  const max = Math.max(1, ...rows.flatMap((t) => [over0(t.books[0].value), over0(t.books[0].thrownBack)]));
  return (<>
    <div className="flex justify-between py-2 text-[12px] font-semibold"><span className="text-[color:var(--brand-ink)] dark:text-primary">Kept</span><span className="text-muted-foreground">Thrown Back</span></div>
    {rows.map((t) => {
      const b = t.books[0];
      return (
        <div key={t.franchiseId} className={cn("px-2 py-[7px] tabular-nums", t.mine && "bg-primary/10")} data-testid={`fo-wing-${t.franchiseId}`}>
          <div className="text-center text-[12px]"><TeamName mine={t.mine}>{t.name}</TeamName> <span className="text-muted-foreground">{plural(b.spots, "pick")}</span></div>
          <div className="mt-1 grid grid-cols-[52px_minmax(0,1fr)_minmax(0,1fr)_52px] items-center gap-x-1 text-[13px] font-semibold">
            <span className={t.unsaved ? "text-muted-foreground" : undefined}>{f.usd0(b.value)}</span>
            <span className="flex justify-end"><i aria-hidden className={cn("block h-3.5 rounded-l-[3px]", BG.green)} style={{ width: `${share(over0(b.value), max)}%` }} /></span>
            <span><i aria-hidden className={cn("block h-3.5 rounded-r-[3px]", BG.greyDeep)} style={{ width: `${share(over0(b.thrownBack), max)}%` }} /></span>
            <span className="text-right">{f.usd0(b.thrownBack)}</span>
          </div>
        </div>
      );
    })}
  </>);
}

/** Who can bid (or the early picks held): today's columns, with the bar to scale under the team's name so they fit the rail. */
function BidTable({ fo }: { fo: DeskProps }) {
  const { pool } = fo.page;
  const { teamOf } = poolOf(fo);
  const cols = teamCols(fo, teamOf, false).filter((c) => c.k !== "bar").map((c): GCol<KfoPoolTeam> => (c.k !== "name" ? c : {
    ...c, cell: (r) => <><TeamName mine={r.mine}>{r.name}</TeamName><span className="mt-1 block h-2 w-[130px] rounded-[2px] bg-border/60" title={pool.barHead}><i aria-hidden className={cn("block h-2 rounded-[2px]", BG.green)} style={{ width: `${share(r.bar, pool.barMax)}%` }} /></span></>,
  }));
  return <DeskGrid cols={cols} rows={pool.teams} rowKey={(r) => r.franchiseId} mine={(r) => r.mine} tight />;
}

export function DraftPoolDesk({ fo, card }: { fo: DeskProps; card: FrontCard }) {
  const { page } = fo;
  const { pool, shape } = page;
  const { back } = useMemo(() => poolOf(fo), [fo]);
  const groups = useMemo(() => poolGroups(back, page.teams.length), [back, page.teams.length]);
  const [pick, setPick] = useState<string>("");
  const [all, setAll] = useState(false);
  const at = groups.find((g) => g.key === pick) ?? groups[0];
  const from = at ? back.indexOf(at.players[0]) : 0;
  const wings = pool.kind === "back" && shape.values;
  const LIST = 22;
  // What the draft is and how many go into it show; how a pick or a price is projected waits behind the "i".
  const cut = pool.line.search(/ Projected (Pick|Price) /), facts = cut < 0 ? pool.line : pool.line.slice(0, cut), how = cut < 0 ? null : pool.line.slice(cut + 1);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_370px] items-start gap-4" data-testid="fo-pool">
      {card({
        info: <><span>{shape.values ? "Every bar is a player thrown back, in the order the draft should take them. Press a round to list its players." : "Every player thrown back."}</span>{how && <span>{how}</span>}<span>{pool.foot}</span>{shape.values && <span>{page.copy.values}</span>}</>,
        children: (<>
          <DeskBar><span className="text-[13px] text-muted-foreground">{facts}</span></DeskBar>
          {back.length === 0 ? <div className="px-5 py-4 text-muted-foreground">Nobody is thrown back.</div>
            : shape.values && at ? <><Curve fo={fo} back={back} at={at.key} pick={setPick} /><PoolList key={at.key} fo={fo} rows={at.players} head={at.label} from={from} /></>
            : <><PoolList fo={fo} rows={all ? back : back.slice(0, LIST)} head="#" from={0} />{back.length > LIST && <DeskFoot><TryButton onClick={() => setAll(!all)}>{all ? `Show the top ${LIST}` : `Show all ${back.length}`}</TryButton></DeskFoot>}</>}
        </>),
      })}
      <LeagueFrameProvider value="open">
        <Card className="text-[13px]">
          <CardHead title={wings ? "Kept and Thrown Back" : pool.titleB} info={wings ? <span>Proj $ on each team's keepers against Proj $ on the players it throws back, on one scale. A grey figure is a team that has not saved its keepers.</span> : <span>{pool.foot}</span>} />
          {wings ? <Wings fo={fo} /> : <BidTable fo={fo} />}
        </Card>
      </LeagueFrameProvider>
    </div>
  );
}
