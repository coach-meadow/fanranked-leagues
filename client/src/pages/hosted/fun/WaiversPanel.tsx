/**
 * Waivers in the fun format (dynasty build plan 2.7b): the league's mode
 * and next run, the priority list, my claims and everyone's resolved ones
 * as rows, a claim sheet (search free agents, bid when FAAB, optional
 * drop), and Process claims for the commissioner.
 *
 * Sep 26 2026: a manager groups pending claims ("max adds from this group"),
 * a claim may carry up to two alternate drops, and the commissioner adjusts
 * a team's FAAB.
 */
import { Fragment, useEffect, useState } from "react";

import { PlayerName } from "./PlayerCard";
import { invalidateLeague } from "./leagueKeys";
import { useOptimisticAction } from "./useOptimisticAction";
import { exactKey, reorderClaims, addPendingClaim } from "./optimistic";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ToolLineSlot, useToolToast, useToolUndo } from "./ToolLine";
import { apiRequest } from "@/lib/queryClient";
import { Avatar, FOCUS, posList, SmallButton, Loading, LoadError, fmtMoney, fmtWhenEt, BigButton, SheetActions, UP, DOWN } from "./AppShell";
import { Sheet, Field, Select, inputCls, inputErrCls, smallInputCls, errMsg } from "./Sheet";
import { bidLeftShort, bidLeftText, claimHasBid, claimsDecidedByRun, faabBudgetOf, claimPoolLabel, claimSheetMode, claimStatusLabel, faabClaimLine, highBidsInOrder, requiredDropProblem, usesFaab, waiverListOf, waiverOrderShown, waiverSystemsLine, splitSystems, stepClaimOrder, FREE_AGENT_NOTE, type BidLimit } from "@shared/hosted/waivers";
import { bestBallLeagueOn, BEST_BALL_MOVES_CLOSED } from "@shared/hosted/bestBallLeague";
import { MAX_ALT_DROPS, claimOrderOf, maxAddsCap, type ClaimGroup } from "@shared/hosted/claimGroups";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";
import { livePicks, clampGroupMax } from "./groupPicks";
import type { PanelCtx } from "./TradesPanel";
import { FrameBand, HoverPop, InfoPop, useFramePad, useLeagueFrame } from "./leagueFrame";
import { teamInitials } from "./teamInitials";
import { TeamBadge } from "@/components/ui/team-badge";
import { claimDays, leagueClaimHistory, type ClaimContest } from "@shared/hosted/claimHistory";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { claimReceipt } from "./AddFromTeam";
import { ClaimRowActions, EditClaimSheet, droppable } from "./PendingMoves";
import { errCode } from "@/lib/errMsg";
import { INSTANT_NOTE, WON_NOTE, isQueuedNote } from "@shared/hosted/waivers";
import { FAAB_ADJUST_WORDS, faabAdjustAmountOk, faabAdjustUndo, faabLeftLine, waiverTools } from "@shared/hosted/commishTools";

type WaiversPanelProps = { ctx: PanelCtx; compact?: boolean; /** The League tab: a team's picture opens that team. */ onTeam?: (id: string) => void };

/**
 * A best ball league makes no moves (W018): one closed line for every place the panel renders, and no waivers query.
 * The gate is its own component so the body's hooks always run in the same order.
 */
export function WaiversPanel(props: WaiversPanelProps) {
  const pad = useFramePad(props.compact ? "px-4" : "px-6");
  if (bestBallLeagueOn(props.ctx.settings)) return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>{BEST_BALL_MOVES_CLOSED}</div>;
  return <WaiversPanelBody {...props} />;
}

/** A team's name by id, as the Waivers screen and its tools print it. */
const teamNamer = (ctx: PanelCtx) => (id: string) => ctx.franchises.find((f) => f.id === id)?.name ?? "A team";

/**
 * The Waivers screen's reads and moves (moved here unchanged from WaiversPanelBody, Dec 2 2026), so today's panel and the
 * hosted phone's Waivers screen (pages/hosted/phone/screens/waivers) order, group, process and claim through the same code.
 */
export function useWaiversPanel(ctx: PanelCtx) {
  const qc = useQueryClient();
  const { toast } = useToolToast();
  const key = `/api/hosted/leagues/${ctx.leagueId}/waivers`;
  const { data, isLoading, error, refetch } = useQuery<any>({ queryKey: [key] });
  const [claiming, setClaiming] = useState(false);
  const [ordering, setOrdering] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  // WAIV-6: Edit on a pending row opens the same sheet as My Team's Pending Moves.
  const [editing, setEditing] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const fname = teamNamer(ctx);
  const ws = data?.waivers?.settings;
  const process = async () => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/waivers/process`, {});
      const j = await r.json();
      toast({ title: "Waivers processed", description: `${j.awarded?.length ?? 0} awarded, ${j.invalid ?? 0} invalid` });
      invalidateLeague(qc, ctx.leagueId);
    } catch (e) { toast({ title: "Processing failed", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const all: any[] = data?.claims ?? [];
  // The commissioner's buttons: the shared rule the app's commissioner tools read too.
  const tools = waiverTools(ws?.mode, all.some((c) => c.status === "pending"), ctx.settings, data?.waivers?.freeAgents?.system);
  // Hardening plan 4.5: my pending claims in my order, then everyone's history with the bids the run revealed.
  const { minePending, otherPending, history } = waiverListOf(all, ctx.myFranchiseId, claimOrderOf(data?.waivers, ctx.myFranchiseId ?? ""));
  const [dragId, setDragId] = useState<string | null>(null);
  // Speed pass: the list takes the new order on the tap or drop; the saves queue in order,
  // a refusal puts the order back and says why, and the league refetches once the last one lands.
  const order = useOptimisticAction<string[]>({
    scope: `claim-order:${ctx.leagueId}`,
    run: (ids) => apiRequest("PUT", `/api/hosted/leagues/${ctx.leagueId}/waivers/order`, { claimIds: ids }),
    patches: (ids) => (ctx.myFranchiseId ? [{ match: exactKey(key), patch: (old) => reorderClaims(old, ctx.myFranchiseId!, ids) }] : []),
    settle: (c) => invalidateLeague(c, ctx.leagueId),
    errorTitle: "Order not saved",
  });
  // A claim still on its way to the server has no id to order by yet.
  const saveOrder = (ids: string[]) => { if (!ids.some((id) => id.startsWith("optimistic:"))) order.fire(ids); };
  // `movable` (the hosted phone's Waivers) lets a claim step over the queued next-day moves, which keep their places.
  const moveClaim = (id: string, dir: -1 | 1, movable?: (c: any) => boolean) => {
    const byId = new Map(minePending.map((c) => [c.id, c]));
    const ids = stepClaimOrder(minePending.map((c) => c.id), id, dir, movable ? (x) => movable(byId.get(x)) : undefined);
    if (ids) void saveOrder(ids);
  };
  const dropOn = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const ids = minePending.map((c) => c.id); const from = ids.indexOf(dragId); const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(from, 1); ids.splice(to, 0, dragId);
    setDragId(null); void saveOrder(ids);
  };
  // Claim groups: pick two or more of my pending claims, then Group them with a max adds.
  const myGroups: ClaimGroup[] = data?.waivers?.claimGroups?.[ctx.myFranchiseId ?? ""] ?? [];
  const altDrops: Record<string, string[]> = data?.waivers?.claimAltDrops ?? {};
  const groupOf = (id: string) => myGroups.find((g) => g.claimIds.includes(id)) ?? null;
  const [pickedRaw, setPicked] = useState<string[]>([]);
  const [groupName, setGroupName] = useState("");
  const [groupMaxRaw, setGroupMax] = useState("1");
  // Ticks follow the current claims: a claim that resolved or was cancelled drops out, and Most Adds stays inside the group.
  const pendingKey = minePending.map((c) => c.id).join(",");
  const picked = livePicks(pickedRaw, minePending.map((c) => c.id));
  const groupMax = clampGroupMax(groupMaxRaw, picked.length);
  useEffect(() => { setPicked((p) => { const live = livePicks(p, pendingKey ? pendingKey.split(",") : []); return live.length === p.length ? p : live; }); }, [pendingKey]);
  const togglePick = (id: string) => setPicked((p) => p.includes(id) ? p.filter((x) => x !== id) : [...p, id]);
  const saveGroups = async (groups: ClaimGroup[], order?: string[]) => {
    try {
      if (order) await apiRequest("PUT", `/api/hosted/leagues/${ctx.leagueId}/waivers/order`, { claimIds: order });
      await apiRequest("PUT", `/api/hosted/leagues/${ctx.leagueId}/waivers/groups`, { groups });
      invalidateLeague(qc, ctx.leagueId);
      return true;
    } catch (e) { toast({ title: "Groups not saved", description: errMsg(e), variant: "destructive" }); return false; }
  };
  const makeGroup = async () => {
    const ids = minePending.map((c) => c.id).filter((id) => picked.includes(id));
    if (ids.length < 2) return;
    // A claim sits in one group: pull the picked claims out of any group they were in.
    const rest = myGroups.map((g) => ({ ...g, claimIds: g.claimIds.filter((id) => !ids.includes(id)) })).filter((g) => g.claimIds.length >= 2);
    // Keep the group together in my order, at the spot of its first claim, so the bracket stays one block.
    const every = minePending.map((c) => c.id);
    const before = every.slice(0, every.indexOf(ids[0])).filter((id) => !ids.includes(id)).length;
    const order = every.filter((id) => !ids.includes(id));
    order.splice(before, 0, ...ids);
    const max = Math.min(ids.length - 1, Math.max(1, Math.floor(Number(groupMax)) || 1));
    if (await saveGroups([...rest, { id: "", name: groupName.trim() || null, claimIds: ids, maxAdds: max }], order)) {
      setPicked([]); setGroupName(""); setGroupMax("1");
    }
  };
  const ungroup = (gid: string) => void saveGroups(myGroups.filter((g) => g.id !== gid));
  const setMax = (gid: string, v: string) => void saveGroups(myGroups.map((g) => g.id === gid ? { ...g, maxAdds: Number(v) } : g));
  const claims: any[] = [...minePending, ...otherPending];
  return { claims, qc, key, data, isLoading, error, refetch, claiming, setClaiming, ordering, setOrdering, adjusting, setAdjusting, editing, setEditing, busy, fname, ws, process, all, tools, minePending, otherPending, history, dragId, setDragId, saveOrder, moveClaim, dropOn, myGroups, altDrops, groupOf, picked, setPicked, groupName, setGroupName, groupMax, setGroupMax, togglePick, makeGroup, ungroup, setMax };
}

function WaiversPanelBody({ ctx, compact = false, onTeam }: WaiversPanelProps) {
  const { claims, data, isLoading, error, refetch, claiming, setClaiming, ordering, setOrdering, adjusting, setAdjusting, editing, setEditing, busy, fname, ws, process, tools, minePending, history, dragId, setDragId, moveClaim, dropOn, myGroups, altDrops, groupOf, picked, setPicked, groupName, setGroupName, groupMax, setGroupMax, togglePick, makeGroup, ungroup, setMax } = useWaiversPanel(ctx);
  // The desktop League tab's frames draw what is left to bid large and the claims by date.
  const framed = useLeagueFrame() !== null;
  const pad = useFramePad(compact ? "px-4" : "px-6");
  // Adds and claims closed (Offseason Mode): the server's sentence stands in for the claim button, and no run is named.
  const addsClosed: string | null = data?.addsClosed ?? null;
  const buttons = (
    <>
      {ctx.isCommissioner && tools.faab && <SmallButton variant="outline" onClick={() => setAdjusting(true)}>Adjust FAAB</SmallButton>}
      {/* WAIV-20: a first-come league still holds claims on dropped and cut players, so Process Claims shows whenever one is pending. */}
      {ctx.isCommissioner && tools.run && <SmallButton variant="outline" disabled={busy} onClick={process}>Process Claims</SmallButton>}
      {ctx.myFranchiseId && !addsClosed && <SmallButton onClick={() => setClaiming(true)}>{ws?.mode === "continual" ? "Add a Player" : "Claim a Player"}</SmallButton>}
    </>
  );
  return (
    <div>
      {framed ? (
        <div className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5 ${pad} py-3.5`}>
          {ws && <BidLeft ws={ws} data={data} />}
          <span className="flex flex-wrap gap-1.5">{buttons}</span>
        </div>
      ) : (
        <div className={`flex flex-wrap items-center justify-between gap-2 ${pad} py-2`}>
          <span className={`text-[11px] text-muted-foreground ${compact ? "basis-full" : ""}`}>{ws ? `${waiverSystemsLine(ws)}${data?.waivers?.nextRunAt ? ` · next run ${fmtWhenEt(data.waivers.nextRunAt)}` : ""}${usesFaab(ws) && data?.faabRemaining != null ? ` · ${bidLeftText(data.faabRemaining, data.bidLimit)}` : ""}` : ""}</span>
          <span className="flex gap-1.5">
            {buttons}
          </span>
        </div>
      )}
      {addsClosed && <div className={`${pad} pb-2 text-[13px] text-muted-foreground`}>{addsClosed}</div>}
      {/* Open pickups after the run: where the window stands, in the server's words. */}
      {data?.waivers?.openPickups?.line && <div className={`${pad} pb-2 text-[11px] text-muted-foreground`}>{data.waivers.openPickups.line}</div>}
      {/* A league whose free agents go by their own priority order prints it under the waiver order. */}
      {data?.waivers?.freeAgentPriority?.length > 0 && (
        <div className={`${pad} pb-2 text-[11px] text-muted-foreground`}>Free agent order: {(data.waivers.freeAgentPriority as string[]).map((id, i) => `${i + 1}. ${fname(id)}`).join("  ")}</div>
      )}
      {data?.waivers?.priority?.length > 0 && waiverOrderShown(ws?.mode) && (
        <div className={`flex flex-wrap items-start gap-x-3 gap-y-1 ${pad} pb-2`}>
          <span className="min-w-0 flex-1 text-[11px] text-muted-foreground">Waiver order: {(data.waivers.priority as string[]).map((id, i) => `${i + 1}. ${fname(id)}`).join("  ")}</span>
          {/* The commissioner resets a rolling league's order at any time. */}
          {ctx.isCommissioner && tools.order && <SmallButton size="xs" variant="outline" onClick={() => setOrdering(true)}>Set Order</SmallButton>}
        </div>
      )}
      {isLoading && <Loading pad={pad} />}
      {error && <LoadError pad={pad} error={error} retry={() => refetch()} />}
      {!isLoading && !error && claims.length === 0 && !framed && history.length === 0 && <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>No claims yet.</div>}
      {framed && claims.length > 0 && <FrameBand className="border-t">Pending Claims{minePending.length > 1 && <InfoPop label="How your claims are decided">{ORDER_HELP}</InfoPop>}</FrameBand>}
      {!framed && minePending.length > 1 && <div className={`${pad} pb-1 text-[11px] text-muted-foreground`}>{ORDER_HELP}</div>}
      {picked.length >= 2 && (
        <div className={`flex flex-wrap items-end gap-2 ${pad} pb-2`}>
          {/* Field wires each label to its box (W028), so the (i) never takes the label's click or name, and the two rows line up. */}
          <Field label={SETTINGS_HELP.claimGroups.label} help="claimGroups"><input value={groupName} maxLength={40} onChange={(e) => setGroupName(e.target.value)} placeholder="Optional" className={`${smallInputCls} w-36`} /></Field>
          <Field label="Most Adds">
            <select value={groupMax} onChange={(e) => setGroupMax(e.target.value)} className={smallInputCls}>{Array.from({ length: maxAddsCap(picked.length) }, (_, k) => <option key={k} value={String(k + 1)}>{k + 1}</option>)}</select>
          </Field>
          <SmallButton onClick={() => void makeGroup()}>Group {picked.length} Claims</SmallButton>
          <SmallButton variant="ghost" onClick={() => setPicked([])}>Clear</SmallButton>
        </div>
      )}
      {claims.map((c, i) => {
        const mine = c.franchiseId === ctx.myFranchiseId;
        const idx = minePending.findIndex((x) => x.id === c.id);
        const group = mine ? groupOf(c.id) : null;
        // The bracket: a rule down the left of every row in the group, with the group's head on its first row.
        const firstInGroup = !!group && minePending.find((x) => group.claimIds.includes(x.id))?.id === c.id;
        const lastInGroup = !!group && [...minePending].reverse().find((x) => group.claimIds.includes(x.id))?.id === c.id;
        const gi = group ? myGroups.indexOf(group) : -1;
        return (
        <div key={c.id}>
        {firstInGroup && group && (
          <div className={`ml-2 mt-1 flex flex-wrap items-center gap-2 rounded-tl-md border-l-2 border-t-2 border-primary ${pad} py-1.5`}>
            <span className="text-[12px] font-bold [overflow-wrap:anywhere]">{group.name || `Group ${gi + 1}`}</span>
            <span className="text-[11px] text-muted-foreground">Most Adds</span>
            <select aria-label="Most Adds" value={String(group.maxAdds)} onChange={(e) => setMax(group.id, e.target.value)} className={smallInputCls}>{Array.from({ length: maxAddsCap(group.claimIds.length) }, (_, k) => <option key={k} value={String(k + 1)}>{k + 1}</option>)}</select>
            <SmallButton size="xs" variant="ghost" onClick={() => ungroup(group.id)}>Ungroup</SmallButton>
          </div>
        )}
        <div draggable={mine && minePending.length > 1} onDragStart={() => setDragId(c.id)} onDragOver={(e) => { if (dragId && mine) e.preventDefault(); }} onDrop={() => dropOn(c.id)}
          className={`grid min-h-[46px] items-center gap-3 border-b border-border/70 ${pad} py-2 ${i % 2 === 1 ? "bg-card" : ""} ${dragId === c.id || c.optimistic ? "opacity-50" : ""} ${group ? `ml-2 border-l-2 border-l-primary ${lastInGroup ? "mb-1 rounded-bl-md border-b-2 border-b-primary" : ""}` : ""}`} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
          <div className="min-w-0">
            <div className="break-words text-sm font-semibold">{mine && minePending.length > 1 && <input type="checkbox" aria-label="Pick for a group" checked={picked.includes(c.id)} onChange={() => togglePick(c.id)} className="mr-2 align-middle" />}{mine && minePending.length > 1 && <span className="mr-1.5 text-[11px] text-muted-foreground">{idx + 1}.</span>}<PlayerName id={c.playerId} name={data.playersById?.[c.playerId]?.name ?? c.playerId} /></div>
            <div className="text-[11px] text-muted-foreground">{fname(c.franchiseId)}{ws && claimPoolLabel(ws, c.note) ? ` · ${claimPoolLabel(ws, c.note)}` : ""}{ws && claimHasBid(ws, c) && c.bid != null ? ` · ${fmtMoney(Number(c.bid))}` : ""}{data.signsAt?.[c.id] ? ` · signs at ${data.signsAt[c.id]}` : ""}{c.dropPlayerId ? ` · drop ${data.playersById?.[c.dropPlayerId]?.name ?? c.dropPlayerId}` : ""}{(altDrops[c.id] ?? []).length ? `, else ${(altDrops[c.id] ?? []).map((id) => data.playersById?.[id]?.name ?? id).join(", else ")}` : ""}{c.note === INSTANT_NOTE || c.note === WON_NOTE ? ` · joins ${fmtWhenEt(c.processAfter, { month: "short", day: "numeric" })}` : c.note === "instant-drop" ? ` · drops ${fmtWhenEt(c.processAfter, { month: "short", day: "numeric" })}` : c.note && c.note !== FREE_AGENT_NOTE ? ` · ${c.note}` : ""}
              {/* Each claim's own run: a player still held from a drop is decided after his hold, not at the league's next run. */}
              {!isQueuedNote(c.note) && data.decidesAt?.[c.id] && <>{" · "}<span className="whitespace-nowrap">decided {fmtWhenEt(data.decidesAt[c.id])}</span></>}</div>
          </div>
          <span className="flex items-center gap-1">
            {mine && minePending.length > 1 && <><SmallButton size="xs" variant="ghost" disabled={idx <= 0} onClick={() => moveClaim(c.id, -1)}>{UP}</SmallButton><SmallButton size="xs" variant="ghost" disabled={idx >= minePending.length - 1} onClick={() => moveClaim(c.id, 1)}>{DOWN}</SmallButton></>}
            <span className={`text-[11px] font-bold ${c.note === WON_NOTE ? "" : "text-amber-700"}`}>{c.note === WON_NOTE ? "Won" : "Pending"}</span>
            {/* A won claim is settled: only the commissioner takes it back, from another team. */}
            {(c.note === WON_NOTE ? !mine && ctx.isCommissioner : mine || ctx.isCommissioner) && !c.optimistic && <ClaimRowActions leagueId={ctx.leagueId} claim={c} name={(id) => (id ? data.playersById?.[id]?.name ?? id : "")} onEdit={() => setEditing(c)} />}
          </span>
        </div>
        </div>
        );
      })}
      {/* Show Pending High Bids: the top bid on each player with a claim in, as the server read it from every team's claims. */}
      {Object.keys(data?.highBids ?? {}).length > 0 && (
        <>
          {framed ? <FrameBand className="border-t">Pending High Bids</FrameBand> : <div className={`${pad} pb-1 pt-3 text-[11px] font-bold text-muted-foreground`}>Pending High Bids</div>}
          {highBidsInOrder(data.highBids as Record<string, { bid: number; franchiseId: string; team: string }>).map(([id, high], i) => (
            <div key={id} className={`grid min-h-[40px] items-center gap-3 border-b border-border/70 ${pad} py-1.5 ${i % 2 === 1 ? "bg-card" : ""}`} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
              <div className="min-w-0">
                <div className="break-words text-[13px] font-semibold"><PlayerName id={id} name={data.playersById?.[id]?.name ?? id} /></div>
                <div className="text-[11px] text-muted-foreground">{high.team}</div>
              </div>
              <span className="text-[13px] font-bold">{fmtMoney(high.bid)}</span>
            </div>
          ))}
        </>
      )}
      {framed && !isLoading && !error && <ClaimsByDate ctx={ctx} data={data} ws={ws} fname={fname} pad={pad} pending={claims.length > 0} onTeam={onTeam} />}
      {!framed && history.length > 0 && (
        <>
          <div className={`${pad} pb-1 pt-3 text-[11px] font-bold text-muted-foreground`}>Claim History</div>
          <ClaimHistoryRows rows={history} data={data} ws={ws} fname={fname} pad={pad} />
        </>
      )}
      {ordering && <WaiverOrderSheet ctx={ctx} current={(data?.waivers?.priority ?? []) as string[]} fname={fname} onClose={() => setOrdering(false)} />}
      {adjusting && <FaabAdjustSheet ctx={ctx} fname={fname} onClose={() => setAdjusting(false)} />}
      {editing && <EditClaimSheet leagueId={ctx.leagueId} franchiseId={editing.franchiseId} claim={editing} faab={!!ws && claimHasBid(ws, editing) && editing.note !== INSTANT_NOTE} minBid={Number(ws?.minBid ?? 0)} faabLeft={editing.franchiseId === ctx.myFranchiseId ? data?.faabRemaining ?? null : null} bidLimit={data?.bidLimit} playerName={data?.playersById?.[editing.playerId]?.name ?? editing.playerId} alts={altDrops[editing.id] ?? []} onClose={() => setEditing(null)} />}
      {claiming && <ClaimSheet ctx={ctx} leagueMode={ws?.mode ?? "faab"} waivers={data?.waivers ?? null} minBid={ws?.minBid ?? 0} faab={data?.faabRemaining ?? null} bidLimit={data?.bidLimit} highBids={data?.highBids ?? null} dropRequired={!!ws?.requireDrop} onClose={() => setClaiming(false)} />}
    </div>
  );
}

/** What the viewer's order and the tick boxes on his pending claims do. */
export const ORDER_HELP = "Your claims are decided in this order. Drag a row, or use the arrows. Tick two or more to group them: once a group wins its Most Adds, the rest of it is skipped.";

/** The League tab's Waivers head: what is left to bid, large, over the next run. A league that bids nothing names its system. */
function BidLeft({ ws, data }: { ws: any; data: any }) {
  const left: number | null = usesFaab(ws) ? data?.faabRemaining ?? null : null;
  const next = data?.waivers?.nextRunAt ? `Next run ${fmtWhenEt(data.waivers.nextRunAt)}` : null;
  return (
    <div className="min-w-0 text-[12px] text-muted-foreground">
      <div className="flex items-baseline gap-1.5">
        {left != null ? <><span className="font-display text-[34px] leading-none text-secondary dark:text-foreground">{fmtMoney(left)}</span>{data.bidLimit === "cap_room" ? "of cap room" : "FAAB left"}</> : <span className="text-[13px] font-semibold text-foreground">{waiverSystemsLine(ws)}</span>}
      </div>
      {/* A league on two systems says which decides what; on FAAB alone the number has said it. */}
      {left != null && splitSystems(ws) && <div className="mt-1">{waiverSystemsLine(ws)}</div>}
      {next && <div className="mt-1">{next}</div>}
    </div>
  );
}

const CLAIMS_SHOWN = 10;
/** Decided claims under the day they were decided, newest first, from every team the viewer may read (claimHistory.ts). */
function ClaimsByDate({ ctx, data, ws, fname, pad, pending, onTeam }: { ctx: PanelCtx; data: any; ws: any; fname: (id: string) => string; pad: string; pending: boolean; onTeam?: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const ledger = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/transactions`], enabled: !ctx.isCommissioner });
  const rows = leagueClaimHistory({ claims: data?.claims ?? [], ledger: ledger.data?.transactions ?? [], mine: ctx.myFranchiseId, isCommissioner: ctx.isCommissioner });
  if (!rows.length) return pending || ledger.isLoading ? null : <div className={`${pad} pb-3 text-[13px] text-muted-foreground`}>No claims yet.</div>;
  const names: Record<string, string> = Object.assign({}, ...(ledger.data?.transactions ?? []).map((t: any) => t.payload?.names ?? {}));
  // Who bid on each player, as the server lets this viewer read it; a server that sends none leaves the column out.
  const contests: ClaimContest[] = data?.contests ?? [];
  const contestOf = new Map(contests.flatMap((c) => c.ids.map((id) => [id, c] as const)));
  const team = (id: string) => {
    const pic = <Avatar text={teamInitials(fname(id))} src={ctx.franchises.find((f) => f.id === id)?.logoUrl} size={24} textSize={9} teamId={id} title={fname(id)} />;
    return onTeam ? <button type="button" data-no-touch-target="" aria-label={fname(id)} onClick={() => onTeam(id)} className={`rounded-full ${FOCUS}`}>{pic}</button> : pic;
  };
  return (
    <div className="border-t border-border text-[13px]">
      {claimDays(all ? rows : rows.slice(0, CLAIMS_SHOWN)).map((d) => (
        <div key={d.day}>
          <FrameBand>{fmtIsoMonthDay(d.day)}</FrameBand>
          {d.claims.map((c) => {
            const p = data?.playersById?.[c.playerId] ?? ledger.data?.players?.[c.playerId];
            return (
              <div key={c.id} className={`flex items-center gap-2.5 border-b border-border/70 py-[7px] ${pad}`}>
                {team(c.franchiseId)}
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-1.5"><span className="whitespace-nowrap font-semibold text-primary"><PlayerName id={c.playerId} name={p?.name ?? names[c.playerId] ?? "A player"} noTouchTarget /></span><span className="text-[12px] text-muted-foreground">{posList(p?.positions).join(", ")}</span>{p?.team && <TeamBadge team={p.team} />}</span>
                  {c.note && <span className="block text-[12px] text-muted-foreground">{c.note}</span>}
                </span>
                {contestOf.has(c.id) && <Bidders contest={contestOf.get(c.id)!} player={p?.name ?? names[c.playerId] ?? "this player"} fname={fname} />}
                <span className={c.status === "won" ? "font-semibold text-primary" : "text-muted-foreground"}>{claimStatusLabel(c.status)}</span>
                {ws && usesFaab(ws) && <span className="min-w-[34px] text-right font-bold tabular-nums">{claimHasBid(ws, c) && c.bid != null ? fmtMoney(Number(c.bid)) : ""}</span>}
              </div>
            );
          })}
        </div>
      ))}
      {rows.length > CLAIMS_SHOWN && <div className={`${pad} py-2`}><button type="button" onClick={() => setAll(!all)} className={`text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>{all ? "Show Fewer" : `All ${rows.length} Claims`} <span aria-hidden>{all ? "‹" : "›"}</span></button></div>}
    </div>
  );
}

/** How many teams went for a player, and on hover, focus or a tap, which teams and what each bid. */
export function Bidders({ contest: { bidders }, player, fname, teams = false }: { contest: ClaimContest; player: string; fname: (id: string) => string; /** "2 Teams Bid", as the Waivers screen says it. */ teams?: boolean }) {
  const count = teams ? `${bidders.length} Team${bidders.length === 1 ? "" : "s"} ${bidders.some((b) => b.bid != null) ? "Bid" : "Claimed"}` : `${bidders.length} ${bidders.some((b) => b.bid != null) ? "Bid" : "Claim"}${bidders.length === 1 ? "" : "s"}`;
  return (
    <span className={teams ? "shrink-0 text-[13px] font-semibold text-primary" : "shrink-0 text-[12px] text-muted-foreground"}>
      <HoverPop trigger={count} label={`${count} for ${player}`}>
        <div className="grid grid-cols-[auto_auto_auto] items-baseline gap-x-4 gap-y-1">
          {bidders.map((b) => (
            <Fragment key={b.franchiseId}>
              <span className={b.status === "won" ? "font-semibold" : ""}>{fname(b.franchiseId)}</span>
              <span className={`text-[12px] ${b.status === "won" ? "font-semibold text-primary" : "text-muted-foreground"}`}>{claimStatusLabel(b.status)}</span>
              <span className="text-right font-bold tabular-nums">{b.bid != null ? fmtMoney(b.bid) : ""}</span>
            </Fragment>
          ))}
        </div>
      </HoverPop>
    </span>
  );
}

/** Decided claims, won or lost, one row each: the screen's Claim History, and what Process Claims just decided. */
function ClaimHistoryRows({ rows, data, ws, fname, pad }: { rows: any[]; data: any; ws: any; fname: (id: string) => string; pad: string }) {
  return (
    <>
      {rows.map((c, i) => (
        <div key={c.id} className={`grid min-h-[40px] items-center gap-3 border-b border-border/70 ${pad} py-1.5 ${i % 2 === 1 ? "bg-card" : ""}`} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold"><PlayerName id={c.playerId} name={data.playersById?.[c.playerId]?.name ?? c.playerId} /></div>
            <div className="text-[11px] text-muted-foreground">{fname(c.franchiseId)}{ws && claimHasBid(ws, c) ? ` · bid ${fmtMoney(Number(c.bid))}` : ""}{c.resolvedAt ? ` · ${fmtWhenEt(c.resolvedAt, { month: "short", day: "numeric" })}` : ""}{c.note ? ` · ${c.note}` : ""}</div>
          </div>
          <span className={`text-[11px] font-bold ${c.status === "won" ? "text-primary" : "text-muted-foreground"}`}>{claimStatusLabel(c.status)}</span>
        </div>
      ))}
    </>
  );
}

export function ClaimSheet({ ctx, leagueMode, waivers, minBid, faab, bidLimit, highBids, dropRequired, onClose }: { ctx: PanelCtx; leagueMode: string; waivers: any | null; minBid: number; faab: number | null; /** What `faab` is: FAAB, or a contract league's cap room. */ bidLimit?: BidLimit; highBids: Record<string, { bid: number; team: string }> | null; dropRequired: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToolToast();
  const [q, setQ] = useState("");
  const [target, setTarget] = useState<any | null>(null);
  // The system that decides this player: the waiver mode for one on waivers, the free agent system for a
  // free agent, an add at once while open pickups run. Before a player is picked the sheet speaks for the waiver mode.
  const mode = target ? claimSheetMode(leagueMode, waivers?.freeAgents, !!waivers?.openPickups?.open, waivers?.onWaivers?.[target.id]) : leagueMode;
  const [bid, setBid] = useState(String(minBid));
  const [dropId, setDropId] = useState("");
  const [alts, setAlts] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  // WAIV-12: a first-come add whose player (or drop) has a game under way can run after midnight instead, as on the board.
  const [tomorrow, setTomorrow] = useState<string | null>(null);
  const fas = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/free-agents?q=${encodeURIComponent(q)}`], enabled: q.length >= 2 });
  const mine = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/roster?franchiseId=${ctx.myFranchiseId}`], enabled: !!ctx.myFranchiseId });
  // Speed pass: a claim shows as pending in the list and the sheet closes on the tap; a refusal
  // takes it back out and says why. A continual-mode add waits for the server (it has no pending row to show).
  const claimMove = useOptimisticAction<{ target: any; bid: number; dropId: string; alts: string[]; dropName: string | null }>({
    run: (v) => apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/waivers`, { playerId: v.target.id, bid: mode === "faab" ? v.bid : 0, dropPlayerId: v.dropId || undefined, altDropPlayerIds: v.dropId ? v.alts.filter(Boolean) : undefined }),
    patches: (v) => (ctx.myFranchiseId ? [{ match: exactKey(`/api/hosted/leagues/${ctx.leagueId}/waivers`), patch: (old) => addPendingClaim(old, { franchiseId: ctx.myFranchiseId!, playerId: v.target.id, playerName: v.target.name, bid: mode === "faab" ? v.bid : 0, dropPlayerId: v.dropId || null, dropName: v.dropName }) }] : []),
    settle: (c) => invalidateLeague(c, ctx.leagueId),
    errorTitle: "Not submitted",
    onSuccess: (_r, v) => toast({ title: "Claim submitted", description: `${v.target.name}${mode === "faab" ? ` · ${fmtMoney(v.bid)}` : ""}` }),
    exclusive: true,
  });
  // WAIV-13: protected players and players whose game has started are not drop choices (usePlayerAdds' rule).
  const dropRows = ((mine.data?.roster ?? []) as any[]).filter(droppable);
  // Force a Drop with Each Claim: the server says the same; a team with nobody on its roster has no one to name.
  const needsDrop = !!requiredDropProblem({ requireDrop: dropRequired }, false, (mine.data?.roster ?? []).length);
  const submit = async (effective?: "tomorrow") => {
    if (!target || busy || (needsDrop && !dropId)) return;
    if (mode !== "continual") {
      const dropName = (mine.data?.roster ?? []).find((p: any) => p.playerId === dropId)?.name ?? null;
      if (claimMove.fire({ target, bid: Number(bid) || 0, dropId, alts, dropName })) onClose();
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/fun/roster/move`, { add: target.id, drop: dropId || null, ...(effective ? { effective } : {}) });
      const j = await res.json().catch(() => ({}));
      // X05: a player still on waivers (a drop's or a guillotine cut's hold) comes back as a claim, decided when the hold clears.
      // An add queued for the next day (instant) is still an add, not a claim.
      toast(j?.claimed && !j.instant ? claimReceipt(target.name, j.processAt ?? null) : j?.instant ? { title: `Added ${target.name}`, description: "He joins your roster after midnight Eastern." } : { title: `Added ${target.name}` });
      invalidateLeague(qc, ctx.leagueId);
      onClose();
    } catch (e) {
      // A game under way today: offer the same move effective tomorrow instead of a dead end.
      if (!effective && errCode(e) === "locked") setTomorrow(errMsg(e));
      else toast({ title: "Not submitted", description: errMsg(e), variant: "destructive" });
    }
    finally { setBusy(false); }
  };
  return (
    <Sheet title={mode === "continual" ? "Add a Player" : "Waiver Claim"} onClose={onClose}>
      <div className="grid gap-3">
        <Field label="Player"><input value={target ? target.name : q} onChange={(e) => { setTarget(null); setTomorrow(null); setQ(e.target.value); }} placeholder="Search free agents" className={inputCls} /></Field>
        {!target && (fas.data?.players ?? []).length > 0 && (
          <div className="max-h-44 overflow-y-auto rounded-md border border-border">
            {fas.data.players.slice(0, 12).map((p: any) => (
              <button key={p.id} type="button" onClick={() => setTarget(p)} className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-[13px]">
                <span>{p.name}{p.rank != null && <span className="ml-1.5 text-[10px] text-primary">#{p.rank}</span>}</span><span className="text-[11px] text-muted-foreground">{(p.positions ?? []).join("/")} {p.team ?? ""}</span>
              </button>
            ))}
          </div>
        )}
        {target && mode === "faab" && <Field label={`Bid${faab != null ? ` (${bidLeftShort(faab, bidLimit)})` : ""}`} hint={highBids ? faabClaimLine(highBids[target.id] ?? null).trim() : undefined}><input type="number" min={minBid} value={bid} onChange={(e) => setBid(e.target.value)} className={inputCls} /></Field>}
        {target && <Field label={needsDrop ? "Drop" : "Drop (Optional)"}><Select value={dropId} onChange={(v) => { setDropId(v); setTomorrow(null); setAlts((a) => a.filter((x) => x && x !== v)); }}><option value="">{needsDrop ? "Choose a player to drop" : "No drop"}</option>{dropRows.map((p: any) => <option key={p.playerId} value={p.playerId}>{p.name ?? p.playerId}</option>)}</Select></Field>}
        {/* Alternate drops: tried in order when the first drop is gone by the time claims run. */}
        {target && mode !== "continual" && dropId && Array.from({ length: Math.min(MAX_ALT_DROPS, alts.length + 1) }, (_, k) => (
          <Field key={k} label={`Alternate Drop ${k + 1} (optional)`} help={k === 0 ? "alternateDrops" : undefined} hint={k === 0 ? "Used in order if your first drop is no longer on your roster when claims run." : undefined}>
            <Select value={alts[k] ?? ""} onChange={(v) => setAlts((a) => (v ? [...a.slice(0, k), v, ...a.slice(k + 1)] : a.slice(0, k)).filter(Boolean))}>
              <option value="">None</option>
              {dropRows.filter((p: any) => p.playerId !== dropId && !alts.some((x, j) => j !== k && x === p.playerId)).map((p: any) => <option key={p.playerId} value={p.playerId}>{p.name ?? p.playerId}</option>)}
            </Select>
          </Field>
        ))}
        {tomorrow && <div role="status" className="rounded-md border border-orange-500/50 bg-orange-500/5 px-3 py-2 text-[12px] text-orange-800 dark:text-orange-300">{tomorrow} The move can run after midnight Eastern instead.</div>}
        <SheetActions className="">
          <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
          {tomorrow
            ? <BigButton onClick={() => void submit("tomorrow")} disabled={busy || !target || (needsDrop && !dropId)}>{busy ? "Working" : "Add effective tomorrow"}</BigButton>
            : <BigButton onClick={() => void submit()} disabled={busy || !target || (needsDrop && !dropId)}>{busy ? "Working" : mode === "continual" ? "Add" : "Submit claim"}</BigButton>}
        </SheetActions>
      </div>
    </Sheet>
  );
}

/** The commissioner arranges a rolling league's waiver order: arrows per team, or a preset. The
 *  order stands until the next winning claim sends that team to the bottom.
 */
export function WaiverOrderSheet({ ctx, current, fname, onClose }: { ctx: PanelCtx; current: string[]; fname: (id: string) => string; onClose: () => void }) {
  return <Sheet title="Waiver Order" onClose={onClose}><WaiverOrderForm ctx={ctx} current={current} fname={fname} onDone={onClose} /></Sheet>;
}

/**
 * The waiver order itself, in the Waivers screen's sheet (`onDone` closes it after a save, with Cancel beside Save) and
 * under its Commissioner Tools row (Round 2, Dec 13 2026), where it stays open and says Saved in place.
 */
export function WaiverOrderForm({ ctx, current, fname, onDone }: { ctx: PanelCtx; current: string[]; fname: (id: string) => string; onDone?: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToolToast();
  const [order, setOrder] = useState<string[]>(current);
  const [busy, setBusy] = useState(false);
  const move = (i: number, dir: -1 | 1) => setOrder((o) => { const n = [...o]; const j = i + dir; if (j < 0 || j >= n.length) return o; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const save = async (body: { order?: string[]; preset?: string }, label: string) => {
    setBusy(true);
    try {
      await apiRequest("PUT", `/api/hosted/leagues/${ctx.leagueId}/waivers/priority`, body);
      toast({ title: "Waiver order saved", description: label });
      invalidateLeague(qc, ctx.leagueId);
      onDone?.();
    } catch (e) { toast({ title: "Order not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const saveOff = busy || order.join() === current.join();
  return (
    <div className="grid gap-3">
      <div className="text-[12px] text-muted-foreground">Number 1 wins when two teams claim the same player. A team that wins a claim drops to the bottom.</div>
      <div className="flex flex-wrap gap-2">
        <SmallButton variant="outline" disabled={busy} onClick={() => save({ preset: "reverse_standings" }, "Reverse standings")}>Reverse Standings</SmallButton>
        <SmallButton variant="outline" disabled={busy} onClick={() => save({ preset: "reverse_draft" }, "Reverse draft order")}>Reverse Draft Order</SmallButton>
      </div>
      <ol className="rounded-md border border-border bg-background">
        {order.map((id, i) => (
          <li key={id} className="flex min-h-[44px] items-center gap-2 border-b border-border/70 px-2.5 last:border-b-0">
            <span className="w-6 text-right text-[13px] font-bold tabular-nums">{i + 1}</span>
            <span className="min-w-0 flex-1 text-[13px] font-semibold [overflow-wrap:anywhere]">{fname(id)}</span>
            <SmallButton size="xs" variant="ghost" disabled={busy || i === 0} onClick={() => move(i, -1)}><span aria-label={`Move ${fname(id)} up`}>{UP}</span></SmallButton>
            <SmallButton size="xs" variant="ghost" disabled={busy || i === order.length - 1} onClick={() => move(i, 1)}><span aria-label={`Move ${fname(id)} down`}>{DOWN}</span></SmallButton>
          </li>
        ))}
      </ol>
      <ToolLineSlot />
      {onDone ? (
        <SheetActions className="">
          <BigButton variant="outline" onClick={onDone}>Cancel</BigButton>
          <BigButton onClick={() => save({ order }, "Set by the commissioner")} disabled={saveOff}>{busy ? "Working" : "Save Order"}</BigButton>
        </SheetActions>
      ) : (
        <div className="tool-acts"><button type="button" className="shf-btn" onClick={() => void save({ order }, "Set by the commissioner")} disabled={saveOff}>{busy ? "Working" : "Save Order"}</button></div>
      )}
    </div>
  );
}

/** The commissioner adds to or takes from a team's FAAB. A negative amount takes; the balance may go below zero. */
export function FaabAdjustSheet({ ctx, fname, onClose }: { ctx: PanelCtx; fname: (id: string) => string; onClose: () => void }) {
  return <Sheet title="Adjust FAAB" onClose={onClose}><FaabAdjustForm ctx={ctx} fname={fname} onDone={onClose} /></Sheet>;
}

/**
 * Adjust FAAB itself, in the Waivers screen's sheet (`onDone` closes it after a save) and under its Commissioner Tools
 * row (Round 2, Dec 13 2026), where it stays open, says Saved in place and offers Undo for the adjustment just made: the
 * opposite adjustment (faabAdjustUndo), sent as any adjustment is. A save with no amount outlines the Amount box.
 */
export function FaabAdjustForm({ ctx, fname, onDone }: { ctx: PanelCtx; fname: (id: string) => string; onDone?: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToolToast();
  const offerUndo = useToolUndo();
  const [franchiseId, setFranchiseId] = useState(ctx.franchises[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [season, setSeason] = useState("this");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [amountBad, setAmountBad] = useState(false);
  // What each team has left this season and next (the propose sheet's read), for the line over the fields.
  const left = useQuery<{ season: number; nextSeason: number; teams: { franchiseId: string; thisSeason: number; nextSeason: number }[] }>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/faab`] });
  const team = left.data?.teams.find((t) => t.franchiseId === franchiseId);
  const n = Number(amount);
  const send = async (body: { franchiseId: string; amount: number; season?: number; reason?: string }) => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/faab/adjust`, body);
      const j = await r.json();
      toast({ title: "FAAB adjusted", description: `${fname(body.franchiseId)} now has ${fmtMoney(j.remaining)} for ${j.season}` });
      invalidateLeague(qc, ctx.leagueId);
      return j as { franchiseId: string; amount: number; season: number };
    } catch (e) { toast({ title: "Not adjusted", description: errMsg(e), variant: "destructive" }); return null; }
    finally { setBusy(false); }
  };
  const submit = async () => {
    if (!faabAdjustAmountOk(n) || !amount.trim()) {
      setAmountBad(true);
      toast({ title: FAAB_ADJUST_WORDS.notSaved, description: FAAB_ADJUST_WORDS.notSavedWhy, variant: "destructive" });
      return;
    }
    const body: { franchiseId: string; amount: number; season?: number; reason?: string } = { franchiseId, amount: n, reason: reason.trim() || undefined };
    if (season === "next" && ctx.seasonYear) body.season = Number(ctx.seasonYear) + 1;
    const done = await send(body);
    if (!done) return;
    if (onDone) { onDone(); return; }
    setAmount(""); setReason("");
    offerUndo?.(() => void send(faabAdjustUndo(done)));
  };
  const nowLine = team && left.data ? faabLeftLine(fname(franchiseId), season === "next" ? team.nextSeason : team.thisSeason, faabBudgetOf(ctx.settings), season === "next" ? left.data.nextSeason : left.data.season) : null;
  const fields = (
    <>
      <Field label="Team"><Select value={franchiseId} onChange={setFranchiseId}>{ctx.franchises.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select></Field>
      <Field label="Amount" hint={onDone ? "A positive amount adds dollars, a negative one takes them away. A team can go below zero." : "A minus takes dollars away."} error={amountBad ? FAAB_ADJUST_WORDS.amountProblem : undefined}>
        <input type="number" step="1" value={amount} onChange={(e) => { setAmount(e.target.value); setAmountBad(false); }} placeholder="10 or -10" aria-invalid={amountBad || undefined} className={`${inputCls} ${amountBad ? inputErrCls : ""}`} />
      </Field>
      {!!ctx.seasonYear && <Field label="Season"><Select value={season} onChange={setSeason}><option value="this">{ctx.seasonYear}</option><option value="next">{Number(ctx.seasonYear) + 1}</option></Select></Field>}
      <Field label="Reason (Optional)" hint={onDone ? "Shown in the league feed and the audit log." : undefined}><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder={onDone ? undefined : "Shown in the league feed"} className={inputCls} /></Field>
    </>
  );
  if (onDone) {
    return (
      <div className="grid gap-3">
        {nowLine && <div className="text-[12.5px]">{nowLine}</div>}
        {fields}
        <SheetActions className="">
          <BigButton variant="outline" onClick={onDone}>Cancel</BigButton>
          <BigButton onClick={submit} disabled={busy || !franchiseId}>{busy ? "Working" : "Save Adjustment"}</BigButton>
        </SheetActions>
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      {nowLine && <div className="tool-now">{nowLine}</div>}
      <div className="tool-grid2">{fields}</div>
      <ToolLineSlot />
      <div className="tool-acts"><button type="button" className="shf-btn" onClick={() => void submit()} disabled={busy || !franchiseId}>{busy ? "Working" : "Save Adjustment"}</button></div>
    </div>
  );
}

/** Process Claims under its Commissioner Tools row (Round 2): the screen's own run, then the claims it decided, won or lost. */
export function ProcessClaimsTool({ ctx }: { ctx: PanelCtx }) {
  const { data, isLoading, history, busy, process, tools, ws, fname } = useWaiversPanel(ctx);
  const [before, setBefore] = useState<ReadonlySet<string> | null>(null);
  const run = async () => { setBefore(new Set(history.map((c) => c.id))); await process(); };
  const decided = before ? claimsDecidedByRun(before, history) : [];
  if (isLoading) return <Loading pad="" />;
  return (
    <div className="grid gap-3">
      {ws && <div className="tool-now">{waiverSystemsLine(ws)}{data?.waivers?.nextRunAt ? `. Next run ${fmtWhenEt(data.waivers.nextRunAt)}.` : "."}</div>}
      <ToolLineSlot />
      {before && !busy && (decided.length > 0
        ? <div className="tool-list"><ClaimHistoryRows rows={decided} data={data} ws={ws} fname={fname} pad="px-3" /></div>
        : <div className="text-[12.5px] text-muted-foreground">No claims were decided.</div>)}
      <div className="tool-acts">
        {!tools.run && <span className="grow">No claims are waiting.</span>}
        <button type="button" className="shf-btn" disabled={busy || !tools.run} onClick={() => void run()}>{busy ? "Working" : "Process Claims"}</button>
      </div>
    </div>
  );
}

/** Set Waiver Order under its Commissioner Tools row: the league's order as the Waivers screen reads it. */
export function WaiverOrderTool({ ctx }: { ctx: PanelCtx }) {
  const { data, isLoading, fname } = useWaiversPanel(ctx);
  if (isLoading || !data) return <Loading pad="" />;
  const current = (data.waivers?.priority ?? []) as string[];
  return <WaiverOrderForm key={current.join()} ctx={ctx} current={current} fname={fname} />;
}

/** Adjust FAAB under its Commissioner Tools row. */
export function FaabAdjustTool({ ctx }: { ctx: PanelCtx }) {
  return <FaabAdjustForm ctx={ctx} fname={teamNamer(ctx)} />;
}
