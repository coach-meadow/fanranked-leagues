/**
 * League History's Drafts view: the league's finished drafts in
 * a rail, the newest open beside it, and a phone's draft picker over the same screen. A draft opens on the draft room's
 * own Draft Board, with its Picks (find a player, one team, one position) and its Teams beside it; an auction has no
 * board, so it opens on Teams with every price. The rules and labels are shared/hosted/draftHistory.ts. No ad slot.
 */
import { useMemo, useState, type ReactNode } from "react";
import { ChevronRight, Download } from "lucide-react";
import { TeamBadge } from "@/components/ui/team-badge";
import { LeagueDraftBoard } from "@/components/draft/room/LeagueDraftBoard";
import { downloadCsv } from "@/lib/exportCsv";
import { normalizeNameLoose } from "@shared/normalizeName";
import { compareDraftHistory, draftFacts, draftPickLabel, draftPositions, draftTitle, NO_DRAFTS_LINE, type DraftHistoryDetail, type DraftHistoryPick, type DraftHistoryRow } from "@shared/hosted/draftHistory";
import { fmtMoney } from "@shared/hosted/money";
import type { DraftState } from "@shared/mockDraft/types";
import { EmptyState, LoadError, Segmented } from "./AppShell";
import { Card, CardHead, DeskStepper, DeskTable, ViewTabs } from "./DesktopShell";
import { useDraftHistory, useDraftHistoryDetail } from "./historyQueries";
import type { DraftView, HistoryRoute } from "./historyRoute";
import { draftDetailKey, useIntent } from "./prefetch";
import { inputCls } from "./Sheet";
import { CardRowsSkeleton } from "./Skeletons";
import type { SetHistoryRoute } from "./useHistoryRoute";

const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", ...(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? { timeZone: "UTC" } : {}) });
const priceOf = (p: DraftHistoryPick) => (p.cost != null ? fmtMoney(p.cost) : "-");
/** The Teams list's number: a pick's place in the draft, or an auction price. */
const numberOf = (d: DraftHistoryDetail, p: DraftHistoryPick) => (d.draft.auction ? priceOf(p) : draftPickLabel(p));
/** Cards a team's Teams card lists before "All 40 players". */
const TEAM_ROWS = 8;
const field = `${inputCls.replace("w-full ", "")} h-9 text-[13px]`;

function Player({ p, wrap = false }: { p: DraftHistoryPick; wrap?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 ${wrap ? "flex-wrap" : "whitespace-nowrap"}`}>
      <b className="font-semibold">{p.name}</b>
      {p.positions.length > 0 && <span className="text-[11.5px] text-muted-foreground">{p.positions.join(", ")}</span>}
      {(p.club || p.plays) && <TeamBadge team={p.club ?? "FA"} club={p.plays} />}
      {p.keeper && <span className="text-[11.5px] text-muted-foreground">Keeper</span>}
    </span>
  );
}

const Choose = ({ label, value, onChange, items }: { label: string; value: string; onChange: (v: string) => void; items: [string, string][] }) => (
  <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`${field} w-auto max-w-full`}>{items.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
);

/** The finished draft as the draft room's board reads one. */
export function boardStateOf(d: DraftHistoryDetail, order: readonly number[], myTeam: number): DraftState {
  const n = order.length;
  const column = new Map(order.map((team, i) => [team, i]));
  const made = d.picks.filter((p) => column.has(p.team));
  return {
    config: {
      mode: d.draft.name === "Rookie Draft" ? "rookie" : "startup", sport: "baseball", teams: n, rounds: Math.max(d.draft.rounds, ...d.picks.map((p) => p.round)), order: d.orderType,
      userTeams: column.has(myTeam) ? [column.get(myTeam)!] : [], slots: {}, seed: 1, teamNames: order.map((t) => d.teams[t].name),
    },
    pool: made.map((p) => ({ id: String(p.overall), name: p.name, position: p.positions[0] ?? "", positions: p.positions, team: p.club, club: p.plays ?? null, bye: null, adp: null, adpStdev: null, consensusRank: null, marketRank: null })),
    available: [], profiles: [], rngState: 1, complete: true,
    pickOwners: Object.fromEntries(made.filter((p) => p.from != null).map((p) => [p.overall, column.get(p.team)!])),
    picks: made.map((p) => ({ overall: p.overall, round: p.round, slotInRound: p.slot, teamIndex: column.get(p.team)!, playerId: String(p.overall), auto: false })),
  } as unknown as DraftState;
}

interface PartProps { d: DraftHistoryDetail; me: number; compact: boolean }

function Board({ d, me, compact, order }: PartProps & { order: number[] }) {
  const state = useMemo(() => boardStateOf(d, order, me), [d, order, me]);
  return <LeagueDraftBoard state={state} flipOverall={null} phone={compact} fitFirst finished />;
}

function Picks({ d, me, compact }: PartProps) {
  const [team, setTeam] = useState("all");
  const [pos, setPos] = useState("all");
  const [find, setFind] = useState("");
  const positions = useMemo(() => draftPositions(d.picks), [d]);
  const want = normalizeNameLoose(find);
  const rows = d.picks.filter((p) => (team === "all" || p.team === Number(team)) && (pos === "all" || p.positions.includes(pos)) && (!want || normalizeNameLoose(p.name).includes(want)));
  const auction = d.draft.auction;
  const teamCell = (p: DraftHistoryPick) => (
    <span className={p.team === me ? "font-bold text-primary" : ""}>{d.teams[p.team].name}{p.from != null && <span className="font-normal text-muted-foreground"> (from {d.teams[p.from].name})</span>}</span>
  );
  const bar = (
    <div className={`flex flex-wrap items-center gap-2 border-b border-border ${compact ? "px-4" : "px-6"} py-2.5`}>
      <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a player" aria-label="Find a player" className={`${field} ${compact ? "w-full" : "w-56"}`} />
      <Choose label="Team" value={team} onChange={setTeam} items={[["all", "All Teams"], ...d.teams.map((t, i): [string, string] => [String(i), t.name])]} />
      <Choose label="Position" value={pos} onChange={setPos} items={[["all", "All Positions"], ...positions.map((p): [string, string] => [p, p])]} />
      <span className="ml-auto text-[12px] tabular-nums text-muted-foreground">{rows.length} of {d.picks.length} picks</span>
    </div>
  );
  if (!rows.length) return <>{bar}<div className={`${compact ? "px-4" : "px-6"} py-5 text-[13px] text-muted-foreground`}>No pick matches.</div></>;
  if (compact) {
    return <>{bar}{rows.map((p) => (
      <div key={p.overall} className={`grid grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-2 border-b border-border/70 px-4 py-2 ${p.team === me ? "bg-primary/[0.06]" : ""}`}>
        <span className="font-display text-[19px] leading-none tabular-nums">{draftPickLabel(p)}</span>
        <span className="min-w-0"><span className="block text-[13.5px]"><Player p={p} wrap /></span><span className="block text-[12px] text-muted-foreground">{teamCell(p)}</span></span>
        {auction ? <b className="text-[14px] tabular-nums">{priceOf(p)}</b> : <span />}
      </div>
    ))}</>;
  }
  return (
    <>
      {bar}
      <DeskTable titleCaseHeads
        cols={[{ key: "pick", label: auction ? "Order" : "Pick", align: "r", width: "84px" }, ...(auction ? [] : [{ key: "overall", label: "Overall", align: "r" as const, width: "84px" }]), { key: "player", label: "Player" }, { key: "team", label: "Team" }, ...(auction ? [{ key: "cost", label: "Cost", align: "r" as const, width: "110px" }] : [])]}
        rows={rows.map((p) => ({ key: String(p.overall), cells: { pick: draftPickLabel(p), overall: p.overall, player: <Player p={p} />, team: teamCell(p), cost: <b>{priceOf(p)}</b> } }))} />
    </>
  );
}

function Teams({ d, me, compact }: PartProps) {
  const [team, setTeam] = useState<number | null>(null);
  const list = (t: number) => d.picks.filter((p) => p.team === t).sort((a, b) => (d.draft.auction ? (b.cost ?? 0) - (a.cost ?? 0) : 0) || a.overall - b.overall);
  const rows = (picks: DraftHistoryPick[]) => picks.map((p) => (
    <div key={p.overall} className="flex items-center gap-2 border-t border-border/70 px-4 py-[7px] text-[13px]">
      <span className="w-[42px] shrink-0 text-right font-semibold tabular-nums text-muted-foreground">{numberOf(d, p)}</span><Player p={p} wrap />
    </div>
  ));
  if (compact) {
    const t = team ?? Math.max(0, me);
    return <><div className="px-4 py-2.5"><Choose label="Team" value={String(t)} onChange={(v) => setTeam(Number(v))} items={d.teams.map((x, i): [string, string] => [String(i), x.name])} /></div>{rows(list(t))}</>;
  }
  if (team != null) {
    return <Card><CardHead title={d.teams[team].name} pad="px-4" right={<button type="button" onClick={() => setTeam(null)} className="text-[12px] font-semibold text-primary hover:underline">All teams</button>} />{rows(list(team))}</Card>;
  }
  const all = d.teams.map((_, i) => i);
  const order = me >= 0 ? [me, ...all.filter((i) => i !== me)] : all;
  return (
    <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
      {order.map((t) => {
        const picks = list(t);
        return (
          <Card key={t} className="!mb-0">
            <div className={`px-4 py-3 font-display text-[20px] leading-none [overflow-wrap:anywhere] ${t === me ? "text-primary" : ""}`}>{d.teams[t].name}</div>
            {rows(picks.slice(0, TEAM_ROWS))}
            {picks.length > TEAM_ROWS && <button type="button" onClick={() => setTeam(t)} className="w-full border-t border-border/70 px-4 py-2.5 text-left text-[12px] font-semibold text-primary hover:underline">All {picks.length} players</button>}
          </Card>
        );
      })}
    </div>
  );
}

function exportDraft(d: DraftHistoryDetail) {
  const auction = d.draft.auction;
  downloadCsv(`${draftTitle(d.draft).toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`,
    [auction ? "Order" : "Pick", ...(auction ? [] : ["Overall"]), "Player", "Position", "Club", "Team", ...(auction ? ["Cost"] : ["Traded From"]), "Keeper"],
    d.picks.map((p) => [draftPickLabel(p), ...(auction ? [] : [p.overall]), p.name, p.positions.join("/"), p.club ?? p.plays ?? "", d.teams[p.team].name, auction ? p.cost ?? "" : p.from != null ? d.teams[p.from].name : "", p.keeper ? "Yes" : ""]));
}

const VIEW_LABEL: Record<DraftView, string> = { board: "Board", picks: "Picks", teams: "Teams" };

/** One draft: its name and facts, Board, Picks and Teams, and a stepper to the next one. */
function DraftScreen({ leagueId, row, drafts, myFranchiseId, compact, view, setRoute, picker }: { leagueId: string; row: DraftHistoryRow; drafts: readonly DraftHistoryRow[]; myFranchiseId: string | null; compact: boolean; view: DraftView; setRoute: SetHistoryRoute; picker?: ReactNode }) {
  const q = useDraftHistoryDetail(leagueId, row.id);
  const intent = useIntent();
  const d = q.data;
  const views: DraftView[] = d?.order ? ["board", "picks", "teams"] : row.auction ? ["teams", "picks"] : ["picks", "teams"];
  const items = views.map((key) => ({ key, label: VIEW_LABEL[key] }));
  const v = views.includes(view) ? view : views[0];
  const pick = (dview: DraftView) => setRoute({ dview });
  const facts = [...(d ? draftFacts(d) : []), ...(row.at ? [fmtDay(row.at)] : [])].join(" · ");
  const pad = compact ? "px-4" : "px-6";
  const me = d && myFranchiseId ? d.teams.findIndex((t) => t.franchiseId === myFranchiseId) : -1;
  const part = d ? { d, me, compact } : null;
  // Keyed by the draft, so a filter or an open team never carries over to the next one.
  const body = !part ? (q.isError ? <LoadError pad={pad} error={q.error} retry={() => q.refetch()} /> : <CardRowsSkeleton pad={pad} rows={8} label="Loading the draft" />)
    : v === "board" && part.d.order ? <Board key={row.id} {...part} order={part.d.order} />
    : v === "teams" ? <Teams key={row.id} {...part} />
    : <Picks key={row.id} {...part} />;
  if (compact) {
    return (
      <>
        <div className="bg-background px-4 pb-3 pt-3">
          {picker}
          <h2 className="mt-3 font-display text-[26px] leading-none">{draftTitle(row)}</h2>
          <p className="mt-1 min-h-[18px] text-[12px] text-muted-foreground">{facts}</p>
          {d && <Segmented className="mt-3" aria-label="Draft view" items={items} value={v} onChange={pick} />}
        </div>
        <div className={d && v === "board" ? "px-2 pt-2" : "bg-background"}>{body}</div>
      </>
    );
  }
  const i = drafts.indexOf(row);
  const step = (x?: DraftHistoryRow) => (x ? () => setRoute({ draft: x.id }) : undefined);
  const stepIntent = (x?: DraftHistoryRow) => (x ? intent(draftDetailKey(leagueId, x.id)) : undefined);
  const older = drafts[i + 1], newer = i > 0 ? drafts[i - 1] : undefined;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div><h2 className="font-display text-[26px] leading-none">{draftTitle(row)}</h2><p className="mt-1 min-h-[20px] text-[13px] text-muted-foreground">{facts}</p></div>
        {d && (
          <div className="flex flex-wrap items-center gap-3">
            <ViewTabs items={items} active={v} onChange={pick} />
            {drafts.length > 1 && <DeskStepper label={`${row.season} ${row.name.replace(/ ?Draft$/, "")}`.trim()} onPrev={step(older)} onNext={step(newer)} prevIntent={stepIntent(older)} nextIntent={stepIntent(newer)} />}
            <button type="button" onClick={() => exportDraft(d)} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-[13px] font-semibold"><Download className="h-3.5 w-3.5" />Export CSV</button>
          </div>
        )}
      </div>
      {part && v !== "picks" ? body : <Card>{body}</Card>}
    </>
  );
}

export interface DraftsViewProps { leagueId: string; myFranchiseId: string | null; compact?: boolean; route: HistoryRoute; setRoute: SetHistoryRoute }

export function DraftsView({ leagueId, myFranchiseId, compact = false, route, setRoute }: DraftsViewProps) {
  const list = useDraftHistory(leagueId);
  const intent = useIntent();
  if (list.isLoading) return <CardRowsSkeleton pad="px-4" rows={6} label="Loading the league's drafts" />;
  if (!list.data) return <LoadError error={list.error} retry={() => list.refetch()} />;
  const drafts = [...list.data.drafts].sort(compareDraftHistory);
  if (!drafts.length) { const none = <EmptyState title="No Drafts Yet" line={NO_DRAFTS_LINE} />; return compact ? none : <Card>{none}</Card>; }
  // A link to a draft the league no longer holds opens the newest.
  const row = drafts.find((x) => x.id === route.draft) ?? drafts[0];
  const screen = { leagueId, row, drafts, myFranchiseId, compact, view: route.dview, setRoute };
  if (compact) return <DraftScreen {...screen} picker={drafts.length > 1 ? <Choose label="Draft" value={row.id} onChange={(id) => setRoute({ draft: id })} items={drafts.map((x) => [x.id, draftTitle(x)])} /> : undefined} />;
  return (
    <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)] lg:items-start">
      <Card>
        <CardHead title="Drafts" pad="px-4" />
        {drafts.map((x) => (
          <button key={x.id} type="button" aria-current={x === row || undefined} onClick={() => setRoute({ draft: x.id })} {...intent(draftDetailKey(leagueId, x.id))} className={`flex w-full items-center gap-3 border-b border-border/70 px-4 py-3 text-left ${x === row ? "bg-primary/[0.08]" : ""}`}>
            <span className="w-[46px] shrink-0 font-display text-[22px] leading-none tabular-nums">{x.season}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-semibold leading-tight">{x.name}</span>
              <span className="mt-0.5 block text-[12px] text-muted-foreground">{x.auction || !x.rounds ? `${x.picks} Picks` : `${x.rounds} ${x.rounds === 1 ? "Round" : "Rounds"}`}</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
          </button>
        ))}
      </Card>
      <div className="min-w-0"><DraftScreen {...screen} /></div>
    </div>
  );
}
