/**
 * Pick My Keepers and Team View in the navy frame. The roster is a Value Ladder: every player on one
 * page as a bar to scale, a navy line where the league's keeper count runs out, the seasons after as small columns, and
 * today's Keep buttons. The Keeper Statement sits beside Where the Team Stands on the Open Sheet. Team View leads with
 * one team's header: its picture and name, a menu and arrows to the next, and its five figures, which follow a what-if.
 * The what-if, the save and its rules are ../KeeperTeamView's own (useDesk); nothing is worked out here.
 */
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { KfoPlayer, KfoRosterRow, KfoTeam } from "@shared/hosted/foKeeperTypes";
import { keepLook } from "@shared/hosted/foKeeper";
import { KEEPER_DEADLINE_TIME } from "@shared/hosted/keeperCost";
import { teamInitials } from "@shared/hosted/membersRows";
import { LeagueFrameProvider, Segmented } from "../../../leagueFrame";
import { Card, CardHead } from "../../../DesktopShell";
import { Avatar, FOCUS } from "../../../AppShell";
import { AMBER, NAME_GREEN, Sub, nextSort, type SortState } from "../../foParts";
import { KPn, Strip, share, toneCls } from "../../kdParts";
import { RankBy } from "../../RankBy";
import { mineFirst } from "../../sortRows";
import { Actions, ChangeLine, KeepButton, NO_TEAM_NOTE, SERVER_ORDER, SaveNotice, othersOf, seasonSort, sectionTitle, useDesk, type Desk } from "../KeeperTeamView";
import { kfoMarks, playerLineFor, type GCol } from "../kfoProps";
import { over0 } from "@shared/hosted/foKeeperCharts";
import { teamFigures } from "./deskModel";
import { BG, DeskBar, DeskGrid, TeamSelect, type DeskProps } from "./deskParts";
import type { FrontCard } from "./KeeperDesk";

// ── The roster ───────────────────────────────────────────────────────────────

interface Row { r: KfoRosterRow; p: KfoPlayer }

function Ladder({ fo, d, base }: { fo: DeskProps; d: Desk; base: KfoTeam }) {
  const { page, f, rk } = fo;
  const { shape } = page;
  const { view } = d;
  const free = shape.cost === "none", readOnly = shape.locked;
  // The most Frank $ first (the most surplus where keeping costs something), so the line falls under the best the count can hold.
  const lead: SortState<string> = !shape.values ? SERVER_ORDER : { key: free ? "v0" : "s0", dir: -1 };
  const [sort, setSort] = useState<SortState<string>>(lead);
  const byId = new Map(page.players.filter((p) => p.franchiseId === base.franchiseId).map((p) => [p.playerId, p] as const));
  const rows = view.roster.flatMap((r): Row[] => { const p = byId.get(r.playerId); return p ? [{ r, p }] : []; });
  const max = Math.max(1, ...page.players.flatMap((p) => p.seasons.map((s) => over0(s.value))));
  const look = (id: string) => keepLook(view, id, d.keep.has(id));
  const fill = (id: string) => (d.keep.has(id) ? BG.green : BG.grey);
  const S = page.seasons;
  const cols: GCol<Row>[] = [
    { k: "name", label: "Player", w: "", l: true, sv: ({ p }) => p.name, cell: ({ r, p }) => <span data-testid={`fo-roster-${r.playerId}`}><KPn id={p.playerId} name={p.name} marks={kfoMarks(p)} /><Sub team={p.mlbTeam}>{playerLineFor(fo, p, r.line, r.spot)}</Sub></span> },
    ...(!free ? [{ k: "sal", label: shape.cost === "salary" ? `${shape.locked ? page.season : page.baseSeason} Salary` : "Drafted", w: "", ...(shape.cost === "salary" ? { sv: ({ p }: Row) => p.nowAmount } : {}), cell: ({ p }: Row) => (shape.cost === "salary" ? f.usd(p.nowAmount) : p.now ?? "-") }] : []),
    ...(shape.earned ? [{ k: "earned", label: free ? "Earned" : `${page.baseSeason} Earned`, w: "", sv: ({ p }: Row) => p.earned, cell: ({ p }: Row) => f.fv(p.earned) }] : []),
    ...(rk.opt ? [{ k: "rank", label: rk.head, w: "", sv: ({ p }: Row) => rk.sv(p.playerId), cell: ({ p }: Row) => rk.show(p.playerId) }] : []),
    ...(shape.values ? [{ k: "v0", label: `${page.season} Proj $, to Scale`, w: "", l: true, sv: ({ r }: Row) => r.value, cell: ({ r }: Row) => (
      <span className="flex min-w-[170px] items-center gap-2 pr-14"><i aria-hidden className={cn("block h-5 min-w-[3px] rounded-[3px]", fill(r.playerId))} style={{ width: `${share(over0(r.value), max)}%` }} /><b className="-mr-14 font-semibold tabular-nums">{f.fv(r.value)}</b></span>
    ) }] : []),
    ...(!free && shape.values ? [{ k: "s0", label: "Surplus", w: "", sv: ({ r }: Row) => r.surplus, cell: ({ r }: Row) => <span className={cn("font-semibold", toneCls(r.surplus))}>{f.sur(r.surplus)}</span> }] : []),
    ...(shape.values && S.length > 1 ? [{ k: "later", label: `${S[0]} to ${S[S.length - 1]}`, w: "", l: true, sv: ({ p }: Row) => p.total, cell: ({ r, p }: Row) => (
      <span className="flex h-7 w-[112px] items-end gap-[3px]" title={p.seasons.map((s) => `${s.season} ${f.fv(s.value)}`).join(", ")}>{p.seasons.map((s) => <i key={s.season} aria-hidden className={cn("block flex-1 rounded-t-[2px]", fill(r.playerId))} style={{ height: `${Math.max(1, (over0(s.value) / max) * 28)}px` }} />)}</span>
    ) }] : []),
    ...(free ? [{ k: "cost", label: "Cost", w: "", cell: ({ r }: Row) => <span className="text-muted-foreground">{r.cannotKeep ? "Out" : r.blocks[0]?.label ?? "Free"}</span> }]
      : S.map((season, k): GCol<Row> => ({ k: `b${k}`, label: String(season), w: "", g: "Cost to Keep", sep: k === 0, sv: ({ p }) => seasonSort(p, k, false), cell: ({ r }) => { const b = r.blocks[k]; return b ? <span className={b.kind === "out" ? "text-muted-foreground" : k === 0 ? "font-semibold" : undefined}>{b.label}</span> : null; } }))),
    { k: "act", label: readOnly ? "Kept" : "Keep", w: "", sv: ({ r }) => (d.keep.has(r.playerId) ? 1 : 0), cell: ({ r }) => <KeepButton row={r} d={d} readOnly={readOnly} /> },
  ];
  const line = sort.key === lead.key && sort.dir === lead.dir && !!lead.key && rows.length > shape.count ? shape.count - 1 : -1;
  const tint = { kept: "bg-primary/10", suggested: "bg-primary/[0.05]", picked: "bg-primary/[0.05]", open: "" };
  return (<>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-border px-5 py-2 empty:hidden">
      <RankBy metrics={page.metrics} rk={rk} />
      {view.saveNote && <span className="text-[12px] text-muted-foreground" data-testid="fo-keep-note">{view.saveNote}</span>}
    </div>
    <DeskGrid cols={cols} rows={rows} rowKey={({ r }) => r.playerId} sort={sort} onSort={(k) => setSort(nextSort(sort, k))} tight={!free} loose={["act", "cost"]} grow="v0" className="[&_td.bg-muted\/60]:bg-transparent"
      rowCls={({ r }, i) => cn(tint[look(r.playerId)], i === line && "[&>td]:border-b-2 [&>td]:border-b-secondary dark:[&>td]:border-b-muted-foreground")} />
  </>);
}

/** The deadline, the count saved and the buttons, over the roster. */
function LadderBar({ fo, d, title }: { fo: DeskProps; d: Desk; /** Team View names the roster in its card's own head. */ title?: ReactNode }) {
  const { deadline, shape } = fo.page, saved = d.view.savedChip;
  if (shape.locked && !title) return null;
  return (
    <DeskBar tinted title={title}>
      {deadline.day && !shape.locked && <span className="text-[12px] text-muted-foreground" data-testid="fo-keep-deadline"><b className="font-semibold text-foreground">Keeper Deadline</b> {deadline.day}, {KEEPER_DEADLINE_TIME}{deadline.away && deadline.open && <> · <span className={cn("font-semibold", NAME_GREEN)}>{deadline.away}</span></>}</span>}
      {!shape.locked && saved && <b className={cn("text-[12px] font-semibold", saved.tone === "amber" ? AMBER : NAME_GREEN)} data-testid="fo-keep-saved">{saved.text}</b>}
      <Actions fo={fo} d={d} />
    </DeskBar>
  );
}

const ladderInfo = (fo: DeskProps, d: Desk): ReactNode => {
  const { shape, copy, season } = fo.page;
  return (<>
    {shape.values && <span>Each bar is a player's Proj $ for {season}, on one scale for the whole league. The navy line falls after the best {shape.count}, the most a team may keep.</span>}
    {!shape.locked && <span>Keep a player or throw him back. The statement and the dots move with every change, and nothing is saved until Save Keepers is pressed.</span>}
    <span>{d.view.foot}</span>{shape.values && <span>{copy.values}</span>}
  </>);
};

// ── The statement and where the team stands ──────────────────────────────────

/** The change line's color on the navy head. */
const ON_NAVY = { good: "text-[color:var(--brand-on-navy)] dark:text-[color:var(--brand-on-navy)]", warn: "text-[#F5C26B] dark:text-[#F5C26B]", bad: "text-[#FFB4AE]", muted: "text-[#D3DBE8]" };

function Statement({ fo, d, base }: { fo: DeskProps; d: Desk; base: KfoTeam }) {
  const { page } = fo;
  const { view } = d;
  const [first, ...rest] = view.statusLine.split(" · ");
  return (
    <div className="min-w-0" data-testid="fo-statement" aria-busy={d.busy || undefined}><Card className="text-[13px]">
      <CardHead title={`${base.name}: Keeper Statement`} info={<><span>Under a number is where the team ranks in the league that season. After a what-if, the change from the keepers shown first takes its place.</span><span>Later seasons count the same keepers again{page.shape.cost === "none" ? "" : ", each at that season's cost"}.</span></>} right={<ChangeLine d={d} className={cn("text-[12px]", ON_NAVY[d.saved ? "good" : view.changeTone])} />} />
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-b border-border px-5 py-2.5 text-muted-foreground">
        <span className={cn("font-semibold", first === "Declared" ? NAME_GREEN : "text-foreground")}>{first}</span>{rest.map((x) => <span key={x}>{x}</span>)}<b className="font-semibold text-foreground">{view.countLine}</b>
        {view.problem && <b className="font-semibold text-destructive">{view.problem}</b>}
      </div>
      <DeskGrid rows={view.statement} rowKey={(l) => l.key} rowCls={(l) => (l.tot ? "font-semibold bg-muted/60" : "")} least={120}
        cols={[{ k: "label", label: view.statementHead ?? "If Today's Keepers Stay", w: "", l: true, cell: (l) => <span className={l.b ? "font-semibold" : undefined} data-testid={`fo-stmt-${l.key}`}>{l.label}</span> },
          ...page.seasons.map((s, i) => ({ k: String(s), label: String(s), w: "", cell: (l: (typeof view.statement)[number]) => { const c = l.cells[i]; return c ? <><span className={cn(l.b && "font-semibold", c.mainTone === "up" ? "font-semibold text-success" : c.mainTone === "down" ? "font-semibold text-destructive" : undefined)}>{c.main}</span>{c.sub && <Sub tone={c.tone}>{c.sub}</Sub>}</> : null; } }))]} />
    </Card></div>
  );
}

const ROW = "flex items-baseline justify-between gap-3 border-b border-border/70 py-2.5";

function Stands({ fo, d, base }: { fo: DeskProps; d: Desk; base: KfoTeam }) {
  const { page, si } = fo;
  const strips = d.view.strips[si] ?? [];
  const others = (key: string) => othersOf(fo, d, base.franchiseId, key);
  const count = strips.find((s) => s.key === "n");
  const rest = count ? others("n") ?? count.dots.filter((x) => x.mark === "team" || x.mark === "two").map((x) => x.at) : [];
  const same = rest.length > 0 && rest.every((n) => n === rest[0]);
  return (
    <LeagueFrameProvider value="open">
      <div data-testid="fo-stands"><Card className="text-[13px]">
        <CardHead title={`Where ${base.abbr} Stands`} info={<span>Each dot is a team at its real total. The green dot is {base.abbr}; a dashed ring marks where it stood before the what-if.</span>} />
        <div className="border-b border-border/70 py-2.5"><Segmented items={page.seasons.map((s) => ({ key: String(s), label: String(s) }))} active={String(page.seasons[si])} onChange={(k) => fo.setPlace({ season: Number(k) })} label="Season" /></div>
        {strips.filter((s) => s.key !== "n").map((s) => <Strip key={s.key} s={s} others={others(s.key)} />)}
        {count && <div className={ROW} data-testid="fo-strip-n"><span className="font-semibold">Keepers</span><span className="text-right text-muted-foreground"><b className="font-semibold text-foreground">{count.value}</b> of {page.shape.count}{rest.length > 0 && (same ? `, every other team keeps ${rest[0]}` : `, other teams keep ${Math.min(...rest)} to ${Math.max(...rest)}`)}</span></div>}
      </Card></div>
    </LeagueFrameProvider>
  );
}

/** The league's keeper rules across the page's foot, two to a row. */
const Rules = ({ fo }: { fo: DeskProps }) => (
  <Card className="text-[13px]">
    <CardHead title="Keeper Rules" />
    <div className="grid grid-cols-2 gap-x-10 px-5 pb-1.5">{fo.page.rules.map((r) => <div key={r.k} className={ROW} data-testid="fo-rule"><span className="text-muted-foreground">{r.k}</span><span className="text-right font-semibold">{r.v}</span></div>)}</div>
  </Card>
);

function StatementRow({ fo, d, base }: { fo: DeskProps; d: Desk; base: KfoTeam }) {
  return <div className="grid grid-cols-[minmax(0,1fr)_360px] items-start gap-4"><Statement fo={fo} d={d} base={base} /><Stands fo={fo} d={d} base={base} /></div>;
}

/** Nothing saved yet: the notice and its Save button, over everything the save covers. */
const NoticeOver = ({ d }: { d: Desk }) => (d.view.notice ? <div className="-mt-2 mb-4"><SaveNotice d={d} /></div> : null);

// ── Pick My Keepers ──────────────────────────────────────────────────────────

function MyDesk({ fo, base, card }: { fo: DeskProps; base: KfoTeam; card: FrontCard }) {
  const d = useDesk(fo, base, fo.page.views[base.franchiseId]);
  return (
    <div data-testid="fo-mine">
      <NoticeOver d={d} />
      <div data-testid="fo-pick-keepers">{card({ info: ladderInfo(fo, d), children: <><LadderBar fo={fo} d={d} title={sectionTitle(d.view, fo.page.shape.locked)} /><Ladder fo={fo} d={d} base={base} /></> })}</div>
      <StatementRow fo={fo} d={d} base={base} />
      <Rules fo={fo} />
    </div>
  );
}

export function PickMyKeepersDesk({ fo, card }: { fo: DeskProps; card: FrontCard }) {
  const team = fo.page.teams.find((t) => t.franchiseId === fo.page.myFranchiseId);
  if (!team) return card({ children: <div className="px-5 py-4 text-muted-foreground" data-testid="fo-mine">{NO_TEAM_NOTE}</div> });
  return <MyDesk key={team.franchiseId} fo={fo} base={team} card={card} />;
}

// ── Team View ────────────────────────────────────────────────────────────────

/** One team's desk. `onTeam` hands its row, a what-if's answer included, up to the header, which outlives the desk. */
function TheirDesk({ fo, base, onTeam }: { fo: DeskProps; base: KfoTeam; onTeam: (t: KfoTeam) => void }) {
  const d = useDesk(fo, base, fo.page.views[base.franchiseId]);
  const { team } = d;
  useEffect(() => { onTeam(team); }, [team, onTeam]);
  return (<>
    <NoticeOver d={d} />
    <StatementRow fo={fo} d={d} base={base} />
    <div data-testid="fo-pick-keepers"><Card className="text-[13px]">
      <CardHead title={sectionTitle(d.view, fo.page.shape.locked)} info={ladderInfo(fo, d)} />
      <LadderBar fo={fo} d={d} /><Ladder fo={fo} d={d} base={base} />
    </Card></div>
    <Rules fo={fo} />
  </>);
}

export function TeamViewDesk({ fo, card }: { fo: DeskProps; card: FrontCard }) {
  const { page, f } = fo;
  const base = page.teams.find((t) => t.franchiseId === fo.teamId) ?? page.teams[0];
  const [live, setLive] = useState<KfoTeam>(base);
  const team = live.franchiseId === base.franchiseId ? live : base;
  const order = mineFirst(page.teams), at = order.findIndex((t) => t.franchiseId === base.franchiseId);
  const go = (id: string) => fo.setPlace({ team: id });
  const arrow = (by: 1 | -1) => {
    const to = order[(at + by + order.length) % order.length];
    return <button type="button" data-no-touch-target="" onClick={() => go(to.franchiseId)} aria-label={`${by > 0 ? "Next" : "Previous"} team, ${to.name}`} className={`inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background text-[16px] font-bold hover:bg-muted ${FOCUS}`}>{by > 0 ? "›" : "‹"}</button>;
  };
  const figures = teamFigures(page, team, f);
  return (
    <div data-testid="fo-team">
      {card({ children: (
        <div className="flex items-center gap-x-8 gap-y-3 px-5 py-4" data-testid="fo-team-head">
          <div className="flex shrink-0 items-center gap-3.5">
            <Avatar text={teamInitials(base.name)} src={fo.logoOf(base.franchiseId)} size={56} teamId={base.franchiseId} />
            <div className="min-w-0 max-w-[260px]">
              <div className="font-display text-[28px] leading-none text-secondary dark:text-foreground">{base.name}</div>
              <div className="mt-2 flex items-center gap-1.5"><TeamSelect teams={order} value={base.franchiseId} onPick={go} label="Team" />{arrow(-1)}{arrow(1)}</div>
            </div>
          </div>
          <div className="grid min-w-0 flex-1 gap-x-4" style={{ gridTemplateColumns: `repeat(${figures.length},minmax(0,1fr))` }}>
            {figures.map((x) => <div key={x.key} data-testid={`fo-team-fig-${x.key}`}><div className="font-display text-[28px] leading-none text-secondary dark:text-foreground">{x.value}</div><div className="mt-1 text-[13px] font-semibold">{x.label}</div>{x.sub && <div className="text-[12px] text-muted-foreground">{x.sub}</div>}</div>)}
          </div>
        </div>
      ) })}
      <TheirDesk key={base.franchiseId} fo={fo} base={base} onTeam={setLive} />
    </div>
  );
}
