/**
 * Before a counter opens the builder: what the builder does, the
 * other team's last word, and, when their offer had a team dropping a player to fit, the choice to keep that drop or
 * take it out (Must Fix 3: a counter never cuts a player nobody chose again). The choice reaches the builder as
 * tableInit's `keepDrops`.
 */
import "./tradeFlowStyles";
import { useRef, useState } from "react";
import { useSheetChrome } from "./Sheet";
import { StatusChip, TeamAva, CheckRow, type CardTeam } from "./TradeDealCard";
import { etShort } from "@shared/hosted/tradeFlowView";
import { COUNTER_SHEET, counterSheetLead, dropWarning, type OfferDrop } from "@shared/hosted/tradeFlowPage";
import type { TradeMessage } from "@shared/hosted/trades";

export { dropWarning, type OfferDrop };

export function TradeCounterSheet({ other, said, drops, offerHours, onOpen, onClose }: {
  /** The team being countered. */
  other: CardTeam;
  /** Their last message on the offer, if any. */
  said: TradeMessage | null;
  drops: OfferDrop[];
  /** The league's offer clock in hours (Offers Expire After): "a fresh 2-day clock". */
  offerHours: number | null;
  onOpen: (keepDrops: boolean) => void;
  onClose: () => void;
}) {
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
