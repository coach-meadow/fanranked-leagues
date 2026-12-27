/**
 * Add or Claim a Player on the desktop Players tab. The drop is picked from a menu here; Pick
 * on My Team keeps the older way, a red dash on the roster row with the Move Tray under it. The move itself, its timing
 * and its words are useAddMove (AddFromTeam.tsx), the same as the tray's.
 */
import { useState } from "react";
import { X } from "lucide-react";
import { MAX_ALT_DROPS } from "@shared/hosted/claimGroups";
import { FOCUS, SmallButton, fmtWhenEt, posList } from "./AppShell";
import { useAddMove, type AddViaTeam } from "./AddFromTeam";
import { CutPenaltyNote } from "./ContractBooks";
import { BidControl, MoveSides, RosterMeter, fromRosterRow } from "./PlayerMoveCard";
import { Field, Select, Sheet } from "./Sheet";

export function AddPlayerSheet({ leagueId, adding, roster, players, loading = false, onPickOnTeam, onClose }: {
  leagueId: string; adding: AddViaTeam; roster: { count: number; max: number };
  /** My roster's rows (team-day), for the drop menus. */ players: any[]; loading?: boolean;
  onPickOnTeam?: () => void; onClose: () => void;
}) {
  const [dropId, setDropId] = useState("");
  const [altIds, setAlts] = useState<string[]>([]);
  const picked = players.find((p) => p.playerId === dropId) ?? null;
  const alts = picked ? altIds.filter((id) => id && id !== dropId) : [];
  const m = useAddMove({ leagueId, adding, roster, picked, alts, onDone: onClose, onShow: false });
  const { claim, room, roomLine, parks } = m;
  const fits = !!picked || room;
  const title = claim ? "Claim a Player" : "Add a Player";
  const when = claim ? (claim.nextRunAt ? `Waivers Run ${fmtWhenEt(claim.nextRunAt)}` : null) : m.tomorrow ? `Effective ${adding.effectiveOn ?? "Tomorrow"}` : null;
  const droppable = players.filter((p) => !p.cantDrop);
  const option = (p: any) => <option key={p.playerId} value={p.playerId}>{p.name}, {posList(p.positions).join(", ")}</option>;
  const altMenus = claim && picked ? Math.min(MAX_ALT_DROPS, alts.length + 1) : 0;
  return (
    <Sheet wide title={title} onClose={onClose} head={
      <div className="flex min-h-[50px] items-center gap-3.5 bg-secondary px-5 py-1.5 text-secondary-foreground">
        <span className="mr-auto font-display text-[24px] leading-none">{title}</span>
        {when && <span className="text-[12px] text-[#D3DBE8]">{when}</span>}
        <button type="button" data-sheet-close onClick={onClose} aria-label="Close" className={`flex h-8 w-8 items-center justify-center rounded-md text-[#D3DBE8] hover:text-white ${FOCUS}`}><X className="h-4 w-4" /></button>
      </div>
    }>
      <div className="-mx-5 -mt-5">
        <MoveSides add={adding.add} claim={!!claim} out={picked ? fromRosterRow(picked) : room ? roomLine : "Pick who goes."} />
      </div>
      <div className="grid gap-4 pt-4">
        <div className="grid grid-cols-3 gap-3">
          <Field label="Drop">
            <Select value={dropId} onChange={setDropId} disabled={loading}>
              <option value="">{loading ? "Loading your roster" : room ? "No drop" : "Pick a drop"}</option>
              {droppable.map(option)}
            </Select>
          </Field>
          {Array.from({ length: altMenus }, (_, k) => (
            <Field key={k} label={`Alternate Drop ${k + 1}`}>
              <Select value={alts[k] ?? ""} onChange={(v) => setAlts(v ? [...alts.slice(0, k), v, ...alts.slice(k + 1)] : alts.slice(0, k))}>
                <option value="">None</option>
                {droppable.filter((p) => p.playerId !== dropId && !alts.some((x, j) => j !== k && x === p.playerId)).map(option)}
              </Select>
            </Field>
          ))}
        </div>
        {picked && adding.contract && <CutPenaltyNote leagueId={leagueId} playerId={picked.playerId} />}
        {m.faab && claim && <BidControl bid={m.bid} onBid={m.setBid} remaining={claim.faabRemaining} limit={claim.bidLimit} problem={m.problem} />}
        <RosterMeter split count={roster.count} max={roster.max} after={fits ? m.after : roster.count} adding={fits && !parks} dropping={!!picked} />
        {m.notes && <div className="text-[12px] text-muted-foreground">{m.notes}</div>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {onPickOnTeam && <button type="button" onClick={onPickOnTeam} className={`mr-auto text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>Pick on My Team</button>}
          <SmallButton variant="outline" onClick={onClose}>Cancel</SmallButton>
          <SmallButton onClick={m.confirm} disabled={!m.canGo || m.busy}>{m.label}</SmallButton>
        </div>
      </div>
    </Sheet>
  );
}
