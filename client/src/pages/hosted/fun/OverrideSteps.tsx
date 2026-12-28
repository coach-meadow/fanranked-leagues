/**
 * The Commissioner Override in the move sheet: with Commissioner Mode on, the Minors and IL
 * spots the league's rules refuse a player, each with why, then one step that shows what moves and how long it lasts.
 * What is offered, the counts and every word are shared/hosted/slotOverrides.ts; the write is PUT /roster/override.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { slotCode, type RosterSlots } from "@shared/hosted/rosterSlots";
import { OVERRIDE_HEAD, OVERRIDE_SEAT, OVERRIDE_UNTIL_HEAD, overrideButton, overrideCounts, overrideDone, overrideOfferLine, overrideTitle, type OverrideEnds, type OverrideOffer } from "@shared/hosted/slotOverrides";
import { FOCUS } from "./AppShell";
import { invalidateLeague } from "./leagueKeys";
import { errMsg, inputCls } from "./Sheet";
import { usePress } from "./usePress";

/** What the sheet needs from the page: the team being edited, its active roster count, and the ends to choose from. */
export interface OverrideControl { leagueId: string; franchiseId: string; slots: RosterSlots | null; roster: { count: number; max: number }; ends: { ends: OverrideEnds; label: string }[]; /** The first day an override may end. */ minDate: string }

const HEAD = "font-display text-[18px] font-normal leading-none text-secondary dark:text-foreground";
/** The commissioner's option rows: a radio and a name (this sheet's ends, the pick sheet's teams). */
export function OptionRow({ on, onClick, label, end }: { on: boolean; onClick: () => void; label: string; end?: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick} className={`flex min-h-[50px] w-full items-center gap-2.5 border-b border-border/60 px-1 py-1.5 text-left last:border-b-0 ${FOCUS}`}>
      <span aria-hidden className={`h-5 w-5 shrink-0 rounded-full ${on ? "border-[6px] border-primary" : "border-2 border-muted-foreground/60"}`} />
      <span className="min-w-0 flex-1 text-[14px] font-semibold [overflow-wrap:anywhere]">{label}</span>
      {end && <span className="shrink-0 text-[12.5px] text-muted-foreground">{end}</span>}
    </button>
  );
}

/** The section at the top of the move sheet. */
export function OverrideSection({ offers, onPick }: { offers: OverrideOffer[]; onPick: (o: OverrideOffer) => void }) {
  if (!offers.length) return null;
  return (
    <div className="mt-4" data-testid="override-section">
      <div className={HEAD}>{OVERRIDE_HEAD}</div>
      <div className="mt-1">
        {offers.map((o) => (
          <button key={o.slot} type="button" disabled={o.full} onClick={() => onPick(o)} className={`flex min-h-12 w-full items-center gap-2 border-b border-border/60 px-1 py-1.5 text-left last:border-b-0 active:bg-primary/10 disabled:opacity-55 ${FOCUS}`}>
            <span className="flex h-7 w-9 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground"><span className="font-display text-[15px] font-normal leading-none">{slotCode(OVERRIDE_SEAT[o.slot])}</span></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-semibold leading-[1.15]">{overrideTitle(o.slot)}</span>
              <span className="mt-0.5 block text-[12px] text-muted-foreground">{overrideOfferLine(o)}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** The confirm step, in place of the sheet's list. */
export function OverrideConfirm({ player, offer, control, onBack, onDone }: { player: { playerId: string; name: string }; offer: OverrideOffer; control: OverrideControl; onBack: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [ends, setEnds] = useState<OverrideEnds>(control.ends[0]?.ends ?? "me");
  const [until, setUntil] = useState("");
  const save = usePress(async () => {
    try {
      await apiRequest("PUT", `/api/hosted/leagues/${control.leagueId}/roster/override`, { franchiseId: control.franchiseId, playerId: player.playerId, slot: offer.slot, ends, ...(ends === "date" ? { until } : {}) });
      invalidateLeague(qc, control.leagueId);
      toast({ title: overrideDone(player.name, offer.slot) });
      onDone();
    } catch (e) { toast({ title: "Not moved", description: errMsg(e), variant: "destructive" }); }
  });
  return (
    <div data-testid="override-confirm">
      <div className={HEAD}>{overrideTitle(offer.slot)}</div>
      <div className="mt-1 text-[13px] text-muted-foreground">{offer.reason}</div>
      <dl className="mt-3 border-y border-border text-[14px]">
        {overrideCounts(offer, control.roster).map((c) => (
          <div key={c.label} className="flex items-center justify-between gap-3 border-b border-border/60 py-2 last:border-b-0">
            <dt>{c.label}</dt>
            <dd className="tabular-nums text-muted-foreground">{c.from} to <b className="font-semibold text-foreground">{c.to} of {c.of}</b></dd>
          </div>
        ))}
      </dl>
      <div className={`mt-4 ${HEAD}`} id="override-until">{OVERRIDE_UNTIL_HEAD}</div>
      <div role="radiogroup" aria-labelledby="override-until" className="mt-1">
        {control.ends.map((o) => <OptionRow key={o.ends} on={ends === o.ends} onClick={() => setEnds(o.ends)} label={o.label} />)}
      </div>
      {ends === "date" && <input type="date" aria-label="Date" min={control.minDate} value={until} onChange={(e) => setUntil(e.target.value)} className={`mt-1 ${inputCls}`} />}
      <div className="mt-4 grid grid-cols-2 gap-2.5">
        <button type="button" onClick={onBack} className={`h-11 rounded-md border border-border bg-background text-[14px] font-bold ${FOCUS}`}>Back</button>
        <button type="button" onClick={save.press} disabled={save.busy || (ends === "date" && !until)} className={`h-11 rounded-md bg-primary text-[14px] font-bold text-primary-foreground disabled:opacity-50 ${FOCUS}`}>{overrideButton(offer.slot)}</button>
      </div>
    </div>
  );
}
