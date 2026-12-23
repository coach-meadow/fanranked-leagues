/** Slice H4's small shared parts, used by several of its screens (each screen chunk imports only this, not another screen). */
import "./h4parts.css";
import type { ReactNode } from "react";
import { clsx as cx } from "clsx";

/** "Age 23" from a read's age, nothing without one. */
export const ageText = (age: unknown): string | null => (typeof age === "number" && Number.isFinite(age) ? `Age ${age}` : null);

/** The spec's footer row of a card ("Load More", "All 10 Managers"), centered. */
export function MoreRow({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <button type="button" className="td link h4-more" onClick={onClick}>{children}</button>;
}

/** The spec's switch (.tog): one size everywhere, a 44px tap target. */
export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={cx("tog", "h4-tog", on && "on")} onClick={() => onChange(!on)} />;
}

/** A switch row (.fl): the title, the line under it, the switch. */
export function SwitchRow({ label, hint, on, onChange, disabled }: { label: string; hint?: ReactNode; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <div className="fl"><span><b>{label}</b>{hint && <span className="d">{hint}</span>}</span><Switch on={on} onChange={onChange} label={label} disabled={disabled} /></div>;
}
