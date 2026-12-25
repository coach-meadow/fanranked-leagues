/**
 * Keeper Front Office, Draft Pool: the draft after keepers. On the left the best players thrown
 * back, each with what he should go for (an auction: Frank's dollars at the auction's inflation) or the pick that should
 * take him (a snake draft: the pool lined up against the picks still open). On the right what each team brings to it:
 * the room and the most it can bid, the early picks it still holds, or what it throws back. Every figure is a field of
 * the page the server sent.
 */
import { useState } from "react";
import { PanelFoot, PanelNote } from "@/components/leagues/look/kit";
import type { KfoPlayer, KfoPoolTeam, KfoTeam } from "@shared/hosted/foKeeperTypes";
import { PhoneHead, Scroll, Sub, SubHead, TeamName, nextSort, rowTone, type SortState } from "../foParts";
import { GridTable, KD_FILL, KPn, PhoneNote, Track, V, share, type Col } from "../kdParts";
import { kfoMarks, playerLineFor, type KfoProps } from "./kfoProps";
import { useFoEndpoints } from "../foEndpoints";

export function poolOf(fo: KfoProps) {
  const { page } = fo;
  const byId = new Map(page.players.map((p) => [p.playerId, p] as const));
  const teamOf = new Map(page.teams.map((t) => [t.franchiseId, t] as const));
  return { back: page.pool.playerIds.flatMap((id) => { const p = byId.get(id); return p ? [p] : []; }), teamOf };
}

/** The second table: one row a team, a bar to scale, then the figures its kind of draft reads. */
export function teamCols(fo: KfoProps, teamOf: Map<string, KfoTeam>, phone: boolean): Col<KfoPoolTeam>[] {
  const { page, f } = fo;
  const { pool, shape } = page;
  const b = (r: KfoPoolTeam) => teamOf.get(r.franchiseId)!.books[0];
  const head: Col<KfoPoolTeam>[] = [
    { k: "name", label: "Team", w: phone ? "64px" : "164px", l: true, cell: (r) => <TeamName mine={r.mine} id={r.franchiseId}>{phone ? r.abbr : r.name}</TeamName> },
    { k: "bar", label: pool.barHead, w: "minmax(60px,1fr)", l: true, cell: (r) => <Track bare segs={[{ fill: pool.kind === "back" ? KD_FILL.sal : KD_FILL.val, w: share(r.bar, pool.barMax) }]} /> },
  ];
  if (pool.kind === "bid") return [...head, { k: "room", label: "Room", w: "58px", cell: (r) => <V b>{f.usd0(b(r).room)}</V> }, { k: "spots", label: "Spots", w: "48px", cell: (r) => b(r).spots }, { k: "max", label: "Max Bid", w: "64px", cell: (r) => f.usd0(b(r).maxBid) }];
  if (pool.kind === "early") return [...head, { k: "held", label: "Held", w: "70px", cell: (r) => <V b>{b(r).earlyHeld} of {b(r).earlyOf}</V> }, { k: "first", label: "First Pick", w: "66px", cell: (r) => (b(r).first == null ? "-" : `Rd ${b(r).first}`) }, { k: "spots", label: "Picks", w: "48px", cell: (r) => b(r).picksLeft ?? "-" }];
  return [...head, { k: "room", label: "Thrown Back", w: "84px", cell: (r) => <V b>{shape.values ? f.usd0(b(r).thrownBack) : r.bar}</V> }, { k: "spots", label: "Picks", w: "48px", cell: (r) => b(r).spots }];
}

export function DraftPool({ fo }: { fo: KfoProps }) {
  const { page, f } = fo;
  const { pool, shape } = page;
  const { back, teamOf } = poolOf(fo);
  const { bare } = useFoEndpoints();
  const auction = shape.draft === "auction";
  const [sort, setSort] = useState<SortState<string>>({ key: auction && shape.values ? "price" : "v0", dir: -1 });
  const cols: Col<KfoPlayer>[] = [
    { k: "rk", label: "#", w: "30px", l: true, cell: (_p, i) => <span className="text-muted-foreground">{i + 1}</span> },
    { k: "name", label: "Player", w: "minmax(160px,1.6fr)", l: true, sv: (p) => p.name, cell: (p) => <><KPn id={p.playerId} name={p.name} marks={kfoMarks(p)} /><Sub team={p.mlbTeam}>{playerLineFor(fo, p)}</Sub></> },
    { k: "by", label: "Thrown Back By", w: "minmax(170px,1.3fr)", l: true, sv: (p) => teamOf.get(p.franchiseId)?.name, cell: (p) => <><TeamName mine={teamOf.get(p.franchiseId)?.mine} id={p.franchiseId}>{teamOf.get(p.franchiseId)?.name}</TeamName><Sub>{p.backLine}</Sub></> },
    ...(shape.earned ? [{ k: "earned", label: `${page.baseSeason} Earned`, w: "minmax(70px,.7fr)", sv: (p: KfoPlayer) => p.earned, cell: (p: KfoPlayer) => f.fv(p.earned) }] : []),
    ...(shape.values ? [{ k: "v0", label: `Frank $ ${page.seasons[0]}`, w: "minmax(76px,.8fr)", sv: (p: KfoPlayer) => p.seasons[0]?.value, cell: (p: KfoPlayer) => f.fv(p.seasons[0]?.value) }] : []),
    ...(shape.values && auction ? [{ k: "price", label: "Projected Price", w: "minmax(90px,.9fr)", sv: (p: KfoPlayer) => p.price, cell: (p: KfoPlayer) => <V b>{f.usd(p.price)}</V> }] : []),
    // A league with no draft order (a synced league) has no pick to project.
    ...(shape.values && !auction && !bare ? [{ k: "pick", label: "Projected Pick", w: "minmax(110px,1fr)", cell: (p: KfoPlayer) => <V b sub={p.pickTeam ?? undefined}>{p.pick ?? "-"}</V> }] : []),
    ...(shape.values && page.seasons[1] != null ? [{ k: "v1", label: `Frank $ ${page.seasons[1]}`, w: "minmax(76px,.8fr)", sv: (p: KfoPlayer) => p.seasons[1]?.value, cell: (p: KfoPlayer) => f.fv(p.seasons[1]?.value) }] : []),
  ];
  return (
    <div data-testid="fo-pool">
      {!bare && <PanelNote>{pool.line}</PanelNote>}
      <div className="flex flex-wrap">
        <div className="min-w-0 flex-[999_1_560px] border-r border-border">
          <SubHead>{pool.titleA}</SubHead>
          <Scroll minWidth={640}>
            <GridTable cols={cols} rows={back} rowKey={(p) => `${p.franchiseId}:${p.playerId}`} sort={sort} onSort={(k) => setSort(nextSort(sort, k))} limit={22} tone={(p, i) => rowTone(i, p.franchiseId === page.myFranchiseId)} />
          </Scroll>
        </div>
        <div className="min-w-0 flex-[1_1_470px]">
          <SubHead>{pool.titleB}</SubHead>
          <GridTable cols={teamCols(fo, teamOf, false)} rows={pool.teams} rowKey={(r) => r.franchiseId} tone={(r, i) => rowTone(i, r.mine)} />
          {!bare && <PanelFoot>{pool.foot}</PanelFoot>}
        </div>
      </div>
    </div>
  );
}

// ── Phone ────────────────────────────────────────────────────────────────────

export function DraftPoolPhone({ fo }: { fo: KfoProps }) {
  const { page, f } = fo;
  const { pool, shape } = page;
  const { back, teamOf } = poolOf(fo);
  const { bare } = useFoEndpoints();
  const auction = shape.draft === "auction";
  const cols: Col<KfoPlayer>[] = [
    { k: "name", label: "Player", w: "minmax(0,1fr)", l: true, cell: (p) => <><KPn id={p.playerId} name={p.name} phone marks={kfoMarks(p)} /><Sub team={p.mlbTeam}>{playerLineFor(fo, p, `by ${teamOf.get(p.franchiseId)?.abbr ?? ""}`)}</Sub></> },
    ...(shape.values ? [{ k: "v0", label: "Frank $", w: "60px", cell: (p: KfoPlayer) => f.fv(p.seasons[0]?.value) }] : []),
    ...(shape.values && auction ? [{ k: "price", label: "Price", w: "56px", cell: (p: KfoPlayer) => <V b>{f.usd(p.price)}</V> }] : []),
    ...(shape.values && !auction && !bare ? [{ k: "pick", label: "Pick", w: "76px", cell: (p: KfoPlayer) => <V b sub={p.pickTeam ?? undefined}>{p.pick ?? "-"}</V> }] : []),
  ];
  return (
    <div data-testid="fo-pool">
      <PhoneHead>{pool.titleA}</PhoneHead>
      {!bare && <PhoneNote top>{pool.line}</PhoneNote>}
      <GridTable cols={cols} rows={back} rowKey={(p) => `${p.franchiseId}:${p.playerId}`} limit={12} phone tone={(p, i) => rowTone(i, p.franchiseId === page.myFranchiseId)} />
      <PhoneHead>{pool.titleB}</PhoneHead>
      <GridTable cols={teamCols(fo, teamOf, true)} rows={pool.teams} rowKey={(r) => r.franchiseId} phone minH={40} tone={(r, i) => rowTone(i, r.mine)} />
      {!bare && <PhoneNote>{pool.foot}</PhoneNote>}
    </div>
  );
}
