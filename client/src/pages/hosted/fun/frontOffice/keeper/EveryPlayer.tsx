/**
 * Keeper Front Office, Every Player: every player on a roster, priced for each season he could be
 * kept. Where keeping costs something: what he cost last season, what he earned, next season's keeper cost with how it
 * is reached, Frank's dollars, the surplus, the two seasons after, and the last season he is worth his cost. Where
 * keeping is free: Frank's dollars season by season and their total. Rank By adds the manager's own column (the
 * consensus, the staff board, his boards). Every figure is a field of the page the server sent.
 */
import { useState } from "react";
import { cn } from "@/lib/utils";
import { PanelNote, Seg } from "@/components/leagues/look/kit";
import type { KfoPlayer } from "@shared/hosted/foKeeperTypes";
import { GridButton, HeadNote, PhoneHead, Scroll, Sub, TeamName, teamColWidth, Tools, TryButton, nextSort, rowTone, seasonsWord, type SortState } from "../foParts";
import { GridTable, KPn, PhoneButtons, PhoneNote, V, toneCls, type Col } from "../kdParts";
import { useFoEndpoints } from "../foEndpoints";
import { RankBy } from "../RankBy";
import { kfoMarks, playerLineFor, type KfoProps } from "./kfoProps";
import { plural } from "@shared/hosted/ordinal";

export type Filter = "all" | "kept" | "back" | "mine";
export const FILTERS: { key: Filter; label: string }[] = [{ key: "all", label: "All Players" }, { key: "kept", label: "Kept" }, { key: "back", label: "Thrown Back" }, { key: "mine", label: "My Team" }];

export function listOf(fo: KfoProps, filter: Filter): KfoPlayer[] {
  const my = fo.page.myFranchiseId;
  return fo.page.players.filter((p) => (filter === "kept" ? p.kept : filter === "back" ? !p.kept : filter === "mine" ? p.franchiseId === my : true));
}

/** The desktop table's columns, whichever frame draws them. */
export function everyPlayerCols(fo: KfoProps): Col<KfoPlayer>[] {
  const { page, f, rk } = fo;
  const { shape, copy } = page;
  const teamOf = new Map(page.teams.map((t) => [t.franchiseId, t] as const));
  const b = page.baseSeason;
  const S = page.seasons;
  const short = shape.cost === "salary" ? "Salary" : "Round";
  const cols: Col<KfoPlayer>[] = [
    { k: "rk", label: "#", w: "30px", l: true, cell: (_p, i) => <span className="text-muted-foreground">{i + 1}</span> },
    { k: "name", label: "Player", w: "minmax(180px,1.6fr)", l: true, sv: (p) => p.name, cell: (p) => <><KPn id={p.playerId} name={p.name} marks={kfoMarks(p)} /><Sub team={p.mlbTeam}>{playerLineFor(fo, p)}</Sub></> },
    { k: "team", label: "Team", w: teamColWidth(page.teams.map((t) => t.name), 150, "1.2fr"), l: true, sv: (p) => teamOf.get(p.franchiseId)?.name, cell: (p) => <><TeamName mine={teamOf.get(p.franchiseId)?.mine} id={p.franchiseId} oneLine>{teamOf.get(p.franchiseId)?.name}</TeamName><Sub>{p.status}</Sub></> },
    ...(rk.opt ? [{ k: "rank", label: rk.head, w: "minmax(72px,.7fr)", sv: (p: KfoPlayer) => rk.sv(p.playerId), cell: (p: KfoPlayer) => rk.show(p.playerId) }] : []),
  ];
  const earned: Col<KfoPlayer> = { k: "earned", label: `${b} Earned`, w: "minmax(74px,.8fr)", sv: (p) => p.earned, cell: (p) => <V sub={p.finishRank != null ? `#${p.finishRank}` : undefined}>{f.fv(p.earned)}</V> };
  if (shape.cost === "none") {
    if (shape.earned) cols.push({ ...earned, sep: true });
    if (shape.values) {
      S.forEach((season, k) => cols.push({ k: `v${k}`, label: `Proj $ ${season}`, w: "minmax(84px,.8fr)", sep: k === 0, sv: (p) => p.seasons[k]?.value, cell: (p) => <V b={k === 0}>{f.fv(p.seasons[k]?.value)}</V> }));
      cols.push({ k: "tot", label: `${seasonsWord(S.length)} Total`, w: "minmax(110px,1fr)", sep: true, sv: (p) => p.total, cell: (p) => <V b>{f.fv(p.total)}</V> });
    }
  } else {
    cols.push(shape.cost === "salary"
      ? { k: "sal", label: `${shape.locked ? page.season : b} Salary`, w: "minmax(74px,.8fr)", sep: true, sv: (p) => p.nowAmount, cell: (p) => f.usd(p.nowAmount) }
      : { k: "sal", label: "Drafted", w: "minmax(74px,.8fr)", sep: true, cell: (p) => p.now ?? "-" });
    if (shape.earned) cols.push(earned);
    cols.push({
      k: "c0", label: `${S[0]} ${copy.costHead}`, w: shape.cost === "salary" ? "minmax(170px,1.5fr)" : "minmax(120px,1fr)", sep: true, sv: (p) => p.seasons[0]?.cost,
      cell: (p) => <V b sub={shape.cost === "salary" ? p.raiseLine ?? undefined : p.moved ?? (p.seasons[0]?.roundValue ? `Round Value ${p.seasons[0].roundValue}` : undefined)}>{p.seasons[0]?.out ? "Not Keepable" : p.seasons[0]?.label}</V>,
    });
    if (shape.values) {
      cols.push({ k: "v0", label: `Proj $ ${S[0]}`, w: "minmax(80px,.8fr)", sv: (p) => p.seasons[0]?.value, cell: (p) => f.fv(p.seasons[0]?.value) });
      cols.push({ k: "s0", label: "Surplus", w: "minmax(66px,.7fr)", sv: (p) => p.seasons[0]?.surplus, cell: (p) => <span className={cn("font-semibold", toneCls(p.seasons[0]?.surplus))}>{f.sur(p.seasons[0]?.surplus)}</span> });
    }
    [1, 2].filter((k) => S[k] != null).forEach((k) => {
      cols.push({ k: `c${k}`, label: `${S[k]} ${short}`, w: "minmax(80px,.8fr)", sep: k === 1, sv: (p) => p.seasons[k]?.cost, cell: (p) => <V sub={shape.values && p.seasons[k]?.value != null ? `Projected ${f.fv(p.seasons[k].value)}` : undefined}>{p.seasons[k]?.label}</V> });
      if (shape.values) cols.push({ k: `s${k}`, label: "Surplus", w: "minmax(66px,.7fr)", sv: (p) => p.seasons[k]?.surplus, cell: (p) => <span className={toneCls(p.seasons[k]?.surplus)}>{f.sur(p.seasons[k]?.surplus)}</span> });
    });
    if (shape.values) cols.push({ k: "thru", label: "Keep Through", w: "minmax(96px,.8fr)", sep: true, sv: (p) => p.keepThrough ?? 0, cell: (p) => (p.keepThrough == null ? <span className="text-muted-foreground">Not in {S[0]}</span> : <V b>{p.keepThrough}</V>) });
  }
  return cols;
}

export function EveryPlayer({ fo }: { fo: KfoProps }) {
  const { page, rk } = fo;
  const { shape, copy } = page;
  const { bare } = useFoEndpoints();
  const [filter, setFilter] = useState<Filter>("all");
  const [all, setAll] = useState(false);
  const [sort, setSort] = useState<SortState<string>>({ key: shape.cost === "none" || !shape.values ? "v0" : "s0", dir: -1 });
  const rows = listOf(fo, filter);
  const cols = everyPlayerCols(fo);
  const top = 25;
  return (
    <div data-testid="fo-players">
      {!bare && <PanelNote>{copy.playersNote}</PanelNote>}
      <Tools>
        <Seg items={FILTERS.filter((x) => x.key !== "mine" || page.myFranchiseId != null)} active={filter} onChange={setFilter} itemClassName="min-h-[28px]" label="Which players" />
        <HeadNote>{plural(rows.length, "player")}</HeadNote>
        <RankBy metrics={page.metrics} rk={rk} />
      </Tools>
      <Scroll minWidth={Math.max(900, cols.length * 88)}>
        <GridTable cols={cols} rows={rows} rowKey={(p) => `${p.franchiseId}:${p.playerId}`} sort={sort} onSort={(k) => setSort(nextSort(sort, k))} limit={all ? undefined : top} tone={(p, i) => rowTone(i, p.franchiseId === page.myFranchiseId)} />
      </Scroll>
      {rows.length > top && <Tools><TryButton onClick={() => setAll(!all)} data-testid="fo-players-all">{all ? `Show the top ${top}` : `Show all ${rows.length}`}</TryButton></Tools>}
    </div>
  );
}

// ── Phone ────────────────────────────────────────────────────────────────────

export function EveryPlayerPhone({ fo }: { fo: KfoProps }) {
  const { page, f, rk } = fo;
  const { shape, copy } = page;
  const { bare } = useFoEndpoints();
  const [filter, setFilter] = useState<Filter>("all");
  const [all, setAll] = useState(false);
  const [sort, setSort] = useState<SortState<string>>({ key: shape.cost === "none" || !shape.values ? "v0" : "s0", dir: -1 });
  const rows = listOf(fo, filter);
  const abbr = new Map(page.teams.map((t) => [t.franchiseId, t.abbr] as const));
  const filters = FILTERS.filter((x) => x.key !== "mine" || page.myFranchiseId != null);
  const cols: Col<KfoPlayer>[] = [
    { k: "name", label: "Player", w: "minmax(0,1fr)", l: true, sv: (p) => p.name, cell: (p) => <><KPn id={p.playerId} name={p.name} phone marks={kfoMarks(p)} /><Sub team={p.mlbTeam} wrap>{playerLineFor(fo, p, abbr.get(p.franchiseId), rk.opt ? `${rk.head} ${rk.show(p.playerId)}` : null)}</Sub></> },
    ...(shape.cost !== "none" ? [{ k: "c0", label: shape.cost === "salary" ? "Salary" : "Round", w: "60px", sv: (p: KfoPlayer) => p.seasons[0]?.cost, cell: (p: KfoPlayer) => <V b>{p.seasons[0]?.out ? "None" : p.seasons[0]?.label}</V> }] : []),
    ...(shape.values ? [{ k: "v0", label: "Proj $", w: "58px", sv: (p: KfoPlayer) => p.seasons[0]?.value, cell: (p: KfoPlayer) => f.fv(p.seasons[0]?.value) }] : []),
    ...(shape.values && shape.cost !== "none" ? [{ k: "s0", label: "Surplus", w: "64px", sv: (p: KfoPlayer) => p.seasons[0]?.surplus, cell: (p: KfoPlayer) => <span className={cn("font-semibold", toneCls(p.seasons[0]?.surplus))}>{f.sur(p.seasons[0]?.surplus)}</span> }] : []),
    ...(shape.values && shape.cost === "none" && page.seasons[1] != null ? [{ k: "v1", label: String(page.seasons[1]), w: "58px", sv: (p: KfoPlayer) => p.seasons[1]?.value, cell: (p: KfoPlayer) => f.fv(p.seasons[1]?.value) }] : []),
  ];
  const top = 15;
  return (
    <div data-testid="fo-players">
      <PhoneHead>Every Player</PhoneHead>
      <div className="grid gap-1.5 px-3 py-2.5" style={{ gridTemplateColumns: `repeat(${filters.length},minmax(0,1fr))` }}>
        {filters.map((x) => <GridButton key={x.key} on={x.key === filter} onClick={() => setFilter(x.key)}>{x.label}</GridButton>)}
      </div>
      {page.metrics && <div className="px-3 pb-2"><RankBy metrics={page.metrics} rk={rk} phone /></div>}
      <GridTable cols={cols} rows={rows} rowKey={(p) => `${p.franchiseId}:${p.playerId}`} sort={sort} onSort={(k) => setSort(nextSort(sort, k))} limit={all ? undefined : top} phone tone={(p, i) => rowTone(i, p.franchiseId === page.myFranchiseId)} />
      {rows.length > top && <PhoneButtons><TryButton phone onClick={() => setAll(!all)} data-testid="fo-players-all">{all ? `Show the top ${top}` : `Show all ${rows.length}`}</TryButton></PhoneButtons>}
      {!bare && <PhoneNote>{copy.playersNote}</PhoneNote>}
    </div>
  );
}
