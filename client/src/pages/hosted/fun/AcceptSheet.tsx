/**
 * Accepting a trade: the deal
 * once more, the players to drop when the roster would be over its limit, what happens next, and the one button. The
 * drop picker takes exactly the number the deal needs (Must Fix 9): a radio when it is one, checkboxes that stop at
 * the number otherwise, and Accept stays off until that many are picked. The drops execute inside the trade, when it
 * goes through. Desktop: a centered sheet. Phone: a bottom sheet.
 */
import "./tradeFlowStyles";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { TeamBadge } from "@/components/ui/team-badge";
import { isReserveSlot } from "@shared/hosted/rosterSlots";
import { posList } from "@shared/hosted/playerPositions";
import { lastNameOf } from "@shared/hosted/tradePageBlocks";
import type { TradeDollars } from "@shared/hosted/trades";
import { errMsg, useSheetChrome } from "./Sheet";
import type { PanelCtx } from "./TradesPanel";
import { acceptToast, staleOffer } from "./tradeCopy";
import { invalidateLeague } from "./leagueKeys";
import { CheckRow, DealMini, GetSendCols } from "./TradeDealCard";
import { acceptNextSteps } from "@shared/hosted/tradeFlowView";

export interface DropCandidate { playerId: string; name: string; team: string | null; positions: string[]; slot: string | null }

/** The roster players a team may drop to fit: active ones it keeps (minors and IL players don't count against the limit). */
export function dropCandidates(roster: readonly any[], sending: ReadonlySet<string>): DropCandidate[] {
  const rows = roster.filter((p) => p?.playerId && !sending.has(p.playerId) && !isReserveSlot(p.slot));
  // The bench first: those are the usual drops.
  return rows.sort((a, b) => Number(b.slot === "BN") - Number(a.slot === "BN")).map((p) => ({ playerId: p.playerId, name: p.name ?? p.playerId, team: p.team ?? null, positions: p.positions ?? [], slot: p.slot ?? null }));
}

/** The next set of drops after a tap: one pick replaces the last when one is needed; more stop at `need`. */
export function toggleDrop(picked: readonly string[], id: string, need: number): string[] {
  if (picked.includes(id)) return picked.filter((x) => x !== id);
  if (need <= 1) return [id];
  return picked.length >= need ? [...picked] : [...picked, id];
}

/** "Pick exactly one.", "Pick exactly two." */
const NUM = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const exactly = (n: number) => `Pick exactly ${NUM[n] ?? n}.`;

/** The Accept button's words. */
export function acceptLabel(need: number, picked: readonly DropCandidate[], phone: boolean): string {
  if (need <= 0) return "Accept Trade";
  if (picked.length < need) return need === 1 ? "Pick a Player to Drop" : `Pick ${need} Players to Drop`;
  if (need === 1) return `Accept and Drop ${phone ? lastNameOf(picked[0].name) : picked[0].name}`;
  return `Accept and Drop ${need} Players`;
}

export function AcceptSheet({ ctx, tradeId, assets, acceptances, dropsNeeded, deal, phone, onClose, onDone }: {
  ctx: PanelCtx; tradeId: string; assets: any[]; acceptances: string[];
  /** The page's count of drops this team must name (0 when it fits or the league's roster limit is off). */
  dropsNeeded: number | null | undefined;
  deal: TradeDollars | null | undefined;
  phone: boolean;
  onClose: () => void; onDone: () => void;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const me = ctx.myFranchiseId;
  const panel = useRef<HTMLDivElement>(null);
  useSheetChrome(onClose, panel);
  const [preview, setPreview] = useState<any | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const mine = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/roster?franchiseId=${me}`], enabled: !!me });
  useEffect(() => {
    let live = true;
    apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/trades/preview`, { assets }).then((r) => r.json()).then((j) => { if (live) setPreview(j); }).catch(() => { if (live) setPreview({ rosters: [] }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tradeId]);
  const myRow = (preview?.rosters ?? []).find((r: any) => r.franchiseId === me);
  const need: number = typeof dropsNeeded === "number" ? dropsNeeded : myRow?.dropsNeeded ?? 0;
  const sending = useMemo(() => new Set(assets.filter((a) => a.kind === "player" && a.from === me).map((a) => a.playerId)), [assets, me]);
  const candidates = useMemo(() => dropCandidates(mine.data?.roster ?? [], sending), [mine.data, sending]);
  const chosen = picked.map((id) => candidates.find((c) => c.playerId === id)).filter((c): c is DropCandidate => !!c);
  const teams = Array.from(new Set(assets.filter((a) => a.kind !== "drop").flatMap((a) => [a.from, a.to]))) as string[];
  const fname = (id: string) => ctx.franchises.find((f) => f.id === id)?.name ?? "The other team";
  const waitingOn = teams.filter((f) => f !== me && !acceptances.includes(f)).map(fname);
  const next = acceptNextSteps(ctx.settings, waitingOn, chosen.map((c) => c.name), preview?.vetoesNeeded);
  const ready = !!preview && chosen.length === need && !busy;
  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      const r = await apiRequest("POST", `/api/hosted/trades/${tradeId}/accept`, { drops: chosen.map((c) => c.playerId) });
      toast(acceptToast(await r.json().catch(() => ({})), chosen.length));
      onDone();
    } catch (e) {
      toast({ title: "Could not accept", description: errMsg(e), variant: "destructive" });
      // The offer closed under you (a player moved, or it expired): refresh and close the sheet.
      if (staleOffer(e)) { invalidateLeague(qc, ctx.leagueId); onClose(); }
    } finally { setBusy(false); }
  };
  const after = myRow?.after, max = myRow?.max;
  const picker = need > 0 && (
    <div>
      <div className="tx-label" style={{ marginBottom: phone ? 4 : 6 }}>Drop {need} Player{need === 1 ? "" : "s"} to Fit</div>
      <div style={{ fontSize: 12, color: "hsl(var(--muted-foreground))", marginBottom: 6 }}>
        {after != null && max != null ? (phone ? `${after} active, limit ${max}. ` : `You'd have ${after} active and the limit is ${max}. `) : ""}{exactly(need)}{phone ? "" : " Minors and IL players don't count."}
      </div>
      <div className="tx-picks" role={need === 1 ? "radiogroup" : "group"} aria-label={`Drop ${need} to fit`}>
        {mine.isLoading && <div className="tx-pickrow">Loading your roster.</div>}
        {candidates.map((c) => {
          const on = picked.includes(c.playerId);
          const off = !on && need > 1 && picked.length >= need;
          return (
            <label key={c.playerId} className={`tx-pickrow${on ? " is-on" : ""}${off ? " is-off" : ""}`} data-testid="drop-row">
              <input type={need === 1 ? "radio" : "checkbox"} name={`drop-${tradeId}`} checked={on} disabled={off} onChange={() => setPicked((p) => toggleDrop(p, c.playerId, need))} />
              <span className="tx-player tx-sm"><span className="tx-pname" style={{ display: "block", fontSize: phone ? 13 : 12.5 }}>{c.name}</span><span className="tx-psub">{c.team && <TeamBadge team={c.team} />}{[posList(c.positions).join(", "), c.slot === "BN" ? "Bench" : c.slot].filter(Boolean).join(" · ")}</span></span>
            </label>
          );
        })}
      </div>
    </div>
  );
  const whatNext = (
    <div className="tx-next">
      <b>What Happens Next</b><br />
      {phone ? next.line : <>{next.steps.map((s, i) => <span key={i}>{i + 1}. {s}<br /></span>)}<span style={{ color: "hsl(var(--muted-foreground))" }}>Accepting can&apos;t be undone.</span></>}
    </div>
  );
  const foot = (
    <>
      <button type="button" className="tx-bigbtn tx-bigbtn-outline" onClick={onClose}>Cancel</button>
      <button type="button" className="tx-bigbtn" disabled={!ready} onClick={submit} data-testid="accept-confirm">{busy ? "Accepting" : acceptLabel(need, chosen, phone)}</button>
    </>
  );
  const problems: string[] = preview?.problems ?? [];
  if (phone) {
    return (
      <div className="txf tx-bottomwrap" onClick={onClose}>
        <div ref={panel} className="tx-bottom" role="dialog" aria-modal="true" aria-label="Accept This Trade" onClick={(e) => e.stopPropagation()}>
          <div className="tx-grab" />
          <div style={{ padding: "4px 16px 8px", display: "flex", alignItems: "center" }}><h2 className="tx-panel-title" style={{ padding: 0, fontSize: 24, color: "hsl(var(--secondary))" }}>Accept This Trade</h2><button type="button" data-sheet-close className="tx-x" style={{ marginLeft: "auto" }} aria-label="Close" onClick={onClose}><X className="h-4 w-4" /></button></div>
          <div style={{ overflow: "auto", padding: "0 16px 8px", display: "flex", flexDirection: "column", gap: 10 }}>
            {deal && <div className="ph-card" style={{ margin: 0 }}><div style={{ marginTop: -1 }}><GetSendCols deal={deal} me={me} years /></div></div>}
            {!preview && <div className="tx-move-note">Checking your roster.</div>}
            {problems.map((t, i) => <CheckRow key={i} tone="block" text={t.charAt(0).toUpperCase() + t.slice(1)} />)}
            {picker}
            {whatNext}
          </div>
          <div className="tx-actionbar">{foot}</div>
        </div>
      </div>
    );
  }
  return (
    <div className="txf tx-sheetwrap" onClick={onClose}>
      <div ref={panel} className="tb-sheet" role="dialog" aria-modal="true" aria-label="Accept This Trade" onClick={(e) => e.stopPropagation()}>
        <div className="tx-panel-head"><h2 className="tx-panel-title">Accept This Trade</h2><button type="button" data-sheet-close className="tx-x" aria-label="Close" onClick={onClose}><X className="h-4 w-4" /></button></div>
        <div className="tb-sheetbody">
          {deal && <DealMini deal={deal} teams={ctx.franchises} me={me} />}
          {!preview && <div className="tx-move-note">Checking your roster.</div>}
          {problems.map((t, i) => <CheckRow key={i} tone="block" text={t.charAt(0).toUpperCase() + t.slice(1)} />)}
          {picker}
          {whatNext}
        </div>
        <div className="tb-foot">{foot}</div>
      </div>
    </div>
  );
}
