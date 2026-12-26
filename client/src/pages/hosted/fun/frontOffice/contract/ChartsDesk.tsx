/**
 * The contract Front Office's Charts on the desktop. Five Seasons is the season picker drawn as
 * the league's payroll and Frank's dollars against its cap; the season picked there moves every card under it. Then every
 * team's cap to scale with the deals coming off beside it, every team's seasons as a line, and one team's cap as a
 * map: each contract a block as big as its salary. A click on a team anywhere picks it for the Runway and the Team Sheet.
 */
import { useState } from "react";
import { Empty } from "@/components/leagues/look/kit";
import { usePlotSize } from "@/hooks/usePlotSize";
import { cn } from "@/lib/utils";
import type { FoSeason, FoTeam } from "@shared/hosted/frontOfficeTypes";
import { FOCUS } from "../../AppShell";
import { Card, CardHead } from "../../DesktopShell";
import { KeyMark, LeagueFrameProvider, Segmented } from "../../leagueFrame";
import { COMING_OFF_NOTE, endingDeals } from "../FoCharts";
import { NAME_GREEN, Pn, anyOf, countWord, deals, isHeld, pct, seasonsWord, sortRows, type FoProps } from "../foParts";
import { lastName } from "@shared/mockDraft/oddsView";
import { treemap } from "./plot";
import { BIG, MoreRow, NAVY_FILL, RED_FILL, SQUARE, TRACK, TeamSelect, TeamTag, ToolRow, WorthKey, figureWidth, listRow, useTdClass, useThClass } from "./parts";

const SMALL = "fill-muted-foreground text-[12px]", STRONG = "fill-foreground text-[12px] font-bold";
const NAVY_SHAPE = "fill-secondary dark:fill-[#5B7090]";

export function FoCharts({ fo }: { fo: FoProps }) {
  const { page } = fo;
  const team = page.teams.find((t) => t.franchiseId === fo.teamId) ?? page.teams[0];
  return (
    <div data-testid="fo-charts">
      <Seasons fo={fo} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <EveryCap fo={fo} />
        <LeagueFrameProvider value="open"><ComingOff key={fo.si} fo={fo} /></LeagueFrameProvider>
      </div>
      {team && <Runway fo={fo} team={team} />}
      {team && <TeamSheet fo={fo} team={team} />}
    </div>
  );
}

// ── Five Seasons ─────────────────────────────────────────────────────────────

function Seasons({ fo }: { fo: FoProps }) {
  const { page, f, values, si } = fo;
  const H = 230;
  const [ref, W] = usePlotSize(H);
  const frank = values && anyOf(page.league, (b) => b.value);
  const cap = Math.max(...page.league.map((b) => b.capTotal));
  const top = Math.max(cap, ...page.league.map((b) => Math.max(b.used, frank ? b.value ?? 0 : 0)));
  const y = (v: number) => H - 44 - ((H - 74) * v) / top;
  const slot = (W - 70) / page.league.length, bw = Math.min(150, slot - 44);
  const now = page.league[0];
  return (
    <Card>
      <CardHead title={`${countWord(page.seasons.length)} Seasons`} info={<span>The dashed line is the whole league's cap, {f.usd(now?.capTotal)}. Click a season to move every chart on the page to it.</span>}
        right={<span className="flex gap-4 text-[12px]"><KeyMark className={`${SQUARE} bg-[#1C3155] outline outline-1 outline-[#9FB2D0]`}>Payroll</KeyMark>{frank && <KeyMark className={`${SQUARE} bg-primary outline outline-1 outline-[#9FB2D0]`}>{page.valuesHead}</KeyMark>}</span>} />
      <div className="px-5 py-3.5">
        <div ref={ref} className="relative" style={{ height: H }} data-testid="fo-season-band">
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden className="absolute inset-0 tabular-nums">
            {[0, cap / 2, cap].map((v) => <g key={v}><line x1={60} x2={W} y1={y(v)} y2={y(v)} className={v === cap ? "stroke-[#8793A5]" : "stroke-[#E6EAEF] dark:stroke-border"} strokeDasharray={v === cap ? "5 4" : undefined} /><text x={52} y={y(v) + 4} textAnchor="end" className={SMALL}>{f.usd0(v)}</text></g>)}
            {page.league.map((b, i) => {
              const x = 70 + i * slot + (slot - bw) / 2, on = i === si, v = frank ? b.value : null;
              return (
                <g key={b.season}>
                  <rect x={x - 14} y={6} width={bw + 28} height={H - 6} rx={6} className={on ? "fill-primary/10" : "fill-transparent"} />
                  <rect x={x} y={y(b.used)} width={bw} height={Math.max(0, y(0) - y(b.used))} className={NAVY_SHAPE} />
                  {v != null && <line x1={x - 8} x2={x + bw + 8} y1={y(v)} y2={y(v)} strokeWidth={4} className="stroke-primary" />}
                  <text x={x + bw / 2} y={y(Math.max(b.used, v ?? 0)) - 8} textAnchor="middle" className={STRONG}>{f.usd0(b.used)}</text>
                  <text x={x + bw / 2} y={H - 24} textAnchor="middle" className={cn("font-display text-[22px]", on ? "fill-primary" : "fill-secondary dark:fill-foreground")}>{b.season}</text>
                  <text x={x + bw / 2} y={H - 7} textAnchor="middle" className={SMALL}>{f.usd0(b.room)} room, {deals(b.players)}</text>
                </g>
              );
            })}
          </svg>
          <div className="absolute inset-y-0 right-0 flex" style={{ left: 70 }}>
            {page.league.map((b, i) => <button key={b.season} type="button" aria-pressed={i === si} onClick={() => fo.setRoute({ season: b.season })} className={cn("h-full flex-1 rounded-md", FOCUS)}><span className="sr-only">{b.season}: payroll {f.usd0(b.used)}, room {f.usd0(b.room)}, {deals(b.players)}{frank && b.value != null ? `, ${page.valuesHead} ${f.usd0(b.value)}` : ""}</span></button>)}
          </div>
        </div>
      </div>
    </Card>
  );
}

// ── Every team's cap ─────────────────────────────────────────────────────────

type BarSort = "room" | "pay" | "val";

function EveryCap({ fo }: { fo: FoProps }) {
  const { page, f, values, si } = fo;
  const [sortPick, setSort] = useState<BarSort>("room");
  const th = useThClass(), td = useTdClass();
  // He may have no set for a season far out, and then his pieces are left out.
  const frank = values && anyOf(page.teams, (t) => t.seasons[si]?.value);
  const sort: BarSort = !frank && sortPick === "val" ? "room" : sortPick;
  const head = page.valuesHead, cap = page.cap;
  const sorts: { key: BarSort; label: string }[] = [{ key: "room", label: "Most Room" }, { key: "pay", label: "Biggest Payroll" }, ...(frank ? [{ key: "val" as const, label: `Most ${head}` }] : [])];
  const rows = sortRows(page.teams, (t) => { const b = t.seasons[si]; return !b ? null : sort === "room" ? b.room : sort === "pay" ? b.used : b.value; }, -1);
  const heads = ["Payroll", "Room", ...(frank ? [head] : []), "Deals"];
  const width = figureWidth(heads, rows.map((t) => { const b = t.seasons[si]; return b ? [f.usd(b.used), f.usd(b.room), f.usd0(b.value)] : []; })) - 14;
  return (
    <Card className="!mb-6">
      <CardHead title={`Every Team's Cap in ${page.seasons[si]}`} right={<span className="text-[12px] text-muted-foreground">To Scale</span>}
        info={<>{frank && <span>The green line is the projected dollars under contract that season. A line past the end of the navy means the players are worth more than they are paid.</span>}<span>The open end of each bar is room under the {f.usd(cap)} cap. Click a team to open its sheet.</span></>} />
      <ToolRow>
        <Segmented items={sorts} active={sort} onChange={setSort} label="Order of the teams" />
        <span className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-foreground"><KeyMark className={`${SQUARE} ${NAVY_FILL}`}>Salaries</KeyMark><KeyMark className={`${SQUARE} ${RED_FILL}`}>Dead and Retained</KeyMark>{frank && <KeyMark className={`${SQUARE} bg-primary`}>{head}</KeyMark>}</span>
      </ToolRow>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-[13px]">
          <thead><tr>
            <th scope="col" className={th({ first: true })}>Team</th>
            <th scope="col" className={cn(th(), "w-[44%]")}><span className="flex justify-between"><span>{f.usd(0)}</span><span>{f.usd(cap / 2)}</span><span>{f.usd(cap)}</span></span></th>
            {heads.map((h, i) => <th key={h} scope="col" style={{ width }} className={th({ right: true, last: i === heads.length - 1 })}>{h}</th>)}
          </tr></thead>
          <tbody>{rows.map((t, i) => {
            const b = t.seasons[si];
            if (!b) return null;
            return (
              <tr key={t.franchiseId} className={listRow(i, t.mine)}>
                <td className={td({ first: true })}><button type="button" data-no-touch-target onClick={() => fo.setRoute({ team: t.franchiseId })} className={cn("rounded-sm", FOCUS)}><TeamTag id={t.franchiseId} name={t.name} /></button></td>
                <td className={td()}>
                  <span className="relative flex h-[18px] rounded-[3px] bg-background shadow-[inset_0_0_0_1px_#D5DBE5] dark:shadow-[inset_0_0_0_1px_hsl(var(--border))]" data-testid="fo-cap-bar">
                    <i className={cn("block h-full rounded-l-[3px]", NAVY_FILL)} style={{ width: `${pct(b.salaries, cap)}%` }} /><i className={cn("block h-full", RED_FILL)} style={{ width: `${Math.max(0, pct(b.used, cap) - pct(b.salaries, cap))}%` }} />
                    {frank && b.value != null && <i className="absolute -top-[3px] h-6 w-[3px] bg-primary outline outline-1 outline-background" style={{ left: `calc(${pct(b.value, cap)}% - 1px)` }} />}
                  </span>
                </td>
                <td className={cn(td({ right: true }), "tabular-nums")}>{f.usd(b.used)}</td>
                <td className={cn(td({ right: true }), "font-semibold tabular-nums", b.over && "text-destructive")}>{f.usd(b.room)}</td>
                {frank && <td className={cn(td({ right: true }), "tabular-nums", NAME_GREEN)}>{f.usd0(b.value)}</td>}
                <td className={cn(td({ right: true, last: true }), "tabular-nums")}>{b.players}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    </Card>
  );
}

// ── Coming off ───────────────────────────────────────────────────────────────

function ComingOff({ fo }: { fo: FoProps }) {
  const { page, f, values, si } = fo;
  const [all, setAll] = useState(false);
  const season = page.seasons[si], total = page.league[si], last = si >= page.seasons.length - 1;
  const frank = values && !last && total?.endingValueNext != null;
  const list = endingDeals(page, si, 10);
  const next = (c: (typeof list)[number]) => c.seasons[si + 1]?.value ?? null;
  const most = Math.max(1, ...list.map((c) => Math.max(c.seasons[si]?.hit ?? 0, frank ? next(c) ?? 0 : 0)));
  const figs = [{ v: total?.ending, k: "Deals Ending" }, { v: f.usd(total?.endingSalary), k: "Salary Coming Off" }, ...(frank ? [{ v: f.usd0(total?.endingValueNext), k: `${page.valuesHead} the Next Season` }] : [])];
  return (
    <Card>
      <CardHead title={`Coming Off After ${season}`} info={<><span>{COMING_OFF_NOTE}</span><span>Navy is the salary that ends{frank ? `, green is his ${page.valuesHead} the next season` : ""}. The list is the ten biggest.</span></>} />
      <div className="grid gap-2.5 border-b border-border px-2 py-2.5" style={{ gridTemplateColumns: `repeat(${figs.length},minmax(0,1fr))` }}>{figs.map((x) => <span key={x.k} className="text-[12px] leading-tight text-muted-foreground"><b className={cn("mb-[3px] block text-[28px] font-normal", BIG)}>{x.v}</b>{x.k}</span>)}</div>
      {list.length === 0 ? <Empty className="px-2 md:px-2">No deal on the books ends after {season}.</Empty> : (all ? list : list.slice(0, 7)).map((c) => (
        <div key={c.playerId} className={cn("border-b border-border/70 px-2 py-2 text-[13px]", !!page.myFranchiseId && c.franchiseId === page.myFranchiseId && "bg-primary/10")}>
          <span className="flex justify-between gap-2"><Pn id={c.playerId} name={c.name} /><span className="whitespace-nowrap tabular-nums"><b className="font-semibold">{f.usd(c.seasons[si]?.hit)}</b>{frank && <span className={cn("ml-1.5", NAME_GREEN)}>{f.fv(next(c))}</span>}</span></span>
          <span className={cn("relative my-1 block h-[9px] overflow-hidden rounded-[3px]", TRACK)}><i className={cn("absolute inset-y-0 left-0 rounded-[3px]", NAVY_FILL)} style={{ width: `${pct(c.seasons[si]?.hit, most)}%` }} />{frank && <i className="absolute inset-y-0 left-0 rounded-[3px] bg-[color:var(--brand-pale)]" style={{ width: `${pct(next(c), most)}%` }} />}</span>
          <span className="text-[12px] text-muted-foreground">{c.teamName}</span>
        </div>
      ))}
      <MoreRow all={all} onAll={setAll} count={list.length} top={7} />
    </Card>
  );
}

// ── The runway ───────────────────────────────────────────────────────────────

type Line = "room" | "used" | "value";

/** The seasons a line needs: once every team's books stop changing, the last ones are one point ("2030 and 2031"). */
export function runwaySeasons(teams: readonly FoTeam[], seasons: readonly number[], of: (b: FoSeason) => number | null): { count: number; label: (i: number) => string } {
  let count = seasons.length;
  while (count > 2 && teams.every((t) => t.seasons[count - 1] && of(t.seasons[count - 1]) === of(t.seasons[count - 2]))) count--;
  const end = seasons[seasons.length - 1], rest = seasons.length - count;
  return { count, label: (i) => (i < count - 1 || rest === 0 ? String(seasons[i]) : `${seasons[i]} ${rest === 1 ? "and" : "to"} ${end}`) };
}

function Runway({ fo, team }: { fo: FoProps; team: FoTeam }) {
  const { page, f, values, si } = fo;
  const [linePick, setLine] = useState<Line>("room");
  const H = 400;
  const [ref, W] = usePlotSize(H);
  const frank = values && page.teams.some((t) => anyOf(t.seasons, (b) => b.value));
  const line: Line = linePick === "value" && !frank ? "room" : linePick;
  const of = (b: FoSeason | undefined) => (b ? b[line] : null) ?? null;
  const label = line === "room" ? "Cap Room" : line === "used" ? "Payroll" : page.valuesHead;
  const { count, label: seasonLabel } = runwaySeasons(page.teams, page.seasons, of);
  const every = page.teams.flatMap((t) => t.seasons.map((b) => of(b) ?? 0));
  const top = Math.max(page.cap, ...every), low = Math.min(0, ...every);
  const x = (j: number) => 60 + ((W - 60 - 64) * j) / Math.max(1, count - 1), y = (v: number) => 24 + ((H - 62) * (top - v)) / (top - low);
  const ticks = low < 0 || top > page.cap ? Array.from({ length: 5 }, (_, i) => low + ((top - low) * i) / 4) : [0, 1, 2, 3, 4].map((i) => (page.cap * i) / 4);
  const at = Math.min(si, count - 1);
  const longest = Math.max(0, ...page.teams.map((t) => t.longestDeal ?? 0));
  const pick = (id: string) => fo.setRoute({ team: id });
  const drawn = [...page.teams].sort((a, b) => Number(a === team) - Number(b === team));
  const items: { key: Line; label: string }[] = [{ key: "room", label: "Cap Room" }, { key: "used", label: "Payroll" }, ...(frank ? [{ key: "value" as const, label: page.valuesHead }] : [])];
  return (
    <Card>
      <CardHead title={`${seasonsWord(page.seasons.length)} Runway`} info={<><span>One line a team, the team you pick in green. The list ranks them for {page.seasons[si]}.</span>{longest > 0 && <span>No team has a deal past {longest}.</span>}<span>Click a team to open its sheet.</span></>} />
      <ToolRow><Segmented items={items} active={line} onChange={setLine} label="What the lines show" /><TeamSelect page={page} value={team.franchiseId} onPick={pick} />{team.longestDeal != null && <span className="text-[12px] text-muted-foreground">Longest deal {team.longestDeal}</span>}</ToolRow>
      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_250px]">
        <div className="px-5 py-3.5 lg:border-r lg:border-border">
          <div ref={ref} className="relative" style={{ height: H }}>
            <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label} by team over ${countWord(page.seasons.length).toLowerCase()} seasons`} className="absolute inset-0 tabular-nums">
              {ticks.map((v) => <g key={v}><line x1={60} x2={W - 20} y1={y(v)} y2={y(v)} className="stroke-[#E6EAEF] dark:stroke-border" /><text x={52} y={y(v) + 4} textAnchor="end" className={SMALL}>{f.usd0(v)}</text></g>)}
              {Array.from({ length: count }, (_, j) => <text key={j} x={x(j)} y={H - 6} textAnchor="middle" className={j === at ? STRONG : SMALL}>{seasonLabel(j)}</text>)}
              {drawn.map((t) => {
                const on = t === team;
                const pts = t.seasons.slice(0, count).flatMap((b, j) => { const v = of(b); return v == null ? [] : [{ j, v }]; });
                const falls = pts.length > 1 && pts[0].v > pts[pts.length - 1].v;
                const path = pts.map((p) => `${x(p.j)},${y(p.v)}`).join(" ");
                return (
                  <g key={t.franchiseId} onClick={() => pick(t.franchiseId)} className="cursor-pointer" data-testid="fo-runway-line">
                    <title>{t.name}</title>
                    <polyline points={path} fill="none" stroke="transparent" strokeWidth={12} />
                    <polyline points={path} fill="none" strokeWidth={on ? 3.5 : 1.75} className={on ? "stroke-primary" : "stroke-[#B4BECB] dark:stroke-[#5B7090]"} />
                    {pts.map((p) => <circle key={p.j} cx={x(p.j)} cy={y(p.v)} r={on ? 6 : 4} strokeWidth={2} className={cn("stroke-background", on ? "fill-primary" : "fill-[#B4BECB] dark:fill-[#5B7090]")} />)}
                    {on && pts.map((p) => { const first = p.j === 0, end = p.j === count - 1; return <text key={p.j} x={x(p.j) + (first ? 12 : end ? -12 : 0)} y={y(p.v) + (first || end ? (falls ? -11 : 18) : -12)} textAnchor={first ? "start" : end ? "end" : "middle"} strokeWidth={4} paintOrder="stroke" className={cn(STRONG, "stroke-background")}>{f.usd0(p.v)}</text>; })}
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
        <div data-testid="fo-runway-list">
          {sortRows(page.teams, (t) => of(t.seasons[si]), -1).map((t) => {
            const on = t === team;
            return <button key={t.franchiseId} type="button" data-no-touch-target aria-pressed={on} onClick={() => pick(t.franchiseId)} data-testid={`fo-runway-${t.franchiseId}`} className={cn("flex w-full items-center justify-between gap-2 border-b border-border/70 px-3.5 py-[8px] text-left text-[13px]", FOCUS, on && "bg-primary/10 shadow-[inset_3px_0_hsl(var(--primary))]")}><span className={cn("font-semibold", NAME_GREEN)}>{t.name}</span><b className="font-semibold tabular-nums">{f.usd0(of(t.seasons[si]))}</b></button>;
          })}
        </div>
      </div>
    </Card>
  );
}

// ── The team sheet ───────────────────────────────────────────────────────────

interface Piece { key: string; v: number; name: string; short: string; tone: string; line: string | null; player?: boolean }

function TeamSheet({ fo, team }: { fo: FoProps; team: FoTeam }) {
  const { page, f, values, si } = fo;
  const H = 380;
  const [ref, W] = usePlotSize(H);
  const season = page.seasons[si], books = team.seasons[si];
  const slots = (team.slots[si] ?? []).filter((s) => s.count != null).map((s) => `${s.label}: ${s.left} of ${s.count} open`).join(" · ");
  // Frank has no figure for some seasons: a block there is only a salary, never one that costs too much.
  const known = values && anyOf(team.contracts, (c) => c.seasons[si]?.value);
  const paid: Piece[] = team.contracts.flatMap((c) => {
    const cell = c.seasons[si], hit = cell?.hit ?? 0;
    if (!(hit > 0)) return [];
    const worth = known && cell?.value != null && cell.value >= hit;
    return [{ key: c.playerId, player: true, v: hit, name: c.name, short: lastName(c.name), tone: worth ? "bg-primary text-white" : `${NAVY_FILL} text-white`, line: `${values && cell?.value != null ? `Projected ${f.fv(cell.value)}, t` : "T"}hrough ${c.finalSeason}` }];
  });
  const charges: Piece[] = team.charges.flatMap((c, i) => (c.bySeason[si] > 0 ? [{ key: `${c.kind}-${i}`, v: c.bySeason[si], name: c.name ?? c.label, short: c.name ? lastName(c.name) : c.label, tone: `${RED_FILL} text-white`, line: c.label }] : []));
  const room: Piece[] = books && books.room > 0 ? [{ key: "room", v: books.room, name: "Cap Room", short: "Cap Room", tone: "border border-dashed border-[color:var(--brand-faint)] bg-background text-[color:var(--brand-ink)] dark:text-primary", line: null }] : [];
  const pieces = sortRows([...paid, ...charges, ...room], (p) => p.v, -1);
  const boxes = treemap(pieces.map((p) => p.v), { x: 0, y: 0, w: W, h: H });
  /** The name a block has room for: all of it, the last name, or none. */
  const nameFor = (p: Piece, i: number) => { const b = boxes[i], n = b.w < p.name.length * 7.4 + 18 ? p.short : p.name; return b.w >= n.length * 6.6 + 8 && b.h >= 20 ? n : null; };
  const small = pieces.filter((p, i) => !nameFor(p, i));
  const kinds = [...new Set(team.charges.filter((c) => c.bySeason[si] > 0).map((c) => c.label))];
  return (
    <Card>
      <CardHead title={`Team Sheet: ${team.name}`} right={<span className="[&_select]:text-foreground"><TeamSelect page={page} value={team.franchiseId} onPick={(id) => fo.setRoute({ team: id })} /></span>}
        info={<><span>The whole box is the {f.usd(books?.capTotal ?? page.cap)} cap. Each block is a player, as big as his salary, and the open block is cap room.</span><span>A player who counts $0 has no block. Team View and Every Contract list every deal with its cut cost.</span></>} />
      <ToolRow>
        <Segmented items={page.seasons.map((s) => ({ key: String(s), label: String(s) }))} active={String(season)} onChange={(k) => fo.setRoute({ season: Number(k) })} label="Season" />
        <span className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-foreground"><WorthKey worth={known} dead={kinds.length === 0 ? null : kinds.length > 1 ? "Dead and Retained" : kinds[0]} /></span>
        {slots && <span className="text-[12px] text-muted-foreground">{slots}</span>}
      </ToolRow>
      <div className="px-5 py-3.5" data-testid="fo-team-sheet">
        <div ref={ref} className="relative" style={{ height: H }}>
          {pieces.map((p, i) => {
            const b = boxes[i], name = nameFor(p, i);
            const say = `${p.name}, ${f.usd(p.v)}${p.line ? `, ${p.line}` : ""}`;
            return (
              <span key={p.key} title={say} style={{ left: b.x, top: b.y, width: b.w, height: b.h }} className={cn("absolute flex flex-col gap-[3px] overflow-hidden border border-background px-[9px] py-[7px] text-[12px] leading-[1.2]", b.w < 60 && "px-1", b.h < 40 && "py-0.5", p.tone)}>
                {name ? <b className="whitespace-nowrap font-semibold">{name}</b> : <span className="sr-only">{say}</span>}
                {b.h >= 44 && b.w >= 34 && <b className="font-display font-normal leading-none" style={{ fontSize: Math.min(34, Math.max(16, Math.sqrt(b.w * b.h) / 6)) }}>{f.usd(p.v)}</b>}
                {p.line && b.h >= 74 && b.w >= p.line.length * 6 + 18 && <span className="whitespace-nowrap text-[11.5px]">{p.line}</span>}
              </span>
            );
          })}
        </div>
        {small.length > 0 && <p className="m-0 pt-2.5 text-[12.5px] leading-normal text-muted-foreground"><b className="font-semibold text-foreground">Smaller Blocks</b> {small.map((p, i) => <span key={p.key}>{i > 0 && ", "}<span className="whitespace-nowrap">{p.player ? <Pn id={p.key} name={p.name} /> : p.name} {f.usd(p.v)}</span></span>)}</p>}
        {team.contracts.filter((c) => isHeld(c) && c.note).map((c) => <p key={c.playerId} className="m-0 pt-2.5 text-[12.5px] text-muted-foreground"><Pn id={c.playerId} name={c.name} /> {c.note}</p>)}
        {team.contracts.length === 0 && team.charges.length === 0 && <p className="m-0 pt-2.5 text-[12.5px] text-muted-foreground">No contracts on the books.</p>}
      </div>
    </Card>
  );
}
