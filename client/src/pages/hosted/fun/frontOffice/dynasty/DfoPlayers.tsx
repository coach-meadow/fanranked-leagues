/**
 * Dynasty Front Office, Every Player: every player on a roster as an asset. Frank's dollars season
 * by season, the seven-year total and the later seasons, where the dynasty boards rank him, and the manager's own Rank
 * By column (it moved here from the Dynasty Management tab). A salary league adds his next salary and the surplus at
 * it. The filters and the sort read fields the server sent.
 */
import { useState } from "react";
import { PanelFoot, PanelNote, Seg } from "@/components/leagues/look/kit";
import type { DfoPlayer } from "@shared/hosted/foDynastyTypes";
import { GridButton, PhoneHead, Scroll, Sub, TeamName, teamColWidth, Tools, TryButton, nextSort, rowTone, type SortState } from "../foParts";
import { GridTable, KPn, PhoneButtons, PhoneNote, V, toneCls, yy, type Col } from "../kdParts";
import { RankBy } from "../RankBy";
import { LOOK_TABLE_MAX, RankTag, playerLine, type DfoProps } from "./dfoParts";
import { plural } from "@shared/hosted/ordinal";

export type Filter = "all" | "hit" | "pit" | "u25" | "minors" | "mine";
export const FILTER_LABEL: Record<Filter, string> = { all: "All Players", hit: "Hitters", pit: "Pitchers", u25: "25 and Under", minors: "In the Minors", mine: "My Team" };

export function usePlayers(fo: DfoProps, top: number, /** The table has Rank By's column, so a pick orders it. */ follow: boolean) {
  const { page } = fo;
  const [pick, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<SortState<string>>({ key: page.shape.values ? "tot" : "name", dir: -1 });
  const [all, setAll] = useState(false);
  const filters: Filter[] = ["all", "hit", "pit", "u25", ...(page.shape.minors ? (["minors"] as const) : []), ...(page.myFranchiseId ? (["mine"] as const) : [])];
  const filter = filters.includes(pick) ? pick : "all";
  const rows = page.players.filter((p) => (filter === "hit" ? p.side === "H" : filter === "pit" ? p.side === "P" : filter === "u25" ? p.group === "u25" : filter === "minors" ? p.minors : filter === "mine" ? p.franchiseId === page.myFranchiseId : true));
  const teamOf = new Map(page.teams.map((t) => [t.franchiseId, t] as const));
  // Picking a Rank By choice orders the list by it, as the old tab did; the first draw keeps the page's own order.
  const rankKey = fo.rk.opt ? (fo.rk.opt.key === "consensus" || fo.rk.opt.key === "staff" ? fo.rk.opt.key : "rankBy") : null;
  const [seenRank, setSeenRank] = useState(fo.rk.opt?.key ?? null);
  if ((fo.rk.opt?.key ?? null) !== seenRank) {
    setSeenRank(fo.rk.opt?.key ?? null);
    if (follow && rankKey) setSort({ key: rankKey, dir: -1 });
  }
  return { filters, filter, setFilter, sort, setSort, onSort: (k: string) => setSort(nextSort(sort, k)), all, limit: all ? undefined : top, toggleAll: () => setAll(!all), allLabel: all ? `Show the top ${top}` : `Show all ${rows.length}`, more: rows.length > top, rows, teamOf };
}

export function DfoPlayers({ fo }: { fo: DfoProps }) {
  const { page, f, rk } = fo;
  const { shape } = page;
  const v = usePlayers(fo, 25, true);
  const rank = (key: string) => (p: DfoPlayer) => page.metrics?.byPlayer[p.playerId]?.[key];
  const has = (key: string) => !!page.metrics?.options.some((o) => o.key === key);
  // Rank By adds its column unless it names one the table already has.
  const extra = rk.opt && rk.opt.key !== "consensus" && rk.opt.key !== "staff";
  const lateFrom = page.seasons[3], lateTo = page.seasons[page.seasons.length - 1];
  const cols: Col<DfoPlayer>[] = [
    { k: "rk", label: "#", w: "30px", l: true, cell: (_p, i) => <span className="text-muted-foreground">{i + 1}</span> },
    { k: "name", label: "Player", w: "minmax(180px,1.6fr)", l: true, sv: (p) => p.name, cell: (p) => <><KPn id={p.playerId} name={p.name} /><Sub team={p.mlbTeam}>{playerLine(p, p.minors && "In the Minors")}</Sub></> },
    { k: "team", label: "Team", w: teamColWidth(page.teams.map((t) => t.name), 130, "1.1fr"), l: true, sv: (p) => v.teamOf.get(p.franchiseId)?.name, cell: (p) => <TeamName mine={v.teamOf.get(p.franchiseId)?.mine} id={p.franchiseId} oneLine>{v.teamOf.get(p.franchiseId)?.name}</TeamName> },
    ...(shape.earned ? [{ k: "earned", label: `${page.baseSeason} Earned`, w: "minmax(74px,.8fr)", sep: true, sv: (p: DfoPlayer) => p.earned, cell: (p: DfoPlayer) => f.fv(p.earned) }] : []),
    ...(shape.cost === "salary" ? [
      { k: "sal", label: `${page.seasons[0]} Salary`, w: "minmax(120px,1fr)", sep: true, sv: (p: DfoPlayer) => p.salary?.seasons[0], cell: (p: DfoPlayer) => <V b sub={p.salary?.raiseLine ?? undefined}>{p.salary?.seasons[0] != null ? f.usd(p.salary.seasons[0]) : "-"}</V> },
      ...(shape.values ? [{ k: "sur", label: "Surplus", w: "minmax(66px,.7fr)", sv: (p: DfoPlayer) => p.salary?.surplus, cell: (p: DfoPlayer) => <span className={toneCls(p.salary?.surplus)}>{f.sur(p.salary?.surplus)}</span> }] : []),
    ] : []),
    ...(shape.values ? [
      ...page.seasons.map((s, k): Col<DfoPlayer> => ({ k: `v${k}`, label: String(s), w: "minmax(60px,.7fr)", sep: k === 0, sv: (p) => p.values[k], cell: (p) => f.fv(p.values[k]) })),
      { k: "tot", label: "Seven-Year Total", w: "minmax(128px,1fr)", sep: true, sv: (p: DfoPlayer) => p.total, cell: (p: DfoPlayer) => (p.total == null ? <span className="text-muted-foreground">Not Projected Yet</span> : <b className="font-semibold">{f.fv(p.total)}</b>) },
      { k: "late", label: `${lateFrom} to ${lateTo}`, w: "minmax(86px,.8fr)", sv: (p: DfoPlayer) => p.late, cell: (p: DfoPlayer) => f.fv(p.late) },
    ] : []),
    ...(has("consensus") ? [{ k: "consensus", label: "Consensus", w: "minmax(72px,.7fr)", sep: true, sv: (p: DfoPlayer) => { const n = rank("consensus")(p); return n == null ? null : -n; }, cell: (p: DfoPlayer) => { const n = rank("consensus")(p); return n == null ? "-" : `#${n}`; } }] : []),
    ...(has("staff") ? [{ k: "staff", label: "Staff Rank", w: "minmax(72px,.7fr)", sep: !has("consensus"), sv: (p: DfoPlayer) => { const n = rank("staff")(p); return n == null ? null : -n; }, cell: (p: DfoPlayer) => { const n = rank("staff")(p); return n == null ? "-" : `#${n}`; } }] : []),
    ...(extra ? [{ k: "rankBy", label: rk.head, w: "minmax(84px,.8fr)", sv: (p: DfoPlayer) => rk.sv(p.playerId), cell: (p: DfoPlayer) => rk.show(p.playerId) }] : []),
  ];
  return (
    <div data-testid="fo-players">
      {!fo.bare && <PanelNote>{page.copy.playersNote}</PanelNote>}
      <Tools>
        <Seg items={v.filters.map((key) => ({ key, label: FILTER_LABEL[key], testId: `fo-filter-${key}` }))} active={v.filter} onChange={v.setFilter} itemClassName="min-h-[28px]" label="Which players" />
        <span className="text-[12px] text-muted-foreground">{plural(v.rows.length, "player")}</span>
        <RankBy metrics={page.metrics} rk={rk} />
      </Tools>
      {/* The synced look's card is 1174px inside: the table holds to it, and scrolls inside the card only where its columns' least widths pass it (a salary league), never the page. */}
      <Scroll minWidth={cols.length > 10 ? (fo.bare ? LOOK_TABLE_MAX : 1240) : 820}>
        <GridTable cols={cols} rows={v.rows} rowKey={(p) => p.key} sort={v.sort} onSort={v.onSort} limit={v.limit} tone={(p, i) => rowTone(i, p.franchiseId === page.myFranchiseId)} />
      </Scroll>
      {v.more && <Tools><TryButton onClick={v.toggleAll} data-testid="fo-players-all">{v.allLabel}</TryButton></Tools>}
      {page.copy.playersFoot && !fo.bare && <PanelFoot className="border-t border-border/70">{page.copy.playersFoot}</PanelFoot>}
    </div>
  );
}

// ── Phone ────────────────────────────────────────────────────────────────────

export function DfoPlayersPhone({ fo }: { fo: DfoProps }) {
  const { page, f, rk } = fo;
  const { shape } = page;
  const v = usePlayers(fo, 15, false);
  const cols: Col<DfoPlayer>[] = [
    {
      k: "name", label: "Player", w: "minmax(0,1fr)", l: true, sv: (p) => p.name,
      cell: (p) => <><KPn id={p.playerId} name={p.name} phone /><RankTag rk={rk} playerId={p.playerId} /><Sub team={p.mlbTeam}>{playerLine(p, v.teamOf.get(p.franchiseId)?.abbr)}</Sub></>,
    },
    ...(shape.values ? [
      ...[0, 1].map((k): Col<DfoPlayer> => ({ k: `v${k}`, label: yy(page.seasons[k]), w: "52px", sv: (p) => p.values[k], cell: (p) => f.fv(p.values[k]) })),
      { k: "tot", label: "7-Yr", w: "60px", sv: (p: DfoPlayer) => p.total, cell: (p: DfoPlayer) => <b className="font-semibold">{f.fv(p.total)}</b> },
    ] : shape.cost === "salary" ? [{ k: "sal", label: `${yy(page.seasons[0])} Salary`, w: "76px", sv: (p: DfoPlayer) => p.salary?.seasons[0], cell: (p: DfoPlayer) => (p.salary?.seasons[0] != null ? f.usd(p.salary.seasons[0]) : "-") }] : []),
  ];
  return (
    <div data-testid="fo-players">
      <PhoneHead>Every Player</PhoneHead>
      <div className="grid grid-cols-3 gap-1.5 px-3 py-2.5">
        {v.filters.map((key) => <GridButton key={key} on={key === v.filter} onClick={() => v.setFilter(key)} data-testid={`fo-filter-${key}`}>{FILTER_LABEL[key]}</GridButton>)}
      </div>
      {rk.opt && <div className="px-3 pb-2"><RankBy metrics={page.metrics} rk={rk} phone /></div>}
      <GridTable cols={cols} rows={v.rows} rowKey={(p) => p.key} sort={v.sort} onSort={v.onSort} limit={v.limit} tone={(p, i) => rowTone(i, p.franchiseId === page.myFranchiseId)} phone />
      {v.more && <PhoneButtons><TryButton phone onClick={v.toggleAll} data-testid="fo-players-all">{v.allLabel}</TryButton></PhoneButtons>}
      {!fo.bare && <PhoneNote>{shape.values ? `The projected dollars for ${page.seasons[0]} and ${page.seasons[1]} and the seven-year total. A dash is a prospect with no projection yet.` : page.copy.playersNote}</PhoneNote>}
    </div>
  );
}
