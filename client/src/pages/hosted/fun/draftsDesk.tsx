/**
 * League History's Drafts view on the desktop. Draft Strip: every draft across the top, so the
 * board has the full width. Card Board: every team across, no sideways scroll. Picks: a table, a box per round or a box
 * per position, on a toggle. Teams: the teams at the side, then the
 * open team's hitters and pitchers. The phone is ./DraftsView, the pieces both use ./draftParts.
 */
import { useMemo, useState } from "react";
import { BOARD_COLORS, finishedBoardView, highlightOptions, leagueBoardView, litUnder, readBoardColor, saveBoardColor, type BoardColor, type BoardHighlight } from "@/components/draft/room/leagueBoardView";
import { draftFacts, draftPickLabel, draftPicksByPosition, draftPicksByRound, draftPicksBySide, draftTeamPicks, draftTitle, type DraftHistoryDetail, type DraftHistoryPick, type DraftHistoryRow, type DraftPickGroup } from "@shared/hosted/draftHistory";
import { FOCUS, LoadError } from "./AppShell";
import { Card, CardHead, DeskTable, ViewTabs } from "./DesktopShell";
import { boardStateOf, Choose, draftViewsOf, exportDraft, field, fmtDay, numberOf, Player, priceOf, usePickFilter, VIEW_LABEL } from "./draftParts";
import { DraftCards } from "./DraftCards";
import { DeskLink, DeskSelect, DeskTeam, HeadButton, ShowAllRow, useShowAll, type TeamLogo } from "./historyDesk";
import { useDraftHistoryDetail } from "./historyQueries";
import type { HistoryRoute } from "./historyRoute";
import { FrameBand, MY_ROW, Segmented } from "./leagueFrame";
import { draftDetailKey, useIntent } from "./prefetch";
import { CardRowsSkeleton } from "./Skeletons";
import type { SetHistoryRoute } from "./useHistoryRoute";

interface PartProps { d: DraftHistoryDetail; me: number; flogo: TeamLogo }

/** Drafts side by side before the strip starts a second line. */
const STRIP_COLS = 8;
const BOARD_ROUNDS = 8;
const TABLE_PICKS = 20;
const ROUND_BOXES = 6;
const POSITION_ROWS = 8;

const day = (iso: string) => fmtDay(iso).replace(/, \d{4}$/, "");
const lengthOf = (x: DraftHistoryRow) => (x.auction || !x.rounds ? `${x.picks} ${x.picks === 1 ? "Pick" : "Picks"}` : `${x.rounds} ${x.rounds === 1 ? "Round" : "Rounds"}`);

// ── Draft Strip ─────────────────────────────────────────────────────────────

function DraftStrip({ leagueId, drafts, row, d, setRoute }: { leagueId: string; drafts: readonly DraftHistoryRow[]; row: DraftHistoryRow; d: DraftHistoryDetail | undefined; setRoute: SetHistoryRoute }) {
  const intent = useIntent();
  return (
    <Card>
      <CardHead title="Drafts" right={d && <HeadButton onClick={() => exportDraft(d)}>Export CSV</HeadButton>} />
      <div className="grid gap-px bg-border/70" style={{ gridTemplateColumns: `repeat(${Math.min(STRIP_COLS, drafts.length)}, minmax(0, 1fr))` }}>
        {drafts.map((x) => {
          const on = x === row;
          return (
            <button key={x.id} type="button" aria-current={on || undefined} onClick={() => setRoute({ draft: x.id })} {...intent(draftDetailKey(leagueId, x.id))}
              className={`bg-background text-center ${FOCUS}`}>
              <span className={`flex h-full flex-col items-center justify-center gap-1.5 px-1 py-3 text-[12px] leading-tight text-muted-foreground ${on ? "bg-primary/10 shadow-[inset_0_-3px_0_hsl(var(--primary))]" : "hover:bg-muted/60"}`}>
                <b className="font-display text-[21px] font-normal leading-none text-secondary dark:text-foreground">{x.season}</b>
                <span className="text-[13px] font-semibold text-foreground">{x.name}</span>
                <span>{lengthOf(x)}{x.at ? `, ${day(x.at)}` : ""}</span>
              </span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

// ── Card Board ──────────────────────────────────────────────────────────────

function Board({ d, me, order }: PartProps & { order: number[] }) {
  const [color, setColor] = useState<BoardColor>(readBoardColor);
  const [highlight, setHighlight] = useState<BoardHighlight>("all");
  const state = useMemo(() => boardStateOf(d, order, me), [d, order, me]);
  const view = useMemo(() => finishedBoardView(leagueBoardView(state)), [state]);
  const s = useShowAll(view.rounds, BOARD_ROUNDS);
  return (
    <Card>
      <CardHead title="Board" right={
        <>
          <DeskSelect label="Highlight" showLabel value={highlight} onChange={(v) => setHighlight(v as BoardHighlight)} items={highlightOptions(state).map((o) => [o.key, o.label] as const)} />
          <span className="inline-flex items-center gap-2 text-[12.5px]">Cell Color<Segmented label="Cell Color" items={[...BOARD_COLORS]} active={color} onChange={(c) => { setColor(c); saveBoardColor(c); }} /></span>
        </>
      } />
      <DraftCards d={d} order={order} view={view} rounds={s.shown} color={color} lit={(owner) => litUnder(highlight, state.config.userTeams, owner)} />
      <ShowAllRow s={s} n={BOARD_ROUNDS} total={view.rounds.length} unit="rounds" />
    </Card>
  );
}

// ── Picks ───────────────────────────────────────────────────────────────────

export type PickLayout = "table" | "rounds" | "pos";
const PICK_LAYOUTS: { key: PickLayout; label: string }[] = [{ key: "table", label: "Pick Table" }, { key: "rounds", label: "Round Boxes" }, { key: "pos", label: "By Position" }];

function PickTable({ d, me, flogo, rows }: PartProps & { rows: DraftHistoryPick[] }) {
  const s = useShowAll(rows, TABLE_PICKS);
  const auction = d.draft.auction;
  const team = (p: DraftHistoryPick) => {
    const t = d.teams[p.team];
    return <span className="inline-flex items-center gap-1.5"><DeskTeam id={t.franchiseId} name={t.name} flogo={flogo} size={22} me={p.team === me} />{p.from != null && <span className="text-muted-foreground">(from {d.teams[p.from].name})</span>}</span>;
  };
  return (
    <>
      <DeskTable titleCaseHeads
        cols={[{ key: "pick", label: auction ? "Order" : "Pick", width: "90px" }, ...(auction ? [] : [{ key: "overall", label: "Overall", align: "r" as const, width: "90px" }]), { key: "player", label: "Player" }, { key: "team", label: "Team" }, ...(auction ? [{ key: "cost", label: "Cost", align: "r" as const, width: "110px" }] : [])]}
        rows={s.shown.map((p) => ({ key: String(p.overall), className: `[&>td]:!py-[7px] ${p.team === me ? MY_ROW : ""}`, cells: { pick: <b className="tabular-nums">{draftPickLabel(p)}</b>, overall: p.overall, player: <Player p={p} />, team: team(p), cost: <b>{priceOf(p)}</b> } }))} />
      <ShowAllRow s={s} n={TABLE_PICKS} total={rows.length} unit="picks" />
    </>
  );
}

function PickBox({ d, me, g, limit, count }: Pick<PartProps, "d" | "me"> & { g: DraftPickGroup; limit?: number; /** "18 taken" beside the label. */ count?: boolean }) {
  const s = useShowAll(g.picks, limit ?? g.picks.length);
  const row = "grid grid-cols-[38px_minmax(0,1fr)_auto] items-center gap-1.5 border-t border-border/60 px-3 py-[5px] text-[12px]";
  return (
    <div className="overflow-hidden rounded-[8px] border border-border">
      <div className="flex items-center justify-between bg-muted/60 px-3 py-[7px] text-[12px] font-semibold text-secondary dark:text-foreground"><span>{g.label}</span>{count && <span className="font-normal text-muted-foreground">{g.picks.length} taken</span>}</div>
      {s.shown.map((p) => (
        <div key={p.overall} className={`${row} ${p.team === me ? "bg-primary/10" : ""}`}>
          <b className="tabular-nums text-muted-foreground">{numberOf(d, p)}</b><Player p={p} wrap /><span className="max-w-[120px] text-right text-muted-foreground [overflow-wrap:anywhere]">{d.teams[p.team].name}</span>
        </div>
      ))}
      {s.more && <div className="border-t border-border/60 px-3 py-[7px] text-[12px]"><DeskLink onClick={s.toggle}>{s.all ? `Show ${limit}` : `All ${g.picks.length}`}</DeskLink></div>}
    </div>
  );
}

const BOXES = "grid items-start gap-3 px-5 py-4 md:grid-cols-2 xl:grid-cols-3";

function RoundBoxes({ d, me, rows }: PartProps & { rows: DraftHistoryPick[] }) {
  const groups = draftPicksByRound(d, rows);
  const s = useShowAll(groups, ROUND_BOXES);
  return <><div className={BOXES}>{s.shown.map((g) => <PickBox key={g.key} d={d} me={me} g={g} />)}</div><ShowAllRow s={s} n={ROUND_BOXES} total={groups.length} unit={d.draft.auction ? "groups" : "rounds"} /></>;
}

function Picks({ d, me, flogo, layout, setLayout }: PartProps & { layout: PickLayout; setLayout: (l: PickLayout) => void }) {
  const f = usePickFilter(d);
  const p = { d, me, flogo, rows: f.rows };
  return (
    <Card>
      <CardHead title="Picks" right={<Segmented label="Picks view" items={PICK_LAYOUTS} active={layout} onChange={setLayout} />} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-b border-border px-5 py-2.5">
        <input value={f.find} onChange={(e) => f.setFind(e.target.value)} placeholder="Find a player" aria-label="Find a player" className={`${field} w-[220px]`} />
        <Choose label="Team" value={f.team} onChange={f.setTeam} items={[["all", "All Teams"], ...d.teams.map((t, i): [string, string] => [String(i), t.name])]} />
        <Choose label="Position" value={f.pos} onChange={f.setPos} items={[["all", "All Positions"], ...f.positions.map((x): [string, string] => [x, x])]} />
        <span className="ml-auto text-[13px] tabular-nums text-muted-foreground">{f.rows.length} of {d.picks.length} picks</span>
      </div>
      {!f.rows.length ? <div className="px-5 py-5 text-[13px] text-muted-foreground">No pick matches.</div>
        : layout === "rounds" ? <RoundBoxes {...p} />
        : layout === "pos" ? <div className={BOXES}>{draftPicksByPosition(f.rows).map((g) => <PickBox key={g.key} d={d} me={me} g={g} limit={POSITION_ROWS} count />)}</div>
        : <PickTable {...p} />}
    </Card>
  );
}

// ── Teams ───────────────────────────────────────────────────────────────────

function Teams({ d, me, flogo }: PartProps) {
  const [team, setTeam] = useState(Math.max(0, me));
  const { hitters, pitchers } = draftPicksBySide(draftTeamPicks(d, team));
  const side = (label: string, picks: DraftHistoryPick[]) => (
    <div className="min-w-0 border-l border-border">
      <FrameBand className="justify-between"><span>{label}</span><span className="font-normal text-muted-foreground">{picks.length}</span></FrameBand>
      {picks.map((p) => (
        <div key={p.overall} className="flex items-center gap-2.5 border-b border-border/70 px-5 py-1.5 text-[13px]">
          <b className="w-[42px] shrink-0 tabular-nums text-muted-foreground">{numberOf(d, p)}</b><Player p={p} wrap />
        </div>
      ))}
      {!picks.length && <div className="px-5 py-3 text-[13px] text-muted-foreground">None</div>}
    </div>
  );
  return (
    <Card>
      <CardHead title="Teams" />
      <div className="grid grid-cols-[230px_minmax(0,1fr)_minmax(0,1fr)]">
        <div role="group" aria-label="Team">
          {d.teams.map((t, i) => (
            <button key={t.key} type="button" aria-pressed={i === team} onClick={() => setTeam(i)} className={`flex w-full items-center border-b border-border/70 px-5 py-[9px] text-left text-[13px] ${FOCUS} ${i === team ? "bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))]" : "hover:bg-muted/60"}`}>
              <DeskTeam id={t.franchiseId} name={t.name} flogo={flogo} me={i === me} />
            </button>
          ))}
        </div>
        {side("Hitters", hitters)}
        {side("Pitchers", pitchers)}
      </div>
    </Card>
  );
}

// ── The page ────────────────────────────────────────────────────────────────

export function DraftsDesk({ leagueId, row, drafts, myFranchiseId, route, setRoute, flogo }: { leagueId: string; row: DraftHistoryRow; drafts: readonly DraftHistoryRow[]; myFranchiseId: string | null; route: HistoryRoute; setRoute: SetHistoryRoute; flogo: TeamLogo }) {
  const q = useDraftHistoryDetail(leagueId, row.id);
  // Held here, so the next draft opens on the same layout.
  const [layout, setLayout] = useState<PickLayout>("table");
  const d = q.data;
  const views = draftViewsOf(d, row.auction);
  const v = views.includes(route.dview) ? route.dview : views[0];
  const facts = [...(d ? draftFacts(d) : []), ...(row.at ? [fmtDay(row.at)] : [])].join(" · ");
  const me = d && myFranchiseId ? d.teams.findIndex((t) => t.franchiseId === myFranchiseId) : -1;
  const part = { me, flogo };
  // Keyed by the draft, so a filter or an open team never carries over to the next one.
  const body = !d ? <Card>{q.isError ? <LoadError pad="px-5" error={q.error} retry={() => q.refetch()} /> : <CardRowsSkeleton pad="px-5" rows={8} label="Loading the draft" />}</Card>
    : v === "board" && d.order ? <Board key={row.id} d={d} {...part} order={d.order} />
    : v === "teams" ? <Teams key={row.id} d={d} {...part} />
    : <Picks key={row.id} d={d} {...part} layout={layout} setLayout={setLayout} />;
  return (
    <>
      <DraftStrip leagueId={leagueId} drafts={drafts} row={row} d={d} setRoute={setRoute} />
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div><h2 className="font-display text-[24px] leading-none text-secondary dark:text-foreground">{draftTitle(row)}</h2><p className="mt-1 min-h-[20px] text-[13px] text-muted-foreground">{facts}</p></div>
        {d && <ViewTabs items={views.map((key) => ({ key, label: VIEW_LABEL[key] }))} active={v} onChange={(dview) => setRoute({ dview })} />}
      </div>
      {body}
    </>
  );
}
