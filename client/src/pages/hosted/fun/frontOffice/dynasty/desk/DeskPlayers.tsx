/**
 * Every Player on the framed desktop, three ways: the table, the seven seasons as one small bar graph a
 * player, or a column a team with each player a block as tall as his seven-year dollars. The filters, Rank By and the
 * sort hold across all three.
 */
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { plural } from "@shared/hosted/ordinal";
import { countedTotal } from "@shared/hosted/foDynastyCharts";
import type { DfoPlayer } from "@shared/hosted/foDynastyTypes";
import { KeyMark, Segmented } from "../../../leagueFrame";
import { sortRows, type SortState } from "../../foParts";
import { share, toneCls } from "../../kdParts";
import { RankBy } from "../../RankBy";
import { plotName } from "../../plotLabels";
import { FILTER_LABEL, usePlayers } from "../DfoPlayers";
import { Bar, BigRank, DeskButton, Fig, FoCard, FoTable, PlayerCell, TextLink, sideRoom, useKeptLook, type DeskProps, type StatCol } from "./deskParts";

type Look = "table" | "window" | "teams";
const LOOKS: { key: Look; label: string }[] = [{ key: "table", label: "Clean Table" }, { key: "window", label: "Window Bars" }, { key: "teams", label: "Team Columns" }];
const TABLE_ROWS = 25, COLUMN_ROWS = 14;

export function DeskPlayers({ fo }: { fo: DeskProps }) {
  const { page, rk } = fo;
  const [kept, setLook] = useKeptLook<Look>("players", ["table", "window", "teams"]);
  const look: Look = page.shape.values ? kept : "table";
  const v = usePlayers(fo, TABLE_ROWS, true);
  return (
    <FoCard fo={fo} info={<><span>{page.copy.playersNote}</span>{page.copy.playersFoot && <span>{page.copy.playersFoot}</span>}{look === "teams" && <span>Each block is a player, as tall as his seven-year Frank $. Click one for his full line.</span>}</>}>
      <div data-testid="fo-players">
        <Bar>
          {page.shape.values && <Segmented items={LOOKS} active={look} onChange={setLook} />}
          <Segmented items={v.filters.map((key) => ({ key, label: FILTER_LABEL[key] }))} active={v.filter} onChange={v.setFilter} label="Which players" />
          <RankBy metrics={page.metrics} rk={rk} />
        </Bar>
        {look === "teams" ? <Columns fo={fo} v={v} /> : <List fo={fo} v={v} bars={look === "window"} />}
      </div>
    </FoCard>
  );
}

type Rows = ReturnType<typeof usePlayers>;

/** His seven seasons as small columns on one scale for the league, the dollars over each. */
function WindowBars({ fo, p, max }: { fo: DeskProps; p: DfoPlayer; max: number }) {
  const mine = p.franchiseId === fo.page.myFranchiseId;
  return (
    <span className="flex h-[46px] w-full min-w-[350px] items-end gap-[3px]">
      {p.values.map((n, i) => (
        <span key={fo.page.seasons[i]} title={`${fo.page.seasons[i]} ${fo.f.fv(n)}`} className="flex min-w-0 flex-1 flex-col text-center text-[11px] font-normal leading-[14px]">
          {fo.f.fv(n)}<span className={cn("block rounded-t-[2px]", mine ? "bg-primary" : "bg-secondary")} style={{ height: Math.max(1, (share(n, max) / 100) * 30), opacity: 1 - i * 0.09 }} />
        </span>
      ))}
    </span>
  );
}

const topSeason = (fo: DeskProps) => Math.max(1, ...fo.page.players.flatMap((p) => p.values.map((n) => n ?? 0)));

/** A player's columns after his name: with `team` the whole league's list, without it one team's roster. */
export function playerCols(fo: DeskProps, bars: boolean, teams: { teamOf: Rows["teamOf"]; w: number } | null): StatCol<DfoPlayer>[] {
  const { page, f, rk } = fo;
  const { shape } = page;
  const [first, last] = [page.seasons[0], page.seasons[page.seasons.length - 1]];
  const max = topSeason(fo);
  const team = (p: DfoPlayer) => teams?.teamOf.get(p.franchiseId);
  const board = (key: string, label: string): StatCol<DfoPlayer>[] => {
    if (!page.metrics?.options.some((o) => o.key === key)) return [];
    const n = (p: DfoPlayer) => page.metrics?.byPlayer[p.playerId]?.[key] ?? null;
    const text = (p: DfoPlayer) => (n(p) == null ? "-" : `#${n(p)}`);
    return [{ k: key, label, sv: (p) => (n(p) == null ? null : -n(p)!), text, cell: text }];
  };
  return [
    { k: "rk", label: "#", l: true, w: "44px", cell: (_p, i) => <BigRank>{i + 1}</BigRank> },
    { k: "name", label: "Player", l: true, w: "170px", sv: (p) => p.name, cell: (p) => <PlayerCell p={p} /> },
    ...(teams ? [{ k: "team", label: "Team", l: true, w: `${teams.w}px`, sv: (p: DfoPlayer) => team(p)?.name, cell: (p: DfoPlayer) => <TeamLink fo={fo} id={p.franchiseId} name={team(p)?.name ?? ""} /> }] : []),
    ...(shape.earned ? [{ k: "earned", label: `${page.baseSeason} Earned`, sv: (p: DfoPlayer) => p.earned, text: (p: DfoPlayer) => f.fv(p.earned), cell: (p: DfoPlayer) => f.fv(p.earned) }] : []),
    ...(shape.cost === "salary" ? [
      { k: "sal", label: `${first} Salary`, sv: (p: DfoPlayer) => p.salary?.seasons[0], text: (p: DfoPlayer) => f.usd(p.salary?.seasons[0]), cell: (p: DfoPlayer) => <Fig b sub={p.salary?.raiseLine}>{f.usd(p.salary?.seasons[0])}</Fig> },
      ...(shape.values ? [{ k: "sur", label: "Surplus", sv: (p: DfoPlayer) => p.salary?.surplus, text: (p: DfoPlayer) => f.sur(p.salary?.surplus), cell: (p: DfoPlayer) => <span className={toneCls(p.salary?.surplus)}>{f.sur(p.salary?.surplus)}</span> }] : []),
    ] : []),
    ...(shape.values ? [
      ...(bars ? [{ k: "bars", label: `${first} to ${last}`, l: true, w: "430px", cell: (p: DfoPlayer) => <WindowBars fo={fo} p={p} max={max} /> }]
        : page.seasons.map((s, k): StatCol<DfoPlayer> => ({ k: `v${k}`, label: String(s), season: true, sv: (p) => p.values[k], text: (p) => f.fv(p.values[k]), cell: (p) => f.fv(p.values[k]) }))),
      { k: "tot", label: "Seven-Year Total", sv: (p: DfoPlayer) => p.total, text: (p: DfoPlayer) => f.fv(p.total), cell: (p: DfoPlayer) => (p.total == null ? <span className="text-[12px] text-muted-foreground">Not Projected</span> : <b className="font-semibold">{f.fv(p.total)}</b>) },
      { k: "late", label: `${page.seasons[3]} to ${last}`, sv: (p: DfoPlayer) => p.late, text: (p: DfoPlayer) => f.fv(p.late), cell: (p: DfoPlayer) => f.fv(p.late) },
    ] : []),
    ...board("consensus", "Consensus"), ...board("staff", "Staff Rank"),
    ...(rk.opt && rk.opt.key !== "consensus" && rk.opt.key !== "staff" ? [{ k: "rankBy", label: rk.head, sv: (p: DfoPlayer) => rk.sv(p.playerId), text: (p: DfoPlayer) => rk.show(p.playerId), cell: (p: DfoPlayer) => rk.show(p.playerId) }] : []),
  ];
}

function List({ fo, v, bars }: { fo: DeskProps; v: Rows; bars: boolean }) {
  const { page } = fo;
  const teamW = sideRoom(page.teams.map((t) => t.name), 13, 20);
  const cols = playerCols(fo, bars, { teamOf: v.teamOf, w: teamW });
  return (<>
    <FoTable cols={cols} rows={v.rows} rowKey={(p) => p.key} mine={(p) => p.franchiseId === page.myFranchiseId} sort={v.sort} onSort={v.setSort as (s: SortState<string>) => void} limit={v.limit} nameW={214 + teamW + (bars ? 430 : 0)} />
    <div className="flex items-center gap-4 px-5 py-2.5 text-[12px] text-muted-foreground">{v.more && <DeskButton onClick={v.toggleAll}>{v.all ? `Show the Top ${TABLE_ROWS}` : `Show All ${v.rows.length}`}</DeskButton>}<span>{plural(v.rows.length, "player")}</span></div>
  </>);
}

const TeamLink = ({ fo, id, name }: { fo: DeskProps; id: string; name: string }) => <button type="button" data-no-touch-target="" onClick={() => fo.setPlace({ view: "team", team: id }, { push: true })} className="whitespace-nowrap text-left font-semibold text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">{name}</button>;

const BLOCK = { u25: "bg-[#DDEBD4] dark:bg-[#2C4522]", mid: "bg-[#CBD8EA] dark:bg-[#2F4568]", old: "bg-[#EEF0F4] dark:bg-[#3A4049]" } as const;

function Columns({ fo, v }: { fo: DeskProps; v: Rows }) {
  const { page, f, rk } = fo;
  const [picked, setPicked] = useState<string | null>(null);
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => { if (picked) line.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); }, [picked]);
  const teams = sortRows(page.teams, (t) => t.total.value, -1).map((t) => ({ t, list: sortRows(v.rows.filter((p) => p.franchiseId === t.franchiseId), (p) => p.total, -1) })).filter((x) => x.list.length > 0);
  const across = Math.max(5, teams.length > 12 ? Math.ceil(teams.length / 2) : teams.length);
  const sel = v.rows.find((p) => p.key === picked) ?? null;
  const staff = sel && page.metrics?.byPlayer[sel.playerId]?.staff;
  const more = teams.some((x) => x.list.length > COLUMN_ROWS);
  return (
    <div data-testid="fo-team-columns">
      <div className="overflow-x-auto"><div className="grid min-w-[980px]" style={{ gridTemplateColumns: `repeat(${across},minmax(0,1fr))` }}>
        {teams.map(({ t, list }) => (
          <div key={t.franchiseId} className={cn("border-b border-r border-border px-[5px] py-2", t.mine && "bg-primary/10")}>
            <div className="min-h-[52px] px-[3px] pb-1.5 leading-[1.25]"><TextLink onClick={() => fo.setPlace({ view: "team", team: t.franchiseId }, { push: true })}><span className="block text-left text-[13px]">{t.name}</span></TextLink><span className="block text-[12px] text-muted-foreground">{f.usd0(v.filter === "all" ? t.total.value : countedTotal(list))}</span></div>
            {(v.all ? list : list.slice(0, COLUMN_ROWS)).map((p) => {
              const h = Math.max(22, Math.min(108, (p.total ?? 0) * 0.6)), on = p.key === picked;
              return (
                <button key={p.key} type="button" data-no-touch-target="" aria-pressed={on} title={`${p.name} ${f.fv(p.total)}`} onClick={() => setPicked(on ? null : p.key)} style={{ height: h }}
                  className={cn("mb-[3px] flex w-full flex-col justify-center rounded-[4px] px-[5px] text-left text-[11px] leading-[1.2] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", on ? "bg-primary text-white" : BLOCK[p.group ?? "old"])}>
                  <b className="whitespace-nowrap font-semibold">{plotName(p.name)}</b>{h >= 36 && <span>{f.usd0(p.total)}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </div></div>
      {sel && (
        <div ref={line} className="flex flex-wrap items-center gap-x-[30px] gap-y-3 border-b border-border px-5 py-3.5 text-[12px] text-muted-foreground" data-testid="fo-player-line">
          <span className="min-w-[190px]"><span className="text-[13px]"><PlayerCell p={sel} /></span>{v.teamOf.get(sel.franchiseId)?.name}</span>
          <span className="w-[430px] text-foreground"><WindowBars fo={fo} p={sel} max={topSeason(fo)} /></span>
          <span className="leading-relaxed">{page.shape.earned && <>{page.baseSeason} Earned <b className="text-foreground">{f.fv(sel.earned)}</b><br /></>}{page.seasons[3]} to {page.seasons[page.seasons.length - 1]} <b className="text-foreground">{f.fv(sel.late)}</b></span>
          <span className="leading-relaxed">Seven-Year Total <b className="text-foreground">{f.fv(sel.total)}</b><br />{rk.opt && <>{rk.head} <b className="text-foreground">{rk.show(sel.playerId)}</b></>}{staff != null && rk.opt?.key !== "staff" && <> · Staff Rank <b className="text-foreground">#{staff}</b></>}</span>
          {page.shape.cost === "salary" && <span className="leading-relaxed">{page.seasons[0]} Salary <b className="text-foreground">{f.usd(sel.salary?.seasons[0])}</b><br />Surplus <b className="text-foreground">{f.sur(sel.salary?.surplus)}</b></span>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-5 py-2.5 text-[12px] text-muted-foreground">
        {more && <DeskButton onClick={v.toggleAll}>{v.all ? `Show the Top ${COLUMN_ROWS}` : `Show All ${v.rows.length}`}</DeskButton>}<span>{plural(v.rows.length, "player")}</span>
        <KeyMark className={cn("h-[11px] w-[11px] rounded-[2px]", BLOCK.u25)}>25 and Under</KeyMark><KeyMark className={cn("h-[11px] w-[11px] rounded-[2px]", BLOCK.mid)}>26 to 29</KeyMark><KeyMark className={cn("h-[11px] w-[11px] rounded-[2px]", BLOCK.old)}>30 and Over</KeyMark>
      </div>
    </div>
  );
}
