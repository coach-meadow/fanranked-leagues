/**
 * The hosted spec's bottom sheet (spec block `more`): Apple's floating glass sheet with the grabber, a Bebas title
 * (.h3) and the round close button, over a dimmed page. Fixed to the screen and sitting just above the bottom bar, as
 * the spec draws it; focus moves in, Escape closes, the page behind does not scroll (the kit's useModal). `drawn`: the
 * harness draws it in place over a dimmed page, exactly as the spec's phone does.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useModal } from "@/components/leagues/phone/kit/useModal";
import { HostedIcon } from "../icons";
import { clsx as cx } from "clsx";

export function HostedSheet({ title, onClose, children, drawn = false, testId, foot }: { title: string; onClose: () => void; children: ReactNode; drawn?: boolean; testId?: string; /** Pinned under the body (.sh-f): Team Settings' Done. */ foot?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // Mounted closed, then opened on the next frame, so the sheet rises as the kit's does.
  const [on, setOn] = useState(drawn);
  useEffect(() => {
    if (drawn || typeof requestAnimationFrame === "undefined") { setOn(true); return; }
    const r = requestAnimationFrame(() => setOn(true));
    return () => cancelAnimationFrame(r);
  }, [drawn]);
  useModal(!drawn, ref, onClose);
  const sheet = (
    <div ref={ref} className={cx("sheet", !drawn && "smp-fixed hp-sheet", on && "on")} role="dialog" aria-modal={drawn ? undefined : true} aria-label={title} tabIndex={-1} data-testid={testId}>
      <span className="sh-g" />
      <div className="sh-h"><span className="h3">{title}</span><button type="button" className="tb-b" aria-label="Close" onClick={onClose}><HostedIcon name="close" size="s" /></button></div>
      <div className="sh-b">{children}</div>
      {foot != null && <div className="sh-f">{foot}</div>}
    </div>
  );
  if (drawn) return <div className="hp-drawn"><div className="dim" style={{ paddingTop: 160 }}>{sheet}</div></div>;
  return (
    <>
      <div className={cx("scrim", "smp-fixed", on && "on")} onClick={onClose} aria-hidden="true" />
      {sheet}
    </>
  );
}
