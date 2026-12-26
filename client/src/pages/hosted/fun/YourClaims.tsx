/**
 * Your Claims on the desktop Players tab: the signed-in manager's pending claims and queued moves, over the board, whenever there are any. Order,
 * groups, Edit and Cancel are the Waivers screen's own (useWaiversPanel), so the two can never disagree.
 */
import { useWaiversPanel, ClaimSheet, ORDER_HELP } from "./WaiversPanel";
import { EditClaimSheet, useClaimCancel } from "./PendingMoves";
import { Card, CardHead } from "./DesktopShell";
import { DOWN, FOCUS, SmallButton, UP, fmtMoney, fmtWhenEt, posList } from "./AppShell";
import { Field, smallInputCls } from "./Sheet";
import { PlayerName } from "./PlayerCard";
import { TeamBadge } from "@/components/ui/team-badge";
import { bestBallLeagueOn } from "@shared/hosted/bestBallLeague";
import { maxAddsCap } from "@shared/hosted/claimGroups";
import { INSTANT_NOTE, WON_NOTE, bidLeftText, claimHasBid, isQueuedNote, usesFaab } from "@shared/hosted/waivers";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";
import type { PanelCtx } from "./TradesPanel";

const DROP_NOTE = "instant-drop";
const link = `text-[12px] font-semibold text-primary hover:underline ${FOCUS}`;

export function YourClaims({ ctx }: { ctx: PanelCtx }) {
  if (!ctx.myFranchiseId || bestBallLeagueOn(ctx.settings)) return null;
  return <Claims ctx={ctx} />;
}

function Player({ p, id }: { p: any; id: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className="font-semibold text-primary"><PlayerName id={id} name={p?.name ?? id} className="!max-w-none !overflow-visible" /></span>
      <span className="text-[12px] text-muted-foreground">{posList(p?.positions).join(", ")}</span>
      {p?.team && <TeamBadge team={p.team} />}
    </span>
  );
}

function RowActions({ leagueId, claim, name, onEdit }: { leagueId: string; claim: any; name: (id: string | null | undefined) => string; onEdit: () => void }) {
  const { confirming, setConfirming, cancel } = useClaimCancel(leagueId, claim, name);
  return confirming
    ? <span className="inline-flex gap-2.5"><button type="button" className={link} onClick={() => setConfirming(false)}>Keep It</button><button type="button" className={`${link} !text-destructive`} onClick={() => void cancel()}>Confirm Cancel</button></span>
    : <span className="inline-flex gap-2.5">{claim.note !== DROP_NOTE && <button type="button" className={link} onClick={onEdit}>Edit</button>}<button type="button" className={link} onClick={() => setConfirming(true)}>Cancel</button></span>;
}

function Claims({ ctx }: { ctx: PanelCtx }) {
  const w = useWaiversPanel(ctx);
  const { data, ws, minePending, altDrops, picked } = w;
  if (!data || !minePending.length) return null;
  const players: Record<string, any> = data.playersById ?? {};
  const name = (id: string | null | undefined) => (id ? players[id]?.name ?? id : "");
  const many = minePending.length > 1;
  const faab = !!ws && usesFaab(ws);
  const th = "whitespace-nowrap border-b border-border bg-muted/60 px-2 py-2 text-[11.5px] font-semibold text-muted-foreground";
  const step = `inline-flex h-7 w-7 items-center justify-center rounded-[7px] border border-border bg-background text-[11px] disabled:opacity-40 ${FOCUS}`;
  return (
    <>
      <Card>
        <CardHead title="Your Claims" info={<><span>{ORDER_HELP}</span>{faab && !data.highBids && <span>Other teams' bids stay hidden until the run.</span>}</>}
          right={<span className="flex items-center gap-3.5">
            {faab && data.faabRemaining != null && <span className="text-[12px] text-muted-foreground">{bidLeftText(data.faabRemaining, data.bidLimit)}</span>}
            {!data.addsClosed && <button type="button" onClick={() => w.setClaiming(true)} className={`h-8 rounded-[7px] border border-[#50648A] px-3 text-[12px] font-semibold text-white hover:bg-white/10 ${FOCUS}`}>{ws?.mode === "continual" ? "Add a Player" : "Claim a Player"}</button>}
          </span>} />
        {picked.length >= 2 && (
          <div className="flex flex-wrap items-end gap-3 border-b border-border px-5 py-3">
            <Field label={SETTINGS_HELP.claimGroups.label} help="claimGroups"><input value={w.groupName} maxLength={40} onChange={(e) => w.setGroupName(e.target.value)} placeholder="Optional" className={`${smallInputCls} w-36`} /></Field>
            <Field label="Most Adds">
              <select value={w.groupMax} onChange={(e) => w.setGroupMax(e.target.value)} className={smallInputCls}>{Array.from({ length: maxAddsCap(picked.length) }, (_, k) => <option key={k} value={String(k + 1)}>{k + 1}</option>)}</select>
            </Field>
            <SmallButton onClick={() => void w.makeGroup()}>Group {picked.length} Claims</SmallButton>
            <SmallButton variant="ghost" onClick={() => w.setPicked([])}>Clear</SmallButton>
          </div>
        )}
        <div className="relative overflow-x-auto">
          <table className="w-full border-separate border-spacing-0 text-[13px]">
            <thead>
              <tr className="text-left">
                {many && <th className={`${th} w-10 pl-5`}><span className="sr-only">Pick for a Group</span></th>}
                <th className={`${th} ${many ? "" : "pl-5"} w-[130px]`}>Order</th>
                <th className={th}>Claim</th>
                {faab && <th className={`${th} w-[70px] text-right`}>Bid</th>}
                <th className={`${th} pl-5`}>Drop</th><th className={th}>Alternate Drops</th><th className={th}>Decided</th>
                <th className={`${th} pr-5`}><span className="sr-only">Edit or Cancel</span></th>
              </tr>
            </thead>
            <tbody>
              {minePending.map((c: any, i: number) => {
                const group = w.groupOf(c.id);
                const first = !!group && minePending.find((x: any) => group.claimIds.includes(x.id))?.id === c.id;
                const groupName = group ? group.name || `Group ${w.myGroups.indexOf(group) + 1}` : "";
                const alts = altDrops[c.id] ?? [];
                const dropOnly = c.note === DROP_NOTE;
                const drop = dropOnly ? c.dropPlayerId ?? c.playerId : c.dropPlayerId;
                const when = isQueuedNote(c.note) ? `${dropOnly ? "Drops" : "Joins"} ${fmtWhenEt(c.processAfter, { month: "short", day: "numeric" })}` : data.decidesAt?.[c.id] ? fmtWhenEt(data.decidesAt[c.id]) : "Next run";
                return (
                  <tr key={c.id} draggable={many} onDragStart={() => w.setDragId(c.id)} onDragOver={(e) => { if (w.dragId) e.preventDefault(); }} onDrop={() => w.dropOn(c.id)}
                    className={`h-12 bg-background even:bg-card [&:not(:last-child)>td]:border-b [&>td]:border-border/70 [&>td]:px-2 [&>td]:py-1.5 ${w.dragId === c.id || c.optimistic ? "opacity-50" : ""}`}>
                    {many && <td className="!pl-5"><input type="checkbox" aria-label={`Pick ${name(c.playerId)} for a group`} checked={picked.includes(c.id)} onChange={() => w.togglePick(c.id)} className="h-4 w-4 align-middle accent-primary" /></td>}
                    <td className={many ? "" : "!pl-5"}>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-4 font-display text-[20px] leading-none text-primary">{i + 1}</span>
                        {many && <><button type="button" disabled={i === 0} onClick={() => w.moveClaim(c.id, -1)} aria-label={`Move ${name(c.playerId)} up`} className={step}>{UP}</button>
                          <button type="button" disabled={i === minePending.length - 1} onClick={() => w.moveClaim(c.id, 1)} aria-label={`Move ${name(c.playerId)} down`} className={step}>{DOWN}</button></>}
                      </span>
                    </td>
                    <td>
                      {dropOnly ? <span className="text-muted-foreground">No add</span> : <Player p={players[c.playerId]} id={c.playerId} />}
                      {group && (
                        <span className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">
                          {first ? <>{groupName}, Most Adds
                            <select aria-label={`Most Adds in ${groupName}`} value={String(group.maxAdds)} onChange={(e) => w.setMax(group.id, e.target.value)} className="h-6 rounded border border-border bg-background px-1 text-[12px] text-foreground">{Array.from({ length: maxAddsCap(group.claimIds.length) }, (_, k) => <option key={k} value={String(k + 1)}>{k + 1}</option>)}</select>
                            <button type="button" onClick={() => w.ungroup(group.id)} className={link}>Ungroup</button></> : <>{groupName}, Most Adds {group.maxAdds}</>}
                        </span>
                      )}
                      {data.signsAt?.[c.id] && <span className="block text-[12px] text-muted-foreground">Signs at {data.signsAt[c.id]}</span>}
                    </td>
                    {faab && <td className="text-right font-semibold tabular-nums">{claimHasBid(ws, c) && c.bid != null ? fmtMoney(Number(c.bid)) : <span className="text-muted-foreground">-</span>}</td>}
                    <td className="!pl-5">{drop ? <Player p={players[drop]} id={drop} /> : <span className="text-muted-foreground">No drop</span>}</td>
                    <td>{alts.length ? alts.map((id: string) => <span key={id} className="block whitespace-nowrap">{name(id)}</span>) : <span className="text-muted-foreground">None</span>}</td>
                    <td className="whitespace-nowrap">{c.note === WON_NOTE ? "Won. " : ""}{when}</td>
                    <td className="whitespace-nowrap !pr-5 text-right">{c.note !== WON_NOTE && !c.optimistic && <RowActions leagueId={ctx.leagueId} claim={c} name={name} onEdit={() => w.setEditing(c)} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      {w.editing && <EditClaimSheet leagueId={ctx.leagueId} franchiseId={w.editing.franchiseId} claim={w.editing} faab={!!ws && claimHasBid(ws, w.editing) && w.editing.note !== INSTANT_NOTE} minBid={Number(ws?.minBid ?? 0)} faabLeft={data.faabRemaining ?? null} bidLimit={data.bidLimit} playerName={name(w.editing.playerId)} alts={altDrops[w.editing.id] ?? []} onClose={() => w.setEditing(null)} />}
      {w.claiming && <ClaimSheet ctx={ctx} leagueMode={ws?.mode ?? "faab"} waivers={data.waivers ?? null} minBid={ws?.minBid ?? 0} faab={data.faabRemaining ?? null} bidLimit={data.bidLimit} highBids={data.highBids ?? null} dropRequired={!!ws?.requireDrop} onClose={() => w.setClaiming(false)} />}
    </>
  );
}
