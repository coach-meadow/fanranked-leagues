/**
 * Every Player in the navy frame: today's table with every column, filter, sort and Rank By. Where
 * keeping is free the same players read three more ways behind the switch, the table first: last season's dollars against
 * next season's on one line, the seasons ahead as bars, and the hitters beside the pitchers.
 */
import { useState } from "react";
import { cn } from "@/lib/utils";
import { changeOf, over0, v0 } from "@shared/hosted/foKeeperCharts";
import type { KfoPlayer } from "@shared/hosted/foKeeperTypes";
import { isPitcherOnlyPos } from "@shared/hosted/rosterSlots";
import { plural } from "@shared/hosted/ordinal";
import { Segmented } from "../../../leagueFrame";
import { Sub, TeamName, TryButton, nextSort, seasonsWord, sortRows, type SortState } from "../../foParts";
import { V, share, toneCls } from "../../kdParts";
import { RankBy } from "../../RankBy";
import { FILTERS, everyPlayerCols, listOf, type Filter } from "../EveryPlayer";
import type { GCol } from "../kfoProps";
import { BG, DeskBar, DeskFoot, DeskGrid, KeptWord, Place, PlayerCell, type DeskProps } from "./deskParts";

type View = "table" | "change" | "window" | "sides";
type By = "next" | "total" | "earned";
/** A season's bar, each season lighter than the last. */
const FADE = ["", "opacity-85", "opacity-70", "opacity-60"];

export function EveryPlayerDesk({ fo }: { fo: DeskProps }) {
  const { page, f, rk } = fo;
  const { shape } = page;
  const teamOf = new Map(page.teams.map((t) => [t.franchiseId, t] as const));
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setView] = useState<View>("table");
  const [by, setBy] = useState<By>("next");
  const [all, setAll] = useState(false);
  const free = shape.cost === "none";
  const [sort, setSort] = useState<SortState<string>>({ key: free || !shape.values ? "v0" : "s0", dir: -1 });
  const rows = listOf(fo, filter);
  const mine = (p: KfoPlayer) => p.franchiseId === page.myFranchiseId;
  const base: GCol<KfoPlayer>[] = everyPlayerCols(fo).map((c): GCol<KfoPlayer> => ({
    ...c, sep: free ? false : c.sep,
    ...(c.k === "rk" ? { cell: (_p: KfoPlayer, i: number) => <Place n={i + 1} /> }
      : c.k === "name" ? { cell: (p: KfoPlayer) => <PlayerCell fo={fo} p={p} /> }
      : c.k === "c0" && shape.cost === "salary" ? { cell: (p: KfoPlayer) => <b className="font-semibold" title={p.raiseLine ?? undefined}>{p.seasons[0]?.out ? "Not Keepable" : p.seasons[0]?.label}</b> }
      : c.k === "c0" ? { cell: (p: KfoPlayer, i: number) => <span className="ml-auto block w-[112px] whitespace-normal">{c.cell(p, i)}</span> }
      : c.k === "team" ? { cell: (p: KfoPlayer) => <><TeamName mine={mine(p)}>{teamOf.get(p.franchiseId)?.name}</TeamName><Sub><KeptWord p={p} /></Sub></> } : {}),
  }));
  const pick = (...keys: string[]) => keys.flatMap((k) => base.find((c) => c.k === k) ?? []);
  const later = page.seasons.slice(1).map((_, k) => `v${k + 1}`);
  const top = Math.max(1, ...page.players.flatMap((p) => [over0(p.earned), ...p.seasons.map((s) => over0(s.value))]));
  const views = !free || !shape.values ? [] : [
    { key: "table" as const, label: "Table" }, ...(shape.earned ? [{ key: "change" as const, label: "Earned to Projected" }] : []),
    { key: "window" as const, label: "Window Bars" }, { key: "sides" as const, label: "Hitters and Pitchers" },
  ];
  const at = (n: number) => `${share(n, top)}%`;
  const line: GCol<KfoPlayer> = {
    k: "line", label: `${page.baseSeason} to ${page.season}`, w: "", l: true,
    cell: (p) => {
      const a = p.earned == null ? null : over0(p.earned), b = over0(v0(p)), c = changeOf(p);
      return (
        <span className="relative mx-2 block h-5 min-w-[180px] border-l border-border" title={`${a == null ? "Nothing earned" : f.fv(p.earned)} in ${page.baseSeason}, ${f.fv(v0(p))} in ${page.season}`}>
          {a != null && <i aria-hidden className={cn("absolute top-2 h-1 rounded", (c ?? 0) < 0 ? "bg-[#E5A9A4] dark:bg-[#8A4A45]" : "bg-[#A5D08C] dark:bg-[#4F7A3A]")} style={{ left: at(Math.min(a, b)), width: `${share(Math.abs(b - a), top)}%` }} />}
          {a != null && <i aria-hidden className="absolute top-1 -ml-1.5 h-3 w-3 rounded-full border-2 border-[#8793A5] bg-background" style={{ left: at(a) }} />}
          <i aria-hidden className={cn("absolute top-1 -ml-1.5 h-3 w-3 rounded-full", mine(p) ? BG.green : "bg-secondary dark:bg-[#8FA3C4]")} style={{ left: at(b) }} />
        </span>
      );
    },
  };
  const change: GCol<KfoPlayer> = { k: "chg", label: "Change", w: "", sv: changeOf, cell: (p) => <span className={toneCls(changeOf(p))}>{changeOf(p) == null ? "-" : f.sur(changeOf(p))}</span> };
  const bars: GCol<KfoPlayer> = {
    k: "bars", label: `${page.seasons[0]} to ${page.seasons[page.seasons.length - 1]}`, w: "", l: true,
    cell: (p) => (
      <span className="flex h-11 min-w-[300px] items-end gap-1 text-[11px] tabular-nums">
        {p.seasons.map((s, k) => <span key={s.season} className="flex flex-1 flex-col items-center"><span>{f.fv(s.value)}</span><i aria-hidden className={cn("block w-full rounded-t-[2px]", mine(p) ? BG.green : "bg-secondary dark:bg-[#8FA3C4]", FADE[Math.min(k, FADE.length - 1)])} style={{ height: `${Math.max(1, (over0(s.value) / top) * 28)}px` }} /></span>)}
      </span>
    ),
  };
  const cols = view === "change" ? [...pick("rk", "name", "team", "rank", "earned"), line, ...pick("v0"), change, ...pick(...later, "tot")]
    : view === "window" ? [...pick("rk", "name", "team", "earned"), bars, ...pick("v0", "tot", "rank")] : base;
  const BY: { key: By; label: string }[] = [{ key: "next", label: String(page.season) }, { key: "total", label: seasonsWord(page.seasons.length) }, ...(shape.earned ? [{ key: "earned" as const, label: `${page.baseSeason} Earned` }] : [])];
  const val = (p: KfoPlayer) => (by === "next" ? v0(p) : by === "total" ? p.total : p.earned);
  const side = (label: string, list: KfoPlayer[], limit: number) => (
    <div className="min-w-0 flex-1 [&+&]:border-l [&+&]:border-border">
      <div className="flex items-center justify-between border-b border-border px-5 py-2.5"><h4 className="m-0 font-display text-[19px] font-normal leading-none text-secondary dark:text-foreground">{label}</h4><span className="text-[12px] text-muted-foreground">{plural(list.length, "player")}</span></div>
      <DeskGrid rows={sortRows(list, val, -1)} rowKey={(p) => `${p.franchiseId}:${p.playerId}`} limit={all ? undefined : limit} mine={mine}
        cols={[...pick("rk", "name", "team", "rank"), { k: "val", label: BY.find((x) => x.key === by)!.label, w: "", cell: (p) => <V b>{f.fv(val(p))}</V> }]} />
    </div>
  );
  const limit = view === "sides" ? 20 : 25;
  const hitters = rows.filter((p) => !isPitcherOnlyPos(p.positions)), pitchers = rows.filter((p) => isPitcherOnlyPos(p.positions));
  const more = view === "sides" ? Math.max(hitters.length, pitchers.length) > limit : rows.length > limit;
  return (
    <div data-testid="fo-players">
      <DeskBar>
        <Segmented items={FILTERS.filter((x) => x.key !== "mine" || page.myFranchiseId != null)} active={filter} onChange={setFilter} label="Which players" />
        <span className="text-[13px] text-muted-foreground">{plural(rows.length, "player")}</span>
        <RankBy metrics={page.metrics} rk={rk} />
        {views.length > 0 && <span className="ml-auto"><Segmented items={views} active={view} onChange={(v: View) => setView(v)} /></span>}
      </DeskBar>
      {view === "sides" ? (<>
        <DeskBar><span className="text-[12px] text-muted-foreground">Value</span><Segmented items={BY} active={by} onChange={(v: By) => setBy(v)} label="Value" /></DeskBar>
        <div className="flex">{side("Hitters", hitters, limit)}{side("Pitchers", pitchers, limit)}</div>
      </>) : <DeskGrid cols={cols} rows={rows} rowKey={(p) => `${p.franchiseId}:${p.playerId}`} sort={sort} onSort={(k) => setSort(nextSort(sort, k))} limit={all ? undefined : limit} mine={mine} tight={!free || view === "change"} loose={["c0"]} grow={view === "change" ? "line" : view === "window" ? "bars" : undefined} />}
      {more && <DeskFoot><TryButton onClick={() => setAll(!all)} data-testid="fo-players-all">{all ? `Show the top ${limit}` : `Show all ${rows.length}`}</TryButton></DeskFoot>}
    </div>
  );
}
