/**
 * Roster move confirmation: a sheet that spells out what is
 * about to happen (add X, drop Y, roster N of M) before it happens, and
 * refuses to confirm when the roster would be over its ceiling. Same
 * component on phone (bottom sheet) and desktop (centered). Built on the
 * shell's Sheet, Field and Select since hardening plan 2.3.
 */
import { useState } from "react";
import { BigButton, SheetActions } from "./AppShell";
import { Sheet, Field, Select } from "./Sheet";
import { PlayerMoveCard, RosterMeter, BidControl, moveLabel, type MovePlayer } from "./PlayerMoveCard";
import { rosterFullMessage, rosterCountAfter } from "@shared/hosted/rules";
import { bidProblem, claimSheetLine, requiredDropProblem, type BidLimit } from "@shared/hosted/waivers";
import { pickupSignsLine, type PickupRule } from "@shared/hosted/salaryCost";
import { pickupSurplusLine } from "@shared/hosted/keeperOutlook";
import { CutPenaltyNote } from "./ContractBooks";

export type { MovePlayer };

export function ConfirmMoveSheet({ add, drop, roster, dropOptions, onDropChange, onConfirm, onClose, claim, contract, effective, effectiveOn = null, dropNote = null, dropRequired = false, leagueId, teamId }: {
  /** The league, so a contract league's drop shows its cut penalty first (ContractBooks.CutPenaltyNote; nothing elsewhere). */
  leagueId?: string;
  /** The team dropping him when it is not the viewer's own (the commissioner on another team's page). */
  teamId?: string | null;
  add?: MovePlayer | null;
  drop?: MovePlayer | null;
  roster: { count: number; max: number };
  /** Waivers (plan 2.2): the add is a claim decided at the next run; FAAB leagues bid. */
  claim?: { mode: string; nextRunAt: string | null; minBid: number; faabRemaining?: number | null; /** What `faabRemaining` is: FAAB, or a contract league's cap room. */ bidLimit?: BidLimit; onBidChange?: (n: number) => void; pendingCount?: number; pendingBids?: number; /** Show Pending High Bids: the top bid, null when none yet; left out when bids stay blind. */ highBid?: { bid: number; team: string } | null } | null;
  /** Cap leagues: the pickup rule (salaryCost.pickupRuleOf; keeper engine, Oct 8 2026: one salary for the season). */
  contract?: PickupRule | null;
  /** Force a Drop with Each Claim: the add cannot go without a drop, open spot or not. */
  dropRequired?: boolean;
  /** When the roster is full, the manager picks who goes. */
  dropOptions?: MovePlayer[];
  onDropChange?: (id: string | null) => void;
  /** "tomorrow" = the league runs moves at the day boundary; "locked" = his game has started, so the drop runs then. */
  effective?: "tomorrow" | "locked";
  /** Weekly leagues: the day the move lands, "Mon, Sep 28", in place of "tomorrow". */
  effectiveOn?: string | null;
  /** What happens to the dropped player (shared dropOutcome): waivers until a time, or a free agent at once. */
  dropNote?: string | null;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [dropId, setDropId] = useState("");
  const [bid, setBid] = useState<number>(claim?.minBid ?? 0);
  const after = rosterCountAfter(roster.count, add ? 1 : 0, drop ? 1 : 0);
  const full = !!add && after > roster.max;
  // Force a Drop with Each Claim, in the engine's own words.
  const dropRefusal = add ? requiredDropProblem({ requireDrop: dropRequired }, !!drop, roster.count) : null;
  const faab = !!claim && !!add && claim.mode === "faab";
  // The bid's problem in the claim engine's own words (bidProblem); the engine checks again on the POST.
  const problem = faab ? bidProblem(bid, claim.minBid, claim.faabRemaining ?? null, claim.bidLimit) : null;
  const onBid = (n: number) => { setBid(n); claim?.onBidChange?.(n); };
  const title = claim && add ? (drop ? "Claim and Drop" : "Claim Player") : add && drop ? "Add and Drop" : add ? "Add Player" : "Drop Player";
  const dropWhen = effective ? <span className="text-[11px] font-semibold text-orange-700 dark:text-orange-400">Effective {effectiveOn ?? "Tomorrow"}</span> : null;
  const go = async () => { if (full || dropRefusal || problem || busy) return; setBusy(true); try { await onConfirm(); } finally { setBusy(false); } };
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="mt-3 flex flex-col gap-2">
        {add && <PlayerMoveCard player={add} role={claim ? "claim" : "add"} />}
        {drop && <PlayerMoveCard player={drop} role="drop" aside={dropWhen} />}
        {leagueId && (drop?.id || dropId) && <CutPenaltyNote leagueId={leagueId} playerId={drop?.id ?? dropId} teamId={teamId} />}
        {/* What happens to him: the league's own waiver settings, in a soft amber box. */}
        {drop && dropNote && <div className="rounded-md bg-warning/10 px-3 py-2 text-[13px] font-semibold">{dropNote}</div>}
        {drop && effective && <div className="rounded-md border border-orange-500/50 bg-orange-500/10 px-3 py-2 text-[12px] text-orange-800">{effectiveOn ? `Lineups are locked for the week, so the move runs ${effectiveOn}. He plays for you until then.` : effective === "locked" ? `${drop.name}'s game has started, so the drop runs after midnight Eastern. He plays for you today.` : "This league runs moves after midnight Eastern. He plays for you today and leaves at the day boundary."}</div>}
        {add && !drop && dropOptions && dropOptions.length > 0 && (
          <Field label={full ? "Drop Someone to Make Room" : dropRefusal ? "Player to Drop" : "Also Drop (Optional)"}>
            <Select value={dropId} onChange={(v) => { setDropId(v); onDropChange?.(v || null); }}>
              <option value="">{full || dropRefusal ? "Choose a player to drop" : "No drop"}</option>
              {dropOptions.map((p) => <option key={p.id} value={p.id}>{p.name} · {(p.positions ?? []).join("/")}</option>)}
            </Select>
          </Field>
        )}
      </div>
      {claim && add && (
        <div className="mt-3 grid gap-2">
          {faab && <BidControl bid={bid} onBid={onBid} remaining={claim.faabRemaining} limit={claim.bidLimit} problem={problem} />}
          <div className="text-[12px] text-muted-foreground">{claimSheetLine(claim)}</div>
        </div>
      )}
      {contract && add && (
        <div className="mt-3 grid gap-2">
          <div className="text-[12px] text-muted-foreground">{pickupSignsLine(contract, faab ? bid : null)}{add.next ? ` ${pickupSurplusLine(contract, add.next, faab ? bid : null)}` : ""}</div>
        </div>
      )}
      {full || dropRefusal
        ? <div className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-[13px] font-semibold text-destructive">{full ? rosterFullMessage(roster.count, roster.max) : dropRefusal}</div>
        : <div className="mt-3"><RosterMeter count={roster.count} max={roster.max} after={after} adding={!!add} dropping={!!drop} /></div>}
      <SheetActions>
        {/* A drop on its own: the destructive button names him, and Cancel keeps him. */}
        <BigButton variant="outline" onClick={onClose}>{add ? "Cancel" : "Keep Him"}</BigButton>
        {add
          ? <BigButton onClick={go} disabled={full || !!dropRefusal || !!problem || busy}>{busy ? "Working" : moveLabel({ verb: claim ? "Claim" : "Add", add: add.name, drop: drop?.name ?? null, bid: faab ? bid : null })}</BigButton>
          : <BigButton variant="destructive" onClick={go} disabled={busy}>{busy ? "Working" : drop ? `Drop ${drop.name}` : "Confirm"}</BigButton>}
      </SheetActions>
    </Sheet>
  );
}
