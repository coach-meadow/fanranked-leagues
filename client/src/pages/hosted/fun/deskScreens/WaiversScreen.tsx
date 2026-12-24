/**
 * Waivers, the full screen on a computer: every claim a player was won with, by date, beside the
 * viewer's own claims and what each team has left to bid. The reads and every move are the Waivers panel's own
 * (useWaiversPanel), so claiming, ordering, grouping, editing and the commissioner's tools work as they do there.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { bestBallLeagueOn, BEST_BALL_MOVES_CLOSED } from "@shared/hosted/bestBallLeague";
import { claimDays, claimResults, leagueClaimHistory, type ClaimContest } from "@shared/hosted/claimHistory";
import { maxAddsCap } from "@shared/hosted/claimGroups";
import { claimHasBid, claimStatusLabel, faabBudgetOf, faabUsed, highBidsInOrder, INSTANT_NOTE, usesFaab, waiverOrderShown, waiverSystemsLine, WON_NOTE } from "@shared/hosted/waivers";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";
import { TeamBadge } from "@/components/ui/team-badge";
import { Avatar, DOWN, fmtDay, fmtMoney, fmtWhenEt, FOCUS, LoadError, Loading, posList, SmallButton, UP } from "../AppShell";
import { Card, CardHead, DeskTable } from "../DesktopShell";
import { FrameBand, LeagueFrameProvider, MY_ROW } from "../leagueFrame";
import { TeamMark } from "../leagueTeamParts";
import { EditClaimSheet, pendingMoveParts, useClaimCancel } from "../PendingMoves";
import { PlayerName } from "../PlayerCard";
import { Field, smallInputCls } from "../Sheet";
import { teamInitials } from "../teamInitials";
import type { PanelCtx } from "../TradesPanel";
import { useTeamActivity } from "../useTeamActivity";
import { Bidders, ClaimSheet, FaabAdjustSheet, ORDER_HELP, useWaiversPanel, WaiverOrderSheet } from "../WaiversPanel";
import { Big } from "./parts";

type Props = { ctx: PanelCtx; back: ReactNode; onTeam: (id: string) => void };
type Panel = ReturnType<typeof useWaiversPanel>;

export function WaiversScreen(props: Props) {
  // A best ball league makes no moves (W018): one closed line, and no waivers read.
  if (bestBallLeagueOn(props.ctx.settings)) return <Card><CardHead title="Waivers" right={props.back} /><div className="px-5 py-3.5 text-[13px] text-muted-foreground">{BEST_BALL_MOVES_CLOSED}</div></Card>;
  return <Body {...props} />;
}

function Body({ ctx, back, onTeam }: Props) {
  const w = useWaiversPanel(ctx);
  const { data, ws, fname } = w;
  const logoOf = (id: string) => ctx.franchises.find((f) => f.id === id)?.logoUrl;
  const highBids = highBidsInOrder((data?.highBids ?? {}) as Record<string, { bid: number; franchiseId: string; team: string }>);
  const order: string[] = data?.waivers?.priority ?? [];
  const freeOrder: string[] = data?.waivers?.freeAgentPriority ?? [];
  const showOrder = order.length > 0 && waiverOrderShown(ws?.mode);
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
      <div className="min-w-0">
        <Card>
          <CardHead title="Waivers" right={back} />
          {w.isLoading ? <Loading pad="px-5" /> : w.error ? <LoadError pad="px-5" error={w.error} retry={() => w.refetch()} /> : <Results ctx={ctx} data={data} ws={ws} fname={fname} logoOf={logoOf} onTeam={onTeam} />}
        </Card>
      </div>
      <LeagueFrameProvider value="open">
        <div className="min-w-0">
          {ws && <ClaimsCard ctx={ctx} w={w} />}
          {highBids.length > 0 && (
            <Card>
              <CardHead title="Pending High Bids" />
              {highBids.map(([id, high]) => (
                <div key={id} className="flex items-center gap-2.5 border-b border-border/70 py-2 last:border-b-0">
                  <span className="min-w-0 flex-1"><Player data={data} id={id} /><span className="block text-[12px] text-muted-foreground">{high.team}</span></span>
                  <span className="text-[15px] font-bold tabular-nums">{fmtMoney(high.bid)}</span>
                </div>
              ))}
            </Card>
          )}
          {ws && usesFaab(ws) && <FaabCard ctx={ctx} onAdjust={ctx.isCommissioner && w.tools.faab ? () => w.setAdjusting(true) : undefined} logoOf={logoOf} onTeam={onTeam} />}
          {showOrder && <OrderCard title="Waiver Order" ids={order} ctx={ctx} fname={fname} logoOf={logoOf} onTeam={onTeam} right={ctx.isCommissioner && w.tools.order ? <SmallButton size="xs" variant="outline" onClick={() => w.setOrdering(true)}>Set Order</SmallButton> : undefined} />}
          {freeOrder.length > 0 && <OrderCard title="Free Agent Order" ids={freeOrder} ctx={ctx} fname={fname} logoOf={logoOf} onTeam={onTeam} />}
        </div>
      </LeagueFrameProvider>
      {w.ordering && <WaiverOrderSheet ctx={ctx} current={order} fname={fname} onClose={() => w.setOrdering(false)} />}
      {w.adjusting && <FaabAdjustSheet ctx={ctx} fname={fname} onClose={() => w.setAdjusting(false)} />}
      {w.editing && <EditClaimSheet leagueId={ctx.leagueId} franchiseId={w.editing.franchiseId} claim={w.editing} faab={!!ws && claimHasBid(ws, w.editing) && w.editing.note !== INSTANT_NOTE} minBid={Number(ws?.minBid ?? 0)} faabLeft={w.editing.franchiseId === ctx.myFranchiseId ? data?.faabRemaining ?? null : null} bidLimit={data?.bidLimit} playerName={data?.playersById?.[w.editing.playerId]?.name ?? w.editing.playerId} alts={w.altDrops[w.editing.id] ?? []} onClose={() => w.setEditing(null)} />}
      {w.claiming && <ClaimSheet ctx={ctx} leagueMode={ws?.mode ?? "faab"} waivers={data?.waivers ?? null} minBid={ws?.minBid ?? 0} faab={data?.faabRemaining ?? null} bidLimit={data?.bidLimit} highBids={data?.highBids ?? null} dropRequired={!!ws?.requireDrop} onClose={() => w.setClaiming(false)} />}
    </div>
  );
}

/** A player's name in green, his positions and his club. `p` stands in where the waivers read does not know him. */
function Player({ data, id, p: given, name }: { data: any; id: string; p?: any; name?: string }) {
  const p = data?.playersById?.[id] ?? given;
  return <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px]"><span className="whitespace-nowrap font-semibold text-primary"><PlayerName id={id} name={p?.name ?? name ?? "A player"} /></span><span className="text-[12px] text-muted-foreground">{posList(p?.positions).join(", ")}</span>{p?.team && <TeamBadge team={p.team} />}</span>;
}

const SHOWN = 20;
function Results({ ctx, data, ws, fname, logoOf, onTeam }: { ctx: PanelCtx; data: any; ws: any; fname: (id: string) => string; logoOf: (id: string) => string | null | undefined; onTeam: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const ledger = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/transactions`], enabled: !ctx.isCommissioner });
  const contests: ClaimContest[] = data?.contests ?? [];
  const rows = claimResults(leagueClaimHistory({ claims: data?.claims ?? [], ledger: ledger.data?.transactions ?? [], mine: ctx.myFranchiseId, isCommissioner: ctx.isCommissioner }), contests);
  if (!rows.length) return ledger.isLoading ? <Loading pad="px-5" /> : <div className="px-5 py-3.5 text-[13px] text-muted-foreground">No claims have been decided yet.</div>;
  const names: Record<string, string> = Object.assign({}, ...(ledger.data?.transactions ?? []).map((t: any) => t.payload?.names ?? {}));
  const nameOf = (id: string) => data?.playersById?.[id]?.name ?? ledger.data?.players?.[id]?.name ?? names[id];
  const contestOf = new Map(contests.flatMap((c) => c.ids.map((id) => [id, c] as const)));
  const money = !!ws && usesFaab(ws);
  return (
    <>
      {claimDays(all ? rows : rows.slice(0, SHOWN)).map((d) => (
        <div key={d.day}>
          <FrameBand>{fmtDay(d.day)}</FrameBand>
          {d.claims.map((c) => {
            const won = c.status === "won";
            const dropped = won && c.dropPlayerId ? nameOf(c.dropPlayerId) : null;
            const bid = ws && claimHasBid(ws, c) && c.bid != null ? fmtMoney(Number(c.bid)) : null;
            return (
              <div key={c.id} className={`flex items-center gap-2.5 border-b border-border/70 px-5 py-[9px] ${c.franchiseId === ctx.myFranchiseId ? "bg-primary/10" : ""}`}>
                <button type="button" aria-label={fname(c.franchiseId)} data-no-touch-target onClick={() => onTeam(c.franchiseId)} className={`rounded-full ${FOCUS}`}><Avatar text={teamInitials(fname(c.franchiseId))} src={logoOf(c.franchiseId)} size={30} textSize={11} teamId={c.franchiseId} title={fname(c.franchiseId)} /></button>
                <span className="min-w-0 flex-1">
                  <Player data={data} id={c.playerId} p={ledger.data?.players?.[c.playerId]} name={names[c.playerId]} />
                  <span className="mt-0.5 block text-[12px] text-muted-foreground">{fname(c.franchiseId)}{dropped ? `, dropped ${dropped}` : ""}{c.note ? ` · ${c.note}` : ""}</span>
                </span>
                {!won && <span className="shrink-0 text-[13px] text-muted-foreground">{claimStatusLabel(c.status)}</span>}
                {contestOf.has(c.id) && <Bidders teams contest={contestOf.get(c.id)!} player={nameOf(c.playerId) ?? "this player"} fname={fname} />}
                {money ? <span className="min-w-[52px] shrink-0 text-right font-display text-[24px] leading-none tabular-nums text-secondary dark:text-foreground">{bid ?? ""}</span> : won && <span className="shrink-0 text-[13px] font-semibold text-primary">Won</span>}
              </div>
            );
          })}
        </div>
      ))}
      {rows.length > SHOWN && <div className="px-5 py-2.5"><button type="button" onClick={() => setAll(!all)} className={`text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>{all ? "Show Fewer" : `All ${rows.length} Claims`} <span aria-hidden>{all ? "‹" : "›"}</span></button></div>}
    </>
  );
}

/** The viewer's claims in the order the run takes them; the commissioner's card also holds every other team's. */
function ClaimsCard({ ctx, w }: { ctx: PanelCtx; w: Panel }) {
  const { data, ws, minePending, otherPending, picked, tools } = w;
  // Ordering and grouping open on demand, so a list nobody is sorting stays a list.
  const [sorting, setSorting] = useState(false);
  const addsClosed: string | null = data?.addsClosed ?? null;
  const left: number | null = usesFaab(ws) ? data?.faabRemaining ?? null : null;
  const next = data?.waivers?.nextRunAt ? fmtWhenEt(data.waivers.nextRunAt).replace(" ET", "").replace(":00", "") : null;
  const many = minePending.length > 1;
  const arranging = sorting && many;
  const run = ctx.isCommissioner && tools.run;
  return (
    <Card>
      <CardHead title={ctx.myFranchiseId ? "My Claims" : "Claims"} info={<span>{many ? ORDER_HELP : waiverSystemsLine(ws)}</span>}
        right={ctx.myFranchiseId && !addsClosed ? <SmallButton onClick={() => w.setClaiming(true)}>{ws.mode === "continual" ? "Add a Player" : "Claim a Player"}</SmallButton> : undefined} />
      {(left != null || next) && <div className="flex border-b border-border">{left != null && <Big n={fmtMoney(left)} label={data.bidLimit === "cap_room" ? "Cap Room" : "FAAB Left"} />}{next && <Big n={next} label="Next Run, ET" />}</div>}
      {left == null && <div className="border-b border-border/70 py-2 text-[12px] text-muted-foreground">{waiverSystemsLine(ws)}</div>}
      {addsClosed && <div className="py-2.5 text-[13px] text-muted-foreground">{addsClosed}</div>}
      {data?.waivers?.openPickups?.line && <div className="py-2 text-[12px] text-muted-foreground">{data.waivers.openPickups.line}</div>}
      {arranging && picked.length >= 2 && (
        <div className="flex flex-wrap items-end gap-2 border-b border-border/70 py-2.5">
          <Field label={SETTINGS_HELP.claimGroups.label} help="claimGroups"><input value={w.groupName} maxLength={40} onChange={(e) => w.setGroupName(e.target.value)} placeholder="Optional" className={`${smallInputCls} w-36`} /></Field>
          <Field label="Most Adds"><select value={w.groupMax} onChange={(e) => w.setGroupMax(e.target.value)} className={smallInputCls}>{Array.from({ length: maxAddsCap(picked.length) }, (_, k) => <option key={k} value={String(k + 1)}>{k + 1}</option>)}</select></Field>
          <SmallButton onClick={() => void w.makeGroup()}>Group {picked.length} Claims</SmallButton>
          <SmallButton variant="ghost" onClick={() => w.setPicked([])}>Clear</SmallButton>
        </div>
      )}
      {minePending.map((c, i) => <ClaimRow key={c.id} ctx={ctx} w={w} c={c} rank={i + 1} arranging={arranging} />)}
      {ctx.myFranchiseId && minePending.length === 0 && !addsClosed && <div className="py-3 text-[13px] text-muted-foreground">You have no claims in.</div>}
      {(many || run) && (
        <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          {many ? <button type="button" aria-pressed={arranging} data-no-touch-target onClick={() => setSorting(!sorting)} className={`text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>{arranging ? "Done" : "Reorder or Group"}</button> : <span />}
          {run && <SmallButton size="xs" variant="outline" disabled={w.busy} onClick={w.process}>Process Claims</SmallButton>}
        </div>
      )}
      {otherPending.length > 0 && <FrameBand className="border-t">Other Teams' Claims</FrameBand>}
      {otherPending.map((c) => <ClaimRow key={c.id} ctx={ctx} w={w} c={c} />)}
    </Card>
  );
}

function ClaimRow({ ctx, w, c, rank, arranging = false }: { ctx: PanelCtx; w: Panel; c: any; rank?: number; arranging?: boolean }) {
  const { data, ws, minePending, myGroups, altDrops } = w;
  const mine = rank != null;
  const name = (id: string | null | undefined) => (id ? data?.playersById?.[id]?.name ?? id : "");
  const { confirming, setConfirming, cancel } = useClaimCancel(ctx.leagueId, c, name);
  const group = mine ? w.groupOf(c.id) : null;
  const first = !!group && minePending.find((x) => group.claimIds.includes(x.id))?.id === c.id;
  const alts = (altDrops[c.id] ?? []).map(name);
  const parts = pendingMoveParts(data, c).filter((p) => !p.bid).map((p) => (alts.length && p.text === `Drop ${name(c.dropPlayerId)}` ? { ...p, text: `${p.text}, else ${alts.join(", else ")}` } : p));
  const wonIt = c.note === WON_NOTE;
  // A won claim is settled: only the commissioner takes it back, from another team.
  const acts = !c.optimistic && (wonIt ? !mine && ctx.isCommissioner : mine || ctx.isCommissioner);
  const link = `text-[12px] font-semibold hover:underline ${FOCUS}`;
  return (
    <>
      {first && group && (
        <div className="flex flex-wrap items-center gap-2 border-l-2 border-t-2 border-primary px-2 py-1.5">
          <span className="text-[12px] font-bold [overflow-wrap:anywhere]">{group.name || `Group ${myGroups.indexOf(group) + 1}`}</span>
          <span className="text-[12px] text-muted-foreground">Most Adds</span>
          <select aria-label="Most Adds" value={String(group.maxAdds)} onChange={(e) => w.setMax(group.id, e.target.value)} className={smallInputCls}>{Array.from({ length: maxAddsCap(group.claimIds.length) }, (_, k) => <option key={k} value={String(k + 1)}>{k + 1}</option>)}</select>
          <SmallButton size="xs" variant="ghost" onClick={() => w.ungroup(group.id)}>Ungroup</SmallButton>
        </div>
      )}
      <div draggable={mine && minePending.length > 1} onDragStart={() => w.setDragId(c.id)} onDragOver={(e) => { if (w.dragId && mine) e.preventDefault(); }} onDrop={() => w.dropOn(c.id)}
        className={`flex items-center gap-2.5 border-b border-border/70 py-[9px] ${group ? "border-l-2 border-l-primary pl-2" : ""} ${w.dragId === c.id || c.optimistic ? "opacity-50" : ""}`}>
        {arranging && <input type="checkbox" aria-label={`Pick ${name(c.playerId)} for a group`} checked={w.picked.includes(c.id)} onChange={() => w.togglePick(c.id)} className="shrink-0" />}
        {mine && <span className="w-4 shrink-0 font-display text-[20px] leading-none text-primary">{rank}</span>}
        <span className="min-w-0 flex-1">
          <Player data={data} id={c.playerId} />
          <span className="mt-0.5 block text-[12px] text-muted-foreground">{[...(mine ? [] : [w.fname(c.franchiseId)]), ...parts.map((p) => p.text), ...(data?.signsAt?.[c.id] ? [`Signs at ${data.signsAt[c.id]}`] : [])].join(" · ")}</span>
        </span>
        {arranging && <span className="flex shrink-0"><SmallButton size="xs" variant="ghost" disabled={rank === 1} onClick={() => w.moveClaim(c.id, -1)}>{UP}</SmallButton><SmallButton size="xs" variant="ghost" disabled={rank === minePending.length} onClick={() => w.moveClaim(c.id, 1)}>{DOWN}</SmallButton></span>}
        <span className="shrink-0 text-[15px] font-bold tabular-nums">{ws && claimHasBid(ws, c) && c.bid != null ? fmtMoney(Number(c.bid)) : ""}</span>
        {wonIt && <span className="shrink-0 text-[12px] font-semibold text-primary">Won</span>}
        {acts && (
          <span className="flex min-w-[44px] shrink-0 flex-col items-end gap-1.5">
            {confirming
              ? <><button type="button" data-no-touch-target onClick={() => void cancel()} className={`${link} text-red-700 dark:text-red-400`}>Confirm Cancel</button><button type="button" data-no-touch-target onClick={() => setConfirming(false)} className={`${link} text-primary`}>Keep It</button></>
              : <>{!wonIt && <button type="button" data-no-touch-target onClick={() => w.setEditing(c)} className={`${link} text-primary`}>Edit</button>}<button type="button" data-no-touch-target onClick={() => setConfirming(true)} className={`${link} text-red-700 dark:text-red-400`}>Cancel</button></>}
          </span>
        )}
      </div>
    </>
  );
}

/** What each team has left to bid this season, the most first. */
function FaabCard({ ctx, logoOf, onTeam, onAdjust }: { ctx: PanelCtx; logoOf: (id: string) => string | null | undefined; onTeam: (id: string) => void; onAdjust?: () => void }) {
  const ta = useTeamActivity(ctx.leagueId);
  if (!ta.faabLeft) return null;
  const { byTeam, limit } = ta.faabLeft;
  const cap = limit === "cap_room";
  const budget = faabBudgetOf(ctx.settings);
  const rows = ctx.franchises.filter((f) => byTeam[f.id] != null).sort((a, b) => byTeam[b.id] - byTeam[a.id]);
  const cols = [{ key: "team", label: "Team" }, { key: "left", label: "Left", align: "r" as const }, ...(cap ? [] : [{ key: "spent", label: "Spent", align: "r" as const }]), { key: "moves", label: "Moves", align: "r" as const }];
  return (
    <Card>
      <CardHead title={cap ? "Cap Room" : "FAAB Left"} info={<span>{cap ? "Cap room is what a team can still bid." : `Spent is the ${fmtMoney(budget)} budget less what is left, so FAAB traded away counts too.`} Moves counts adds, drops, claims and trades.</span>} right={onAdjust ? <SmallButton size="xs" variant="outline" onClick={onAdjust}>Adjust FAAB</SmallButton> : undefined} />
      <DeskTable cols={cols} rows={rows.map((f) => ({ key: f.id, className: f.id === ctx.myFranchiseId ? MY_ROW : undefined, cells: {
        team: <TeamMark id={f.id} name={f.name} logo={logoOf(f.id)} size={32} onTeam={onTeam} />,
        left: <b>{fmtMoney(byTeam[f.id])}</b>, spent: fmtMoney(faabUsed(budget, byTeam[f.id])), moves: ta.moves(f.id),
      } }))} />
    </Card>
  );
}

function OrderCard({ title, ids, ctx, fname, logoOf, onTeam, right }: { title: string; ids: string[]; ctx: PanelCtx; fname: (id: string) => string; logoOf: (id: string) => string | null | undefined; onTeam: (id: string) => void; right?: ReactNode }) {
  return (
    <Card>
      <CardHead title={title} right={right} />
      {ids.map((id, i) => (
        <div key={id} className={`flex items-center gap-2.5 border-b border-border/70 py-1.5 text-[13px] last:border-b-0 ${id === ctx.myFranchiseId ? `px-2 ${MY_ROW}` : ""}`}>
          <span className="w-5 shrink-0 font-display text-[20px] leading-none text-primary">{i + 1}</span>
          <TeamMark id={id} name={fname(id)} logo={logoOf(id)} size={28} onTeam={onTeam} />
        </div>
      ))}
    </Card>
  );
}
