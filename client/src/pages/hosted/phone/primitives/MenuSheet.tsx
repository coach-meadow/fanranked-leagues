/**
 * The hosted phone's menu sheet (the spec's "a menu opens as a sheet"): one list of choices in a bottom sheet, the
 * chosen one green with a check, closing on a pick. Players (slice H2) and the Front Office screens (slice H5) share it.
 * `sub` puts a second line under a choice; `after` adds a second group of plain rows (MenuRow) under the list.
 */
import type { ReactNode } from "react";
import { HostedSheet } from "../shell/HostedSheet";

export interface MenuChoice { value: string; label: ReactNode; sub?: ReactNode }

export function MenuSheet({ title, value, options, onPick, onClose, after }: { title: string; value: string; options: readonly MenuChoice[]; onPick: (v: string) => void; onClose: () => void; after?: ReactNode }) {
  return (
    <HostedSheet title={title} onClose={onClose}>
      <div style={{ paddingBottom: 10 }}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <button key={o.value || "all"} type="button" className="lrow nodot" style={{ minHeight: 48 }} aria-pressed={on} onClick={() => { onPick(o.value); onClose(); }}>
              <span style={on ? { fontWeight: 700, color: "var(--greenTx)" } : undefined}>{o.label}{o.sub != null && <span className="d">{o.sub}</span>}</span>
              <span className="chv">{on ? "✓" : ""}</span>
            </button>
          );
        })}
        {after}
      </div>
    </HostedSheet>
  );
}

/** A plain row in a menu sheet's second group, or in View Settings: a switch (with its check) or an action. */
export function MenuRow({ label, sub, on, onClick, disabled, testId }: { label: ReactNode; sub?: ReactNode; on?: boolean; onClick: () => void; disabled?: boolean; testId?: string }) {
  return (
    <button type="button" className="lrow nodot" style={{ minHeight: 48 }} aria-pressed={on} disabled={disabled} onClick={onClick} data-testid={testId}>
      <span>{label}{sub != null && <span className="d">{sub}</span>}</span>
      <span className="chv">{on ? "✓" : ""}</span>
    </button>
  );
}
