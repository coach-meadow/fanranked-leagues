/**
 * Before a counter opens the builder: what the builder does, the
 * other team's last word, and, when their offer had a team dropping a player to fit, the choice to keep that drop or
 * take it out (Must Fix 3: a counter never cuts a player nobody chose again). The choice reaches the builder as
 * tableInit's `keepDrops`.
 */
import "./tradeFlowStyles";
import { useRef, useState } from "react";
import { Avatar, FOCUS, SmallButton } from "./AppShell";
import { useSheetChrome } from "./Sheet";
import { teamInitials } from "./TradeDeal";
import { DealSides, NavyDialog } from "./tradeDesk";
import { StatusChip, TeamAva, CheckRow, type CardTeam } from "./TradeDealCard";
import { etShort } from "@shared/hosted/tradeFlowView";
import { COUNTER_SHEET, counterSheetLead, dropWarning, type OfferDrop } from "@shared/hosted/tradeFlowPage";
import type { TradeDollars, TradeMessage } from "@shared/hosted/trades";

export { dropWarning, type OfferDrop };

interface CounterProps {
  /** The team being countered. */
  other: CardTeam;
  /** Their last message on the offer, if any. */
  said: TradeMessage | null;
  drops: OfferDrop[];
  /** The league's offer clock in hours (Offers Expire After): "a fresh 2-day clock". */
  offerHours: number | null;
  onOpen: (keepDrops: boolean) => void;
  onClose: () => void;
}

/** `deal` draws their offer in the sheet (desktop); without it the sheet is the phone's. */
export function TradeCounterSheet({ deal, teams = [], me = null, ...rest }: CounterProps & { deal?: TradeDollars | null; teams?: readonly CardTeam[]; me?: string | null }) {
  return deal ? <CounterDesk deal={deal} teams={teams} me={me} {...rest} /> : <PhoneCounterSheet {...rest} />;
}

/** On desktop their offer shows on the sheet, so you see what you are changing before the builder opens. */
function CounterDesk({ deal, teams, me, other, said, drops, offerHours, onOpen, onClose }: CounterProps & { deal: TradeDollars; teams: readonly CardTeam[]; me: string | null }) {
  const [keep, setKeep] = useState<boolean | null>(drops.length ? null : true);
  const warn = dropWarning(drops);
  return (
    <NavyDialog title={`Counter ${other.name}`} onClose={onClose} width={860} bodyClass="grid content-start gap-4 px-5 py-4"
      foot={<><SmallButton className="ml-auto" variant="outline" onClick={onClose}>Cancel</SmallButton><SmallButton disabled={keep === null} onClick={() => onOpen(keep !== false)}><span data-testid="counter-open">Open the Builder</span></SmallButton></>}>
      {said?.text && (
        <div className="flex gap-2.5"><Avatar text={teamInitials(other.name)} src={other.logoUrl} size={28} textSize={11} /><div><b className="font-semibold">{other.name} said</b> <span className="text-[12px] text-muted-foreground">{etShort(said.at)}</span><div>{said.text}</div></div></div>
      )}
      <DealSides deal={deal} teams={teams} me={me} />
      {warn && (
        <div><b className="font-semibold">{warn}</b> {COUNTER_SHEET.keepAsk}
          <div className="mt-2 flex" role="group" aria-label={COUNTER_SHEET.keepAsk}>
            {([[true, COUNTER_SHEET.keep], [false, COUNTER_SHEET.takeOut]] as [boolean, string][]).map(([v, label], i) => <button key={label} type="button" aria-pressed={keep === v} onClick={() => setKeep(v)} className={`border border-border px-3 py-1.5 text-[12px] font-semibold ${FOCUS} ${i ? "-ml-px rounded-r-[7px]" : "rounded-l-[7px]"} ${keep === v ? "bg-secondary text-secondary-foreground" : "hover:bg-muted"}`}>{label}</button>)}
          </div>
        </div>
      )}
      <p className="text-muted-foreground">{counterSheetLead(offerHours)} {COUNTER_SHEET.after}</p>
    </NavyDialog>
  );
}

function PhoneCounterSheet({ other, said, drops, offerHours, onOpen, onClose }: CounterProps) {
  const panel = useRef<HTMLDivElement>(null);
  useSheetChrome(onClose, panel);
  const [keep, setKeep] = useState<boolean | null>(drops.length ? null : true);
  const warn = dropWarning(drops);
  return (
    <div className="txf tx-sheetwrap" onClick={onClose}>
      <div ref={panel} className="tb-sheet" role="dialog" aria-modal="true" aria-label={`Counter ${other.name}`} onClick={(e) => e.stopPropagation()}>
        <div className="tx-panel-head"><h2 className="tx-panel-title">Counter {other.name}</h2><StatusChip word="Counter" tone="counter" /></div>
        <div className="tb-sheetbody">
          <p style={{ fontSize: 13, lineHeight: 1.5 }}>{counterSheetLead(offerHours)}</p>
          {said?.text && (
            <div className="tx-msg tx-said"><TeamAva team={other} name={other.name} /><div><div><span className="tx-msg-who">{other.name} said</span><span className="tx-msg-when">{etShort(said.at)}</span></div><div style={{ marginTop: 2 }}>{said.text}</div></div></div>
          )}
          {warn && (
            <div className="tx-check is-warn" style={{ fontSize: 12.5 }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9a5300" strokeWidth="3" strokeLinecap="round" aria-hidden><path d="M12 7v6M12 17h.01" /></svg>
              <span><b>{warn}</b> {COUNTER_SHEET.keepAsk}
                <span style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <button type="button" className={`tx-btn tx-btn-sm ${keep === true ? "tx-btn-navy" : "tx-btn-ghost"}`} aria-pressed={keep === true} onClick={() => setKeep(true)}>{COUNTER_SHEET.keep}</button>
                  <button type="button" className={`tx-btn tx-btn-sm ${keep === false ? "tx-btn-navy" : "tx-btn-ghost"}`} aria-pressed={keep === false} onClick={() => setKeep(false)}>{COUNTER_SHEET.takeOut}</button>
                </span>
              </span>
            </div>
          )}
          <CheckRow tone="ok" text={COUNTER_SHEET.after} />
        </div>
        <div className="tb-foot">
          <button type="button" className="tx-bigbtn tx-bigbtn-outline" onClick={onClose}>Cancel</button>
          <button type="button" className="tx-bigbtn tx-bigbtn-navy" disabled={keep === null} onClick={() => onOpen(keep !== false)} data-testid="counter-open">Open the Builder</button>
        </div>
      </div>
    </div>
  );
}
