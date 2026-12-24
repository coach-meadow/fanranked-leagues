/**
 * A trade action that carries words: Decline, Withdraw, Veto, Flag and Reverse open this sheet with its own message box and a confirm
 * button, so the reason never borrows the comment line and one stray tap never ends an offer. `minLength` makes the
 * message required (the server's veto and flag reasons need three characters). The confirm is red only for an act
 * that ends a deal (Decline, Veto, Reverse); Withdraw and Flag are navy. Decline offers "Counter ›" instead. Drawn in
 * Tailwind with the boards' values, not tradeFlow.css: the ledger opens it too, without the trade flow loaded.
 */
import { useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { SmallButton } from "./AppShell";
import { useSheetChrome } from "./Sheet";
import { useWideScreen } from "./TradeDeal";
import { NavyDialog } from "./tradeDesk";

/** The boards' big button (tradeFlow.css .tx-bigbtn), in Tailwind. */
const BIG = "flex min-h-11 w-full items-center justify-center rounded-[9px] px-4 py-2 text-center text-sm font-bold leading-tight disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary";

interface ReasonProps {
  title: string;
  /** One line on what happens. */
  lead: string;
  label: string;
  placeholder: string;
  confirm: string;
  minLength?: number;
  /** The deal, drawn above the message. */
  children?: ReactNode;
  /** The confirm button's color: red ends a deal, navy does not. */
  tone?: "red" | "navy";
  /** Decline's way out: "Want to change it instead? Counter ›". */
  onCounter?: () => void;
  onConfirm: (text: string) => Promise<unknown>;
  onClose: () => void;
}

export function TradeReasonSheet(props: ReasonProps) {
  return useWideScreen("(min-width: 900px)") ? <ReasonDesk {...props} /> : <PhoneReasonSheet {...props} />;
}

function useReason({ minLength = 0, onConfirm }: ReasonProps) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const short = text.trim().length < minLength;
  const go = async () => { if (short || busy) return; setBusy(true); try { await onConfirm(text.trim()); } finally { setBusy(false); } };
  return { text, setText, busy, short, go };
}

/** On desktop: the deal's two sides across the top and the message full width under them. */
function ReasonDesk(props: ReasonProps) {
  const { title, lead, label, placeholder, confirm, minLength = 0, children, tone = "red", onCounter, onClose } = props;
  const { text, setText, busy, short, go } = useReason(props);
  return (
    <NavyDialog title={title} onClose={onClose} width={children ? 860 : 560} bodyClass="grid content-start gap-3 px-5 py-4"
      foot={<>
        <span className="mr-auto text-[13px] text-muted-foreground">{onCounter && <>Want to change it instead? <button type="button" className="font-semibold text-primary hover:underline" onClick={onCounter}>Counter ›</button></>}</span>
        <SmallButton variant="outline" onClick={onClose}>Cancel</SmallButton>
        <SmallButton variant={tone === "red" ? "primary" : "navy"} className={tone === "red" ? "!bg-destructive !text-destructive-foreground" : ""} disabled={short || busy} onClick={go}><span data-testid="reason-confirm">{busy ? "Working" : confirm}</span></SmallButton>
      </>}>
      {children}
      <p className="text-[13px] text-muted-foreground">{lead}</p>
      <div>
        <label htmlFor="tx-reason" className="mb-1 block text-[12px] font-semibold text-muted-foreground">{label}</label>
        <textarea id="tx-reason" className="min-h-20 w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-[14px] text-foreground" value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} maxLength={500} rows={3} />
        {minLength > 0 && <div className="mt-0.5 text-[12px] text-muted-foreground">Required.</div>}
      </div>
    </NavyDialog>
  );
}

function PhoneReasonSheet(props: ReasonProps) {
  const { title, lead, label, placeholder, confirm, minLength = 0, children, tone = "red", onCounter, onClose } = props;
  const { text, setText, busy, short, go } = useReason(props);
  const panel = useRef<HTMLDivElement>(null);
  useSheetChrome(onClose, panel);
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[rgba(15,23,42,.45)] p-6" onClick={onClose}>
      <div ref={panel} className="flex max-h-[calc(100dvh-48px)] w-full max-w-[445px] flex-col overflow-hidden rounded-xl border border-border bg-background shadow-[0_20px_60px_rgba(15,23,42,.18)]" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="flex min-h-12 items-center justify-between gap-4 border-b border-border px-5"><h2 className="py-3 font-display text-[22px] font-normal leading-none text-secondary dark:text-foreground">{title}</h2><button type="button" data-sheet-close className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-secondary" aria-label="Close" onClick={onClose}><X className="h-4 w-4" /></button></div>
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-[18px] py-3.5">
          <p className="text-[13px] text-muted-foreground">{lead}</p>
          {children}
          <div>
            <label htmlFor="tx-reason" className="mb-1 block text-[11px] font-bold text-muted-foreground">{label}</label>
            <textarea id="tx-reason" className="min-h-16 w-full resize-y rounded-md border border-border bg-background px-2.5 py-2 text-base text-foreground" value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} maxLength={500} rows={3} />
            {minLength > 0 && <div className="mt-0.5 text-[11px] text-muted-foreground">Required.</div>}
          </div>
          {onCounter && <div className="text-[12px] text-muted-foreground">Want to change it instead? <button type="button" className="font-bold text-primary hover:underline" onClick={onCounter}>Counter ›</button></div>}
        </div>
        <div className="mt-auto grid grid-cols-[1fr_1.6fr] gap-2 border-t border-border bg-background px-4 py-3">
          <button type="button" className={`${BIG} border border-border bg-background text-foreground`} onClick={onClose}>Cancel</button>
          <button type="button" className={`${BIG} ${tone === "red" ? "bg-destructive text-destructive-foreground" : "bg-secondary text-secondary-foreground"}`} onClick={go} disabled={short || busy} data-testid="reason-confirm">{busy ? "Working" : confirm}</button>
        </div>
      </div>
    </div>
  );
}
