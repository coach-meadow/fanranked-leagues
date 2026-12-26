/**The team's header with its menu and its figures, seven
 * columns split by age or by hitters and pitchers, where it stands on the rail, and its players under them. The trade what-if is gone from here
 * ("i dont know if this trade area fits here we might want to remove it"); the trade calculator prices a trade.
 */
import { useState, type ReactNode } from "react";
import { ordinal, plural } from "@shared/hosted/ordinal";
import { earnedRank, placeOf } from "@shared/hosted/foDynastyCharts";
import { teamInitials } from "../../../teamInitials";
import type { DfoSeason, DfoTeam } from "@shared/hosted/foDynastyTypes";
import { cn } from "@/lib/utils";
import { Avatar } from "../../../AppShell";
import { Card, CardHead } from "../../../DesktopShell";
import { KeyMark, LeagueFrameProvider, Segmented } from "../../../leagueFrame";
import { Strip, toneCls, yy } from "../../kdParts";
import type { SortState } from "../../foParts";
import { playersByKey, rosterOf } from "../dfoParts";
import { playerCols } from "./DeskPlayers";
import { AGE, Bar, DeskButton, FoCard, FoTable, useKeptLook, type DeskProps } from "./deskParts";

export function DeskTeam({ fo }: { fo: DeskProps }) {
  const t = fo.page.teams.find((x) => x.franchiseId === fo.teamId) ?? fo.page.teams[0];
  return (
    <div data-testid="fo-team">
      <FoCard fo={fo}><TeamHead fo={fo} t={t} /></FoCard>
      <div className="grid items-start gap-x-7 min-[1080px]:grid-cols-[minmax(0,1fr)_360px]">
        <Statement fo={fo} t={t} />
        <LeagueFrameProvider value="open"><Stands fo={fo} t={t} /></LeagueFrameProvider>
      </div>
      <Roster key={t.franchiseId} fo={fo} t={t} />
    </div>
  );
}

function TeamHead({ fo, t }: { fo: DeskProps; t: DfoTeam }) {
  const { page, f } = fo;
  const { teams, shape } = page;
  const i = teams.indexOf(t), of = teams.length, go = (id: string) => fo.setPlace({ team: id }), next = t.seasons[0];
  const step = (by: number) => go(teams[(i + by + of) % of].franchiseId);
  const figs: [string, string, ReactNode][] = [
    ...(shape.values ? [["Seven-Year Proj $", f.usd0(t.total.value), placeOf(t.totalRank.value, of)], [`Proj $ in ${page.seasons[0]}`, f.usd0(next.value), placeOf(next.rank.value, of)]] as [string, string, ReactNode][] : []),
    ...(shape.earned ? [[`Earned in ${page.baseSeason}`, f.usd0(t.earned), placeOf(earnedRank(teams, t.franchiseId), of)]] as [string, string, ReactNode][] : []),
    ...(shape.values ? [["Average Age", f.age(t.age), t.ageRank != null && `${ordinal(t.ageRank)} youngest`]] as [string, string, ReactNode][] : []),
    ["Roster", String(t.roster.length), shape.minors ? `${t.minors} in the minors` : null],
    ...(shape.cost === "salary" ? [[`${page.seasons[0]} Salaries`, f.usd(next.salary), next.room != null ? `${f.usd(next.room)} cap room` : null]] as [string, string, ReactNode][] : []),
    ...(t.picks ? [["Rookie Picks", String(t.picks.held), plural(t.picks.firsts, "first")]] as [string, string, ReactNode][] : []),
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-[18px] gap-y-3 px-5 py-3.5" data-testid="fo-team-head">
      <span className="flex min-w-[310px] items-center gap-2.5">
        <Avatar text={teamInitials(t.name)} src={fo.logoOf(t.franchiseId)} size={54} teamId={t.franchiseId} />
        <span>
          <b className="mb-1.5 block whitespace-nowrap font-display text-[28px] font-normal leading-none text-secondary dark:text-foreground">{t.name}</b>
          <span className="flex items-center gap-1.5">
            <select aria-label="Team" value={t.franchiseId} onChange={(e) => go(e.target.value)} className="h-7 rounded-[7px] border border-border bg-background px-2 text-[13px]">{teams.map((x) => <option key={x.franchiseId} value={x.franchiseId}>{x.name}</option>)}</select>
            <DeskButton label="Previous team" onClick={() => step(-1)}>‹</DeskButton><DeskButton label="Next team" onClick={() => step(1)}>›</DeskButton>
          </span>
        </span>
      </span>
      <span className="grid flex-1 gap-[18px]" style={{ gridTemplateColumns: `repeat(${figs.length},minmax(0,1fr))` }}>
        {figs.map(([label, value, sub]) => <span key={label} className="text-[13px] leading-[1.4]"><span className="block font-display text-[28px] leading-[1.05] text-secondary dark:text-foreground">{value}</span><b className="block font-semibold">{label}</b>{sub && <span className="text-[12px] text-muted-foreground">{sub}</span>}</span>)}
      </span>
    </div>
  );
}

const ROSTER_ROWS = 15;

/** The team's players in Every Player's own columns, the most dollars first. */
function Roster({ fo, t }: { fo: DeskProps; t: DfoTeam }) {
  const { page } = fo;
  const [all, setAll] = useState(false);
  const [sort, setSort] = useState<SortState<string>>({ key: page.shape.values ? "tot" : page.shape.cost === "salary" ? "sal" : "name", dir: page.shape.values || page.shape.cost === "salary" ? -1 : 1 });
  const rows = rosterOf(playersByKey(page), t);
  return (
    <Card>
      <CardHead title={`${t.name}: Roster`} info={<span>{page.copy.playersNote}</span>} right={<span className="text-[12.5px] text-muted-foreground">{plural(rows.length, "player")}</span>} />
      <div data-testid="fo-roster">
        <FoTable cols={playerCols(fo, false, null)} rows={rows} rowKey={(p) => p.key} mine={() => false} sort={sort} onSort={setSort} limit={all ? undefined : ROSTER_ROWS} nameW={214} />
        {rows.length > ROSTER_ROWS && <div className="px-5 py-2.5"><DeskButton onClick={() => setAll(!all)}>{all ? `Show the Top ${ROSTER_ROWS}` : `Show All ${rows.length}`}</DeskButton></div>}
      </div>
    </Card>
  );
}

const SIDES = [{ key: "hit", label: "Hitters", fill: "bg-secondary", ink: "text-white" }, { key: "pit", label: "Pitchers", fill: "bg-[#8793A5]", ink: "text-[#132339]" }] as const;
const SPLITS = [{ key: "age", label: "Age" }, { key: "side", label: "Hitters and Pitchers" }] as const;
const TALL = 190;

function Statement({ fo, t }: { fo: DeskProps; t: DfoTeam }) {
  const { page, f } = fo;
  const { shape } = page;
  const [by, setBy] = useKeptLook<"age" | "side">("statement", ["age", "side"]);
  const parts = by === "age" ? AGE : SIDES;
  const max = Math.max(1, ...t.seasons.map((s) => s.value));
  const line = (label: string, get: (s: DfoSeason) => ReactNode) => ({ label, get });
  // What a salary league and a league with rookie picks hold beside the dollars, a row a figure on the same seven columns.
  const more = [
    ...(shape.cost === "salary" ? [line("Salaries if Every Player Stays", (s) => f.usd(s.salary)), ...(shape.values ? [line("Proj $ Less Salary", (s) => <span className={toneCls(s.net)}>{f.signed0(s.net)}</span>)] : []), ...(shape.cap ? [line("Cap Room", (s) => <span className={s.over ? "text-destructive" : undefined}>{f.usd(s.room)}</span>)] : [])] : []),
    ...(shape.picks ? [line("Rookie Picks Held", (s) => s.picks ?? "-"), line("Pick Value", (s) => f.pick(s.pickValue))] : []),
  ];
  if (!shape.values && more.length === 0) return <span />;
  const seven = { gridTemplateColumns: `repeat(${page.seasons.length},minmax(0,1fr))` };
  return (
    <Card>
      <CardHead title={`${t.name}: Seven-Season Statement`} info={<><span>The projected dollars on today's roster in each season, under them where the team ranks in the league that season.</span><span>Ages are as of today, and Age under a season is the roster's age that season, weighted by value.</span></>} />
      <div data-testid="fo-statement">
        {shape.values && (<>
          <Bar right={parts.map((g) => <KeyMark key={g.key} className={`h-[11px] w-[11px] rounded-[2px] ${g.fill}`}>{g.label}</KeyMark>)}><Segmented items={[...SPLITS]} active={by} onChange={setBy} label="Split by" /></Bar>
          <div className="grid items-end gap-3 px-5 py-3.5 text-center text-[13px]" style={seven}>
            {t.seasons.map((s) => (
              <div key={s.season}>
                <b className="block font-display text-[24px] font-normal leading-none text-secondary dark:text-foreground">{f.usd0(s.value)}</b>
                <span className="mt-0.5 block text-[11px] text-muted-foreground">{s.rank.value != null && `${ordinal(s.rank.value)} most`}</span>
                <span className="mt-1.5 flex flex-col gap-0.5">
                  {[...parts].reverse().map((g) => { const v = Math.max(0, s[g.key]), h = (TALL * v) / max; return <span key={g.key} title={`${g.label} ${f.usd0(v)}`} className={cn("grid place-items-center rounded-[3px] text-[11px] font-semibold", g.fill, g.ink)} style={{ height: h }}>{h > 15 ? f.usd0(v) : ""}</span>; })}
                </span>
                <b className="mt-1.5 block">{s.season}</b>
                <span className="mt-0.5 block text-[11px] leading-[1.4] text-muted-foreground">{s.n1} worth {page.unit}1+<br />Age {f.age(s.age)}</span>
              </div>
            ))}
          </div>
        </>)}
        {!shape.values && <div className="grid gap-3 border-b border-border bg-muted/60 px-5 py-2 text-center text-[12px] font-bold" style={seven}>{page.seasons.map((y) => <span key={y}>{y}</span>)}</div>}
        {more.map((m) => <div key={m.label} className="border-t border-border/70 px-5 py-2 text-[13px]"><span className="block text-[12px] text-muted-foreground">{m.label}</span><div className="grid gap-3 text-center font-semibold" style={seven}>{t.seasons.map((s) => <span key={s.season}>{m.get(s)}</span>)}</div></div>)}
      </div>
    </Card>
  );
}

function Stands({ fo, t }: { fo: DeskProps; t: DfoTeam }) {
  const { page, si } = fo;
  return (
    <Card>
      <CardHead title={`Where ${t.abbr} Stands`} info={<span>Each dot is a team, placed at its real total. The green dot is {t.name}.</span>} />
      <div data-testid="fo-stands">
        <div className="pb-1 pt-2.5"><Segmented items={page.seasons.map((y) => ({ key: String(y), label: yy(y) }))} active={String(page.seasons[si])} onChange={(k) => fo.setPlace({ season: Number(k) })} label="Season" /></div>
        {(t.strips[si] ?? []).map((s) => <Strip key={s.key} s={s} />)}
      </div>
    </Card>
  );
}
