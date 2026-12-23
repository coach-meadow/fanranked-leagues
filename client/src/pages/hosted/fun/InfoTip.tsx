/**
 * InfoTip: a small "i" button beside a settings label that opens
 * a plain-English explanation inline, below the field. Tap to open, tap again
 * to close, so it works the same on a phone as with a mouse; nothing depends
 * on hover. The copy lives in shared/hosted/settingsHelp.ts.
 *
 * Field, Toggle, SettingsSection and SubHead take a `help` key and render the
 * button and text themselves. <InfoTip k="..." /> is the self-contained form
 * for a label written out by hand: the button sits after the label text and
 * the explanation opens as a block under it.
 */
import { useId, useState, type MouseEvent } from "react";
import { Info } from "lucide-react";
import { SETTINGS_HELP, type SettingsHelpKey } from "@shared/hosted/settingsHelp";

/** Buttons and notes often sit inside a <label>; stop the click from toggling or focusing its control. */
const hold = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); };

export function InfoTipButton({ k, open, onToggle, controls }: { k: SettingsHelpKey; open: boolean; onToggle: () => void; controls: string }) {
  // Out of the phone's 44px button floor (index.css), which would push the label row above its control; the after:
  // inset keeps a tap area of about 40px around the 20px dot (W094).
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      data-setting={k}
      aria-label={`${open ? "Hide" : "What is"} ${SETTINGS_HELP[k].label}`}
      onClick={(e) => { hold(e); onToggle(); }}
      data-no-touch-target=""
      className={`relative ml-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full align-middle transition-colors after:absolute after:-inset-2.5 after:content-[''] ${open ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}
    >
      <Info className="h-3.5 w-3.5" aria-hidden />
    </button>
  );
}

export function InfoTipText({ k, id }: { k: SettingsHelpKey; id: string }) {
  const h: { help: string; example?: string } = SETTINGS_HELP[k];
  return (
    <span id={id} role="note" onClick={hold} className="mt-1.5 block cursor-default rounded-md bg-muted px-2.5 py-2 text-left text-[12px] font-normal leading-snug text-foreground">
      {h.help}
      {h.example && <span className="mt-1 block text-muted-foreground">For example: {h.example}</span>}
    </span>
  );
}

/** Open state and ids for a label that renders the button and the text in different places. */
export function useInfoTip() {
  const [open, setOpen] = useState(false);
  const id = useId();
  return { open, toggle: () => setOpen((o) => !o), id };
}

/** Button plus explanation in one: put it right after the label text. */
export function InfoTip({ k }: { k: SettingsHelpKey }) {
  const t = useInfoTip();
  return (
    <>
      <InfoTipButton k={k} open={t.open} onToggle={t.toggle} controls={t.id} />
      {t.open && <InfoTipText k={k} id={t.id} />}
    </>
  );
}
