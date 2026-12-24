/**
 * Pending Moves on My Team (claims management, Oct 10 2026): the manager's claims and queued moves waiting on the
 * run, each with what it drops, the bid in a FAAB league and when it is decided, plus Edit (bid, drop) and Cancel.
 * The server decides everything: who may change a claim, until when, and whether the new bid or drop is legal.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { apiRequest } from "@/lib/queryClient";
import { DROP_NOTE, INSTANT_NOTE, WON_NOTE, bidLeftShort, claimHasBid, claimPoolLabel, type BidLimit } from "@shared/hosted/waivers";
import { MAX_ALT_DROPS } from "@shared/hosted/claimGroups";
import { PlayerName } from "./PlayerCard";
import { Card, CardHead } from "./DesktopShell";
import { useFramePad, useLeagueFrame } from "./leagueFrame";
import { invalidateLeague } from "./leagueKeys";
import { openLeagueView } from "./tabParam";
import { Section, SmallButton, BigButton, SheetActions, fmtMoney, fmtWhenEt } from "./AppShell";
import { Sheet, Field, Select, inputCls, errMsg } from "./Sheet";

/** The link on a claim's toast: straight to the Waivers panel (?tab=league&view=waivers). */
export const waiversToastAction = () => <ToastAction altText="Open waivers" onClick={() => openLeagueView("waivers")}>Waivers</ToastAction>;

const DAY: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };

/** A part of a pending move's facts line; `when` parts never break inside themselves ("Decided Tue 3:00 AM ET" stays whole); `bid` marks the bid, which a row that shows it on its right leaves out. */
export type PendingPart = { text: string; when?: boolean; bid?: boolean };
/** A player's name off the waivers read, else his id. */
export const claimPlayerName = (data: any, id: string | null | undefined): string => (id ? data?.playersById?.[id]?.name ?? id : "");
/** A claim carries a bid where FAAB decides it: the league's mode, or the claim's own system in a league on two. */
export const claimBidOn = (data: any, c: any): boolean => { const ws = data?.waivers?.settings; return !!ws && claimHasBid(ws, c); };
/** What a pending row is, beside the player's name: a drop, an add, a claim still to be decided, or a claim won that joins with the new week. */
export const pendingMoveKind = (note: string | null | undefined): string => (note === DROP_NOTE ? "Drop" : note === INSTANT_NOTE ? "Add" : note === WON_NOTE ? "Won" : "Claim");
/** A pending claim's or queued move's facts, joined with " · " where they show (My Team's Pending Moves, the hosted phone's Waivers). */
export function pendingMoveParts(data: any, c: any): PendingPart[] {
  const ws = data?.waivers?.settings;
  const name = (id: string | null | undefined) => claimPlayerName(data, id);
  if (c.note === DROP_NOTE) return [{ text: `Drops ${fmtWhenEt(c.processAfter, DAY)}`, when: true }];
  const drop: PendingPart[] = c.dropPlayerId ? [{ text: `Drop ${name(c.dropPlayerId)}` }] : [];
  if (c.note === INSTANT_NOTE) return [...drop, { text: `Joins ${fmtWhenEt(c.processAfter, DAY)}`, when: true }];
  if (c.note === WON_NOTE) return [...drop, ...(claimBidOn(data, c) ? [{ text: fmtMoney(Number(c.bid)), bid: true }] : []), { text: `Joins ${fmtWhenEt(c.processAfter, DAY)}`, when: true }];
  const label = ws ? claimPoolLabel(ws, c.note) : null;
  return [...(label ? [{ text: label }] : []), ...drop, ...(claimBidOn(data, c) ? [{ text: fmtMoney(Number(c.bid)), bid: true }] : []), ...(data?.decidesAt?.[c.id] ? [{ text: `Decided ${fmtWhenEt(data.decidesAt[c.id])}`, when: true }] : [])];
}

export function PendingMoves({ leagueId, franchiseId, compact = false }: { leagueId: string; franchiseId: string; compact?: boolean }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/waivers`], staleTime: 30_000 });
  const [editing, setEditing] = useState<any | null>(null);
  // On the desktop Team tab it is a card of its own over the roster's.
  const framed = useLeagueFrame() !== null && !compact;
  const pad = useFramePad(compact ? "px-4" : "px-6");
  const pending: any[] = (data?.claims ?? []).filter((c: any) => c.status === "pending" && c.franchiseId === franchiseId && !c.optimistic);
  if (!pending.length) return null;
  const faabOn = (c: any): boolean => claimBidOn(data, c);
  const name = (id: string | null | undefined) => claimPlayerName(data, id);
  const line = (c: any): PendingPart[] => pendingMoveParts(data, c);
  const body = (
    <div>
      {framed ? null : compact ? <Section label="Pending Moves" /> : <div className={`${pad} pb-1 pt-3 font-display text-[20px] leading-none text-secondary`}>Pending Moves</div>}
      {pending.map((c, i) => (
        <div key={c.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/70 ${pad} py-2 ${i % 2 === 1 ? "bg-card" : ""}`}>
          <div className="min-w-0 flex-1">
            {/* The kind and the name read as one line and wrap together; the name skips the phone's 44px touch box so
                the small label does not sit on its own line under it. */}
            <div className="flex flex-wrap items-baseline gap-x-1.5 text-sm font-semibold">
              <span className="text-[11px] font-bold text-muted-foreground">{pendingMoveKind(c.note)}</span>
              <PlayerName noTouchTarget id={c.note === DROP_NOTE ? c.dropPlayerId ?? c.playerId : c.playerId} name={name(c.note === DROP_NOTE ? c.dropPlayerId ?? c.playerId : c.playerId)} />
            </div>
            <div className="text-[11px] text-muted-foreground">{line(c).map((part, j) => <span key={j}>{j > 0 && " · "}<span className={part.when ? "whitespace-nowrap" : undefined}>{part.text}</span></span>)}</div>
          </div>
          {c.note !== WON_NOTE && <ClaimRowActions leagueId={leagueId} claim={c} name={name} onEdit={() => setEditing(c)} />}
        </div>
      ))}
      {editing && <EditClaimSheet leagueId={leagueId} franchiseId={franchiseId} claim={editing} faab={faabOn(editing) && editing.note !== INSTANT_NOTE} minBid={Number(data?.waivers?.settings?.minBid ?? 0)} faabLeft={data?.faabRemaining ?? null} bidLimit={data?.bidLimit} playerName={name(editing.playerId)} alts={data?.waivers?.claimAltDrops?.[editing.id] ?? []} onClose={() => setEditing(null)} />}
    </div>
  );
  return framed ? <Card><CardHead title="Pending Moves" />{body}</Card> : body;
}

/** Cancel on one pending claim or queued move, asked once (ClaimRowActions and the hosted phone's Waivers screen). */
export function useClaimCancel(leagueId: string, claim: any, name: (id: string | null | undefined) => string) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const cancel = async () => {
    try {
      await apiRequest("DELETE", `/api/hosted/leagues/${leagueId}/waivers/${claim.id}`);
      toast({ title: claim.note === DROP_NOTE ? "Drop cancelled" : "Claim cancelled", description: name(claim.note === DROP_NOTE ? claim.dropPlayerId ?? claim.playerId : claim.playerId) });
      void invalidateLeague(qc, leagueId);
    } catch (e) { toast({ title: "Not cancelled", description: errMsg(e), variant: "destructive" }); }
    finally { setConfirming(false); }
  };
  return { confirming, setConfirming, cancel };
}

/**
 * Edit and Cancel on one pending claim or queued move: My Team's Pending Moves and the Waivers screen (WAIV-6) use the
 * same pair. Cancel asks once. The server decides who may change which claim (the manager, or the commissioner).
 */
export function ClaimRowActions({ leagueId, claim, name, onEdit }: { leagueId: string; claim: any; name: (id: string | null | undefined) => string; onEdit: () => void }) {
  const { confirming, setConfirming, cancel } = useClaimCancel(leagueId, claim, name);
  return (
    <span className="flex items-center gap-1.5">
      {confirming ? (<>
        <SmallButton size="xs" variant="ghost" onClick={() => setConfirming(false)}>Keep It</SmallButton>
        <SmallButton size="xs" variant="outline" onClick={() => void cancel()}>Confirm Cancel</SmallButton>
      </>) : (<>
        {claim.note !== DROP_NOTE && claim.note !== WON_NOTE && <SmallButton size="xs" variant="outline" onClick={onEdit}>Edit</SmallButton>}
        <SmallButton size="xs" variant="ghost" onClick={() => setConfirming(true)}>Cancel</SmallButton>
      </>)}
    </span>
  );
}

/** A roster row a drop list may offer (WAIV-13): not protected, and not a player whose game has started (usePlayerAdds' rule). */
export const droppable = (p: any) => !p.locked && !p.cantDrop;

/** The Edit Claim sheet: the bid in a FAAB league, the drop and its alternates (WAIV-13). */
export function EditClaimSheet({ leagueId, franchiseId, claim, faab, minBid, faabLeft, bidLimit, playerName, alts: altsIn = [], onClose }: { leagueId: string; franchiseId: string; claim: any; faab: boolean; minBid: number; faabLeft: number | null; /** What `faabLeft` is: FAAB, or a contract league's cap room. */ bidLimit?: BidLimit; playerName: string; alts?: string[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [bid, setBid] = useState(String(Number(claim.bid ?? 0)));
  const [dropId, setDropId] = useState<string>(claim.dropPlayerId ?? "");
  const [alts, setAlts] = useState<string[]>(altsIn);
  const roster = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/roster?franchiseId=${franchiseId}`] });
  // The players picked now stay listed even if they would be filtered, so the sheet never hides a saved choice.
  const options = ((roster.data?.roster ?? []) as any[]).filter((p) => droppable(p) || p.playerId === dropId || alts.includes(p.playerId));
  // Alternates exist only for a claim decided at a run, not for a queued next-day add.
  const altsOn = claim.note !== INSTANT_NOTE;
  const save = async () => {
    try {
      await apiRequest("PATCH", `/api/hosted/leagues/${leagueId}/waivers/${claim.id}`, { ...(faab ? { bid: Number(bid) } : {}), dropPlayerId: dropId || null, ...(altsOn ? { altDropPlayerIds: dropId ? alts.filter(Boolean) : [] } : {}) });
      toast({ title: "Claim updated", description: playerName, action: waiversToastAction() });
      void invalidateLeague(qc, leagueId);
      onClose();
    } catch (e) { toast({ title: "Not updated", description: errMsg(e), variant: "destructive" }); }
  };
  return (
    <Sheet title="Edit Claim" onClose={onClose}>
      <div className="grid gap-3">
        <div className="text-[13px] font-semibold">{playerName}</div>
        {faab && <Field label={`Bid${faabLeft != null ? ` (${bidLeftShort(faabLeft, bidLimit)})` : ""}`}><input type="number" min={minBid} value={bid} onChange={(e) => setBid(e.target.value)} className={inputCls} /></Field>}
        <Field label="Drop"><Select value={dropId} onChange={(v) => { setDropId(v); setAlts((a) => a.filter((x) => x && x !== v)); }}><option value="">No drop</option>{options.map((p: any) => <option key={p.playerId} value={p.playerId}>{p.name ?? p.playerId}</option>)}</Select></Field>
        {altsOn && dropId && Array.from({ length: Math.min(MAX_ALT_DROPS, alts.length + 1) }, (_, k) => (
          <Field key={k} label={`Alternate Drop ${k + 1} (Optional)`} help={k === 0 ? "alternateDrops" : undefined} hint={k === 0 ? "Used in order if your first drop is no longer on your roster when claims run." : undefined}>
            <Select value={alts[k] ?? ""} onChange={(v) => setAlts((a) => (v ? [...a.slice(0, k), v, ...a.slice(k + 1)] : a.slice(0, k)).filter(Boolean))}>
              <option value="">None</option>
              {options.filter((p: any) => p.playerId !== dropId && !alts.some((x, j) => j !== k && x === p.playerId)).map((p: any) => <option key={p.playerId} value={p.playerId}>{p.name ?? p.playerId}</option>)}
            </Select>
          </Field>
        ))}
        <SheetActions className="">
          <BigButton variant="outline" onClick={onClose}>Back</BigButton>
          <BigButton onClick={save}>Save Changes</BigButton>
        </SheetActions>
      </div>
    </Sheet>
  );
}
