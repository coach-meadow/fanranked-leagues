/**
 * League History's Drafts view: the league's finished drafts, the newest open. A draft opens on its
 * Draft Board, with its Picks (find a player, one team, one position) and its Teams beside it; an auction has no board,
 * so it opens on Teams with every price. This file reads the list and draws the phone (a draft picker over one screen);
 * the desktop is ./draftsDesk. The rules and labels are shared/hosted/draftHistory.ts. No ad slot.
 */
import { useMemo, useState } from "react";
import { LeagueDraftBoard } from "@/components/draft/room/LeagueDraftBoard";
import { compareDraftHistory, draftFacts, draftPickLabel, draftTeamPicks, draftTitle, NO_DRAFTS_LINE, type DraftHistoryDetail, type DraftHistoryPick, type DraftHistoryRow } from "@shared/hosted/draftHistory";
import { EmptyState, LoadError, Segmented } from "./AppShell";
import { Card } from "./DesktopShell";
import { boardStateOf, Choose, draftViewsOf, field, fmtDay, numberOf, Player, priceOf, usePickFilter, VIEW_LABEL } from "./draftParts";
import { DraftsDesk } from "./draftsDesk";
import { useDraftHistory, useDraftHistoryDetail } from "./historyQueries";
import type { HistoryRoute } from "./historyRoute";
import { CardRowsSkeleton } from "./Skeletons";
import type { SetHistoryRoute } from "./useHistoryRoute";

interface PartProps { d: DraftHistoryDetail; me: number }

function Board({ d, me, order }: PartProps & { order: number[] }) {
  const state = useMemo(() => boardStateOf(d, order, me), [d, order, me]);
  return <LeagueDraftBoard state={state} flipOverall={null} phone fitFirst finished />;
}

function Picks({ d, me }: PartProps) {
  const f = usePickFilter(d);
  const auction = d.draft.auction;
  const teamCell = (p: DraftHistoryPick) => (
    <span className={p.team === me ? "font-bold text-primary" : ""}>{d.teams[p.team].name}{p.from != null && <span className="font-normal text-muted-foreground"> (from {d.teams[p.from].name})</span>}</span>
  );
  const bar = (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
      <input value={f.find} onChange={(e) => f.setFind(e.target.value)} placeholder="Find a player" aria-label="Find a player" className={`${field} w-full`} />
      <Choose label="Team" value={f.team} onChange={f.setTeam} items={[["all", "All Teams"], ...d.teams.map((t, i): [string, string] => [String(i), t.name])]} />
      <Choose label="Position" value={f.pos} onChange={f.setPos} items={[["all", "All Positions"], ...f.positions.map((p): [string, string] => [p, p])]} />
      <span className="ml-auto text-[12px] tabular-nums text-muted-foreground">{f.rows.length} of {d.picks.length} picks</span>
    </div>
  );
  if (!f.rows.length) return <>{bar}<div className="px-4 py-5 text-[13px] text-muted-foreground">No pick matches.</div></>;
  return <>{bar}{f.rows.map((p) => (
    <div key={p.overall} className={`grid grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-2 border-b border-border/70 px-4 py-2 ${p.team === me ? "bg-primary/[0.06]" : ""}`}>
      <span className="font-display text-[19px] leading-none tabular-nums">{draftPickLabel(p)}</span>
      <span className="min-w-0"><span className="block text-[13.5px]"><Player p={p} wrap /></span><span className="block text-[12px] text-muted-foreground">{teamCell(p)}</span></span>
      {auction ? <b className="text-[14px] tabular-nums">{priceOf(p)}</b> : <span />}
    </div>
  ))}</>;
}

function Teams({ d, me }: PartProps) {
  const [team, setTeam] = useState<number | null>(null);
  const t = team ?? Math.max(0, me);
  return (
    <>
      <div className="px-4 py-2.5"><Choose label="Team" value={String(t)} onChange={(v) => setTeam(Number(v))} items={d.teams.map((x, i): [string, string] => [String(i), x.name])} /></div>
      {draftTeamPicks(d, t).map((p) => (
        <div key={p.overall} className="flex items-center gap-2 border-t border-border/70 px-4 py-[7px] text-[13px]">
          <span className="w-[42px] shrink-0 text-right font-semibold tabular-nums text-muted-foreground">{numberOf(d, p)}</span><Player p={p} wrap />
        </div>
      ))}
    </>
  );
}

/** The phone: the draft picker, the open draft's name and facts, then its board, picks or teams. */
function PhoneDraft({ leagueId, row, drafts, myFranchiseId, route, setRoute }: { leagueId: string; row: DraftHistoryRow; drafts: readonly DraftHistoryRow[]; myFranchiseId: string | null; route: HistoryRoute; setRoute: SetHistoryRoute }) {
  const q = useDraftHistoryDetail(leagueId, row.id);
  const d = q.data;
  const views = draftViewsOf(d, row.auction);
  const v = views.includes(route.dview) ? route.dview : views[0];
  const facts = [...(d ? draftFacts(d) : []), ...(row.at ? [fmtDay(row.at)] : [])].join(" · ");
  const me = d && myFranchiseId ? d.teams.findIndex((t) => t.franchiseId === myFranchiseId) : -1;
  // Keyed by the draft, so a filter or an open team never carries over to the next one.
  const body = !d ? (q.isError ? <LoadError pad="px-4" error={q.error} retry={() => q.refetch()} /> : <CardRowsSkeleton pad="px-4" rows={8} label="Loading the draft" />)
    : v === "board" && d.order ? <Board key={row.id} d={d} me={me} order={d.order} />
    : v === "teams" ? <Teams key={row.id} d={d} me={me} />
    : <Picks key={row.id} d={d} me={me} />;
  return (
    <>
      <div className="bg-background px-4 pb-3 pt-3">
        {drafts.length > 1 && <Choose label="Draft" value={row.id} onChange={(id) => setRoute({ draft: id })} items={drafts.map((x) => [x.id, draftTitle(x)])} />}
        <h2 className="mt-3 font-display text-[26px] leading-none">{draftTitle(row)}</h2>
        <p className="mt-1 min-h-[18px] text-[12px] text-muted-foreground">{facts}</p>
        {d && <Segmented className="mt-3" aria-label="Draft view" items={views.map((key) => ({ key, label: VIEW_LABEL[key] }))} value={v} onChange={(dview) => setRoute({ dview })} />}
      </div>
      <div className={d && v === "board" ? "px-2 pt-2" : "bg-background"}>{body}</div>
    </>
  );
}

export interface DraftsViewProps { leagueId: string; myFranchiseId: string | null; compact?: boolean; route: HistoryRoute; setRoute: SetHistoryRoute;
  /** The teams' uploaded pictures, for the desktop's team circles. */ flogo?: (fid: string) => string | null | undefined }

export function DraftsView({ leagueId, myFranchiseId, compact = false, route, setRoute, flogo }: DraftsViewProps) {
  const list = useDraftHistory(leagueId);
  if (list.isLoading) return <CardRowsSkeleton pad="px-4" rows={6} label="Loading the league's drafts" />;
  if (!list.data) return <LoadError error={list.error} retry={() => list.refetch()} />;
  const drafts = [...list.data.drafts].sort(compareDraftHistory);
  if (!drafts.length) { const none = <EmptyState title="No Drafts Yet" line={NO_DRAFTS_LINE} />; return compact ? none : <Card>{none}</Card>; }
  // A link to a draft the league no longer holds opens the newest.
  const row = drafts.find((x) => x.id === route.draft) ?? drafts[0];
  const p = { leagueId, row, drafts, myFranchiseId, route, setRoute };
  return compact ? <PhoneDraft {...p} /> : <DraftsDesk {...p} flogo={flogo} />;
}
