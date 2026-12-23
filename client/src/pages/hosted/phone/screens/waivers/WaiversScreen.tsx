/**
 * Spec block `waivers` (Waivers and Claims): three tiles (FAAB left or the waiver spot, the next run, your claims), Claim
 * a Player full width, Your Claims and Pending on Your Team as cards with a quiet one-line empty state. Claims keep
 * today's order arrows, Edit and Cancel; each is a player row with the bid and drop under the name.
 *
 * Everything runs through today's code: useWaiversPanel (fun/WaiversPanel.tsx: the read, the order, groups, Process
 * Claims), useClaimCancel and pendingMoveParts (fun/PendingMoves.tsx), and today's sheets (Claim, Edit Claim, Waiver
 * Order, Adjust FAAB), drawn outside the kit's scope (CODEMAP section 4).
 */
import "./waivers.css";
import type { ReactNode } from "react";
import { bestBallLeagueOn, BEST_BALL_MOVES_CLOSED } from "@shared/hosted/bestBallLeague";
import { claimHasBid, claimStatusLabel, highBidsInOrder, isQueuedNote, usesFaab, waiverOrderShown, DROP_NOTE, INSTANT_NOTE, WON_NOTE } from "@shared/hosted/waivers";
import { maxAddsCap } from "@shared/hosted/claimGroups";
import { fmtWhenEt } from "@shared/hosted/etTime";
import { screenEmptyLine } from "../../../fun/leagueScreens";
import { draftHubShows } from "@shared/hosted/draftHub";
import type { PanelCtx } from "../../../fun/TradesPanel";
import { ClaimSheet, FaabAdjustSheet, WaiverOrderSheet, useWaiversPanel } from "../../../fun/WaiversPanel";
import { EditClaimSheet, claimBidOn, claimPlayerName, pendingMoveKind, pendingMoveParts, useClaimCancel } from "../../../fun/PendingMoves";
import { HostedCard, HostedPlayerRow, HostedRoot, Kpis, SectionHead, usd } from "../../primitives/HostedKit";
import type { HostedScreenProps } from "../../types";
import { claimsHeadNote, runTile } from "./waiverWords";
import { clsx as cx } from "clsx";

/** The spec's empty line inside a card. */
const Empty = ({ children }: { children: ReactNode }) => <div className="onl" style={{ padding: "14px 12px" }}>{children}</div>;

export function WaiversScreen({ ctx, today }: HostedScreenProps) {
  const pctx: PanelCtx = ctx.d.ctx;
  // Today's screen note (a pre-draft league, say) stands in for the screen, as DynastyPhone draws it.
  const note = screenEmptyLine("waivers", { hasTeam: !!ctx.myFranchiseId, h2h: ctx.h2h, draftHub: draftHubShows(ctx.meta), preDraft: ctx.meta?.preDraft });
  if (note) return <>{today}</>;
  // A best ball league makes no moves (W018): one closed line, and no waivers read.
  if (bestBallLeagueOn(pctx.settings)) return <HostedRoot><div className="body" style={{ paddingTop: 10 }}><HostedCard><Empty>{BEST_BALL_MOVES_CLOSED}</Empty></HostedCard></div></HostedRoot>;
  return <WaiversBody ctx={pctx} />;
}

/** One claim of mine: the player row, the facts under the name, and its order arrows, Edit and Cancel. */
function ClaimRow({ ctx, data, c, pos, count, onMove, onEdit, picked, onPick, grouped, team, acts = true }: {
  ctx: PanelCtx; data: any; c: any; pos: number | null; count: number; onMove?: (dir: -1 | 1) => void; onEdit: () => void;
  picked?: boolean; onPick?: () => void; grouped?: boolean;
  /** Another team's claim: its team leads line 2. */
  team?: string;
  /** Edit and Cancel: always on your own; on another team's only for the commissioner (the server decides who may). */
  acts?: boolean;
}) {
  const name = (id: string | null | undefined) => claimPlayerName(data, id);
  const { confirming, setConfirming, cancel } = useClaimCancel(ctx.leagueId, c, name);
  const pid = c.note === DROP_NOTE ? c.dropPlayerId ?? c.playerId : c.playerId;
  const p = data?.playersById?.[pid] ?? {};
  const bid = claimBidOn(data, c) && c.note !== INSTANT_NOTE && c.bid != null ? usd(Number(c.bid)) : undefined;
  // The bid shows once, on the row's right.
  const facts = pendingMoveParts(data, c).filter((f) => !(bid && f.bid));
  const signs = data?.signsAt?.[c.id];
  const alts: string[] = data?.waivers?.claimAltDrops?.[c.id] ?? [];
  const detail = [...facts.map((f) => f.text), ...(signs ? [`Signs at ${signs}`] : []), ...(alts.length ? [`Else ${alts.map(name).join(", else ")}`] : [])].join(" · ");
  const order = onMove && count > 1;
  return (
    <div className={cx("hwv-claim", c.optimistic && "hwv-opt", grouped && "hwv-in")}>
      <HostedPlayerRow slot={pos != null && count > 1 ? pos + 1 : undefined} name={name(pid)} playerId={pid} club={p.team ?? undefined} pos={(p.positions ?? []).join(", ")}
        meta={[...(team ? [team] : []), pendingMoveKind(c.note)]}
        right={bid} detail={detail || undefined} />
      {(c.note === WON_NOTE ? acts && !!team : acts) && !c.optimistic && (
        <div className={cx("hwv-acts", order && "ord")}>
          {order && <button type="button" className="btn out sm" disabled={pos === 0} onClick={() => onMove!(-1)} aria-label={`Move ${name(pid)} up`}>↑</button>}
          {order && <button type="button" className="btn out sm" disabled={pos === count - 1} onClick={() => onMove!(1)} aria-label={`Move ${name(pid)} down`}>↓</button>}
          {confirming ? (<>
            <button type="button" className="btn out sm" onClick={() => setConfirming(false)}>Keep It</button>
            <button type="button" className="btn sm" onClick={() => void cancel()}>Confirm Cancel</button>
          </>) : (<>
            {c.note !== DROP_NOTE && c.note !== WON_NOTE ? <button type="button" className="btn out sm" onClick={onEdit}>Edit</button> : <span />}
            <button type="button" className="btn out sm" onClick={() => setConfirming(true)}>Cancel</button>
          </>)}
        </div>
      )}
      {onPick && (
        <label className="hwv-pick"><input type="checkbox" checked={!!picked} onChange={onPick} /> Pick for a group</label>
      )}
    </div>
  );
}

function WaiversBody({ ctx }: { ctx: PanelCtx }) {
  const w = useWaiversPanel(ctx);
  const { data, ws, minePending, otherPending, history } = w;
  const faab = !!ws && usesFaab(ws);
  const priority: string[] = data?.waivers?.priority ?? [];
  const spot = ctx.myFranchiseId ? priority.indexOf(ctx.myFranchiseId) : -1;
  // Claims decided at a run; the queued adds and drops (next day) sit under Pending on Your Team.
  const claims = minePending.filter((c: any) => !isQueuedNote(c.note));
  const queued = minePending.filter((c: any) => isQueuedNote(c.note));
  const capRoom = data?.bidLimit === "cap_room";
  const first = faab && data?.faabRemaining != null
    ? { value: usd(data.faabRemaining), label: capRoom ? "Cap Room" : "FAAB Left" }
    : spot >= 0 && waiverOrderShown(ws?.mode) ? { value: `#${spot + 1}`, label: "Waiver Spot" } : null;
  // A viewer without a team (a commissioner who does not play, a visitor) has no budget, claims or pending moves of his own.
  const hasTeam = !!ctx.myFranchiseId;
  // Adds and claims closed (Offseason Mode): no run to name, and the server's sentence stands in for the claim button.
  const addsClosed: string | null = data?.addsClosed ?? null;
  const tiles = [...(first && hasTeam ? [first] : []), ...(addsClosed ? [] : [{ value: runTile(data?.waivers?.nextRunAt), label: "Next Run, ET" }]), ...(hasTeam ? [{ value: String(claims.length), label: "Your Claims" }] : [])];
  // A claim's place moves within the claims; the queued moves keep theirs in the whole order (stepClaimOrder).
  const move = (id: string, dir: -1 | 1) => w.moveClaim(id, dir, (c) => !!c && !isQueuedNote(c.note));
  const groupHead = (c: any) => {
    const g = w.groupOf(c.id);
    if (!g || claims.find((x: any) => g.claimIds.includes(x.id))?.id !== c.id) return null;
    const gi = w.myGroups.indexOf(g);
    return (
      <div className="hwv-group" key={`g${g.id}`}>
        <b>{g.name || `Group ${gi + 1}`}</b>
        <label className="xs">Most Adds <select aria-label="Most Adds" value={String(g.maxAdds)} onChange={(e) => w.setMax(g.id, e.target.value)}>{Array.from({ length: maxAddsCap(g.claimIds.length) }, (_, k) => <option key={k} value={String(k + 1)}>{k + 1}</option>)}</select></label>
        <button type="button" className="btn out sm" onClick={() => w.ungroup(g.id)}>Ungroup</button>
      </div>
    );
  };
  const fname = w.fname;
  const name = (id: string | null | undefined) => claimPlayerName(data, id);
  const continual = ws?.mode === "continual";
  return (
    <>
      <HostedRoot>
        <div className="body">
          <Kpis n={tiles.length} items={tiles} />
          {ctx.myFranchiseId && !addsClosed && <div className="pad"><button type="button" className="btn full" onClick={() => w.setClaiming(true)}>{continual ? "Add a Player" : "Claim a Player"}</button></div>}
          {addsClosed && <div className="onl">{addsClosed}</div>}
          {ctx.isCommissioner && (w.tools.faab || w.tools.run || (w.tools.order && priority.length > 0 && waiverOrderShown(ws?.mode))) && (
            <div className="btnrow hwv-commish">
              {w.tools.faab && <button type="button" className="btn out" onClick={() => w.setAdjusting(true)}>Adjust FAAB</button>}
              {w.tools.run && <button type="button" className="btn out" disabled={w.busy} onClick={() => void w.process()}>Process Claims</button>}
              {w.tools.order && priority.length > 0 && waiverOrderShown(ws?.mode) && <button type="button" className="btn out" onClick={() => w.setOrdering(true)}>Set Order</button>}
            </div>
          )}
          {data?.waivers?.openPickups?.line && <div className="onl">{data.waivers.openPickups.line}</div>}
          {priority.length > 0 && waiverOrderShown(ws?.mode) && <div className="onl">Waiver order: {priority.map((id, i) => `${i + 1}. ${fname(id)}`).join("  ")}</div>}
          {data?.waivers?.freeAgentPriority?.length > 0 && <div className="onl">Free agent order: {(data.waivers.freeAgentPriority as string[]).map((id, i) => `${i + 1}. ${fname(id)}`).join("  ")}</div>}

          {!hasTeam && (w.isLoading || w.error || (otherPending.length === 0 && history.length === 0)) && (
            <HostedCard style={{ marginTop: 10 }}>
              {w.isLoading ? <Empty>Loading the claims.</Empty>
                : w.error ? <Empty>The claims did not load. <button type="button" className="link" onClick={() => void w.refetch()}>Try Again</button></Empty>
                : <Empty>No claims to show yet.</Empty>}
            </HostedCard>
          )}
          {hasTeam && (<>
          <SectionHead level={3} title="Your Claims" meta={claimsHeadNote(ws?.runDays)} />
          <HostedCard>
            {w.isLoading ? <Empty>Loading the claims.</Empty>
              : w.error ? <Empty>The claims did not load. <button type="button" className="link" onClick={() => void w.refetch()}>Try Again</button></Empty>
              : claims.length === 0 ? <Empty>No claims yet. Claims you make from Players show here with their bid and drop, and can be reordered.</Empty>
              : claims.map((c: any, i: number) => (
                <div key={c.id}>
                  {groupHead(c)}
                  <ClaimRow ctx={ctx} data={data} c={c} pos={i} count={claims.length} onMove={(dir) => move(c.id, dir)} onEdit={() => w.setEditing(c)}
                    grouped={!!w.groupOf(c.id)} picked={w.picked.includes(c.id)} onPick={claims.length > 1 ? () => w.togglePick(c.id) : undefined} />
                </div>
              ))}
            {w.picked.length >= 2 && (
              <div className="hwv-mk">
                <input className="srch" value={w.groupName} maxLength={40} onChange={(e) => w.setGroupName(e.target.value)} placeholder="Group name (optional)" aria-label="Group name" />
                <label className="xs">Most Adds <select value={w.groupMax} onChange={(e) => w.setGroupMax(e.target.value)}>{Array.from({ length: maxAddsCap(w.picked.length) }, (_, k) => <option key={k} value={String(k + 1)}>{k + 1}</option>)}</select></label>
                <div className="btnrow" style={{ padding: 0 }}>
                  <button type="button" className="btn out" onClick={() => w.setPicked([])}>Clear</button>
                  <button type="button" className="btn" onClick={() => void w.makeGroup()}>Group {w.picked.length} Claims</button>
                </div>
              </div>
            )}
          </HostedCard>
          {claims.length > 1 && <div className="onl" style={{ paddingTop: 8 }}>Tick two or more to group them: once a group wins its Most Adds, the rest of it is skipped.</div>}

          <SectionHead level={3} title="Pending on Your Team" meta="" />
          <HostedCard>
            {queued.length === 0 ? <Empty>Nothing pending.</Empty>
              : queued.map((c: any) => <ClaimRow key={c.id} ctx={ctx} data={data} c={c} pos={null} count={1} onEdit={() => w.setEditing(c)} />)}
          </HostedCard>
          </>)}

          {otherPending.length > 0 && (<>
            <SectionHead level={3} title="Other Teams' Claims" meta="" />
            <HostedCard>
              {otherPending.map((c: any) => <ClaimRow key={c.id} ctx={ctx} data={data} c={c} pos={null} count={1} team={fname(c.franchiseId)} acts={ctx.isCommissioner} onEdit={() => w.setEditing(c)} />)}
            </HostedCard>
          </>)}

          {Object.keys(data?.highBids ?? {}).length > 0 && (<>
            <SectionHead level={3} title="Pending High Bids" meta="Bid" />
            <HostedCard>
              {highBidsInOrder(data.highBids as Record<string, { bid: number; franchiseId: string; team: string }>).map(([id, high]) => {
                const p = data?.playersById?.[id] ?? {};
                return <HostedPlayerRow key={id} name={name(id)} playerId={id} club={p.team ?? undefined} pos={(p.positions ?? []).join(", ")} meta={[high.team]} right={usd(high.bid)} />;
              })}
            </HostedCard>
          </>)}

          {history.length > 0 && (<>
            <SectionHead level={3} title="Claim History" meta={faab ? "Bid" : ""} />
            <HostedCard>
              {history.map((c: any) => {
                const p = data?.playersById?.[c.playerId] ?? {};
                return <HostedPlayerRow key={c.id} name={name(c.playerId)} playerId={c.playerId} club={p.team ?? undefined} pos={(p.positions ?? []).join(", ")}
                  meta={[fname(c.franchiseId), <span key="s" className={cx("tag", c.status === "won" && "g")}>{claimStatusLabel(c.status)}</span>]}
                  right={ws && claimHasBid(ws, c) && c.bid != null ? usd(Number(c.bid)) : undefined}
                  detail={[c.resolvedAt ? fmtWhenEt(c.resolvedAt, { month: "short", day: "numeric" }).replace(/ ET$/, "") : null, c.note].filter(Boolean).join(" · ") || undefined} />;
              })}
            </HostedCard>
          </>)}
        </div>
      </HostedRoot>
      {w.ordering && <WaiverOrderSheet ctx={ctx} current={priority} fname={fname} onClose={() => w.setOrdering(false)} />}
      {w.adjusting && <FaabAdjustSheet ctx={ctx} fname={fname} onClose={() => w.setAdjusting(false)} />}
      {w.editing && <EditClaimSheet leagueId={ctx.leagueId} franchiseId={w.editing.franchiseId} claim={w.editing} faab={!!ws && claimHasBid(ws, w.editing) && w.editing.note !== INSTANT_NOTE} minBid={Number(ws?.minBid ?? 0)} faabLeft={w.editing.franchiseId === ctx.myFranchiseId ? data?.faabRemaining ?? null : null} bidLimit={data?.bidLimit} playerName={name(w.editing.playerId)} alts={w.altDrops[w.editing.id] ?? []} onClose={() => w.setEditing(null)} />}
      {w.claiming && <ClaimSheet ctx={ctx} leagueMode={ws?.mode ?? "faab"} waivers={data?.waivers ?? null} minBid={ws?.minBid ?? 0} faab={data?.faabRemaining ?? null} bidLimit={data?.bidLimit} highBids={data?.highBids ?? null} dropRequired={!!ws?.requireDrop} onClose={() => w.setClaiming(false)} />}
    </>
  );
}
