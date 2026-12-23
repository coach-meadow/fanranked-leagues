/**The spec's parts (spec/app.css + spec/sm.css, ported verbatim into phoneKit.css under
 * .smp) as React components, so every screen slice draws the same markup the spec draws. Each component writes the
 * spec's own class names and structure; sizes, paddings and colors live only in the stylesheet. Anything a screen needs
 * that is not here: port it from the spec into this file (or a sibling), never restyle a live site component. This file
 * holds the parts the hosted league's phone screens share.
 *
 * Everything must sit inside <PhoneRoot>, which carries the .smp scope and the tokens.
 */
import "./phoneStyles";
import { useRef, type CSSProperties, type ReactNode } from "react";
import { useModal } from "./useModal";
import { getTeamColors } from "@/lib/team-colors";
import { Icon } from "./icons";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/** The scope every phone part needs: the .smp class, the spec's tokens and the phone's 14px/1.35 type. */
export function PhoneRoot({ children, className, style, testId }: { children: ReactNode; className?: string; style?: CSSProperties; testId?: string }) {
  return <div className={cx("smp", className)} style={style} data-testid={testId}>{children}</div>;
}

export { useModal } from "./useModal";

/** .sh: a section head between cards (not a card), Bebas title with a right-hand meta. */
export function SectionHead({ title, level = 2, meta }: { title: ReactNode; level?: 2 | 3; meta?: ReactNode }) {
  return (
    <div className="sh">
      <span className={`h${level}`}>{title}</span>
      {meta != null && <span className="m2">{meta}</span>}
    </div>
  );
}

/** .tm: the club chip in the team's own colors. */
export function ClubChip({ team }: { team: string }) {
  const c = getTeamColors(team);
  return <span className="tm" style={{ background: c.bg, color: c.text }}>{team}</span>;
}

/* ---------- Switches ---------- */

export interface SwitchItem {
  id: string; label: ReactNode;
  /** A choice the read cannot offer (Schedule's Matchup Record on a host that sends none): drawn, not pressable. */
  disabled?: boolean;
  /** Why it is off, for the tooltip and a screen reader. */
  title?: string;
}

/** .seg: the segmented control, its white thumb sliding under the chosen segment. */
export function Seg({ items, active, onChange, style }: { items: SwitchItem[]; active: string; onChange: (id: string) => void; style?: CSSProperties }) {
  const i = Math.max(0, items.findIndex((it) => it.id === active));
  return (
    <div className="seg" role="tablist" style={style}>
      <span className="seg-t" style={{ width: `calc((100% - 4px)/${items.length})`, transform: `translateX(${i * 100}%)` }} />
      {items.map((it) => (
        <button key={it.id} type="button" role="tab" aria-selected={it.id === active} className={cx("seg-b", it.id === active && "on")} disabled={it.disabled} title={it.title} onClick={() => onChange(it.id)}>{it.label}</button>
      ))}
    </div>
  );
}

/* ---------- Figures ---------- */

/** .kpis: a row of stat tiles with Bebas figures (`n` per row, default the count). */
export function Kpis({ items, n }: { items: { value: ReactNode; label: ReactNode; tone?: "g" | "r" }[]; n?: number }) {
  return (
    <div className="kpis" style={{ "--n": n ?? items.length } as CSSProperties}>
      {items.map((k, i) => <div key={i} className="kpi"><b className={k.tone}>{k.value}</b><em>{k.label}</em></div>)}
    </div>
  );
}

/** .tn: a team as its name over its manager (no avatar circles in synced leagues). `me`: the viewer's, in green. */
export function TeamName({ name, manager, me }: { name: ReactNode; manager?: ReactNode; me?: boolean }) {
  return <div className={cx("tn", me && "me")}><b>{name}</b>{manager != null && <span>{manager}</span>}</div>;
}

/* ---------- Buttons ---------- */

/** .btn: 44px, 8px radius. Green fill by default; navy, out (white with a line), ghost (on navy); sm 36px; full width. */
export function Button({ children, variant, small, full, onClick, href, style, disabled }: {
  children: ReactNode; variant?: "navy" | "out" | "ghost" | "gray"; small?: boolean; full?: boolean; onClick?: () => void; href?: string; style?: CSSProperties; disabled?: boolean;
}) {
  const className = cx("btn", variant, small && "sm", full && "full");
  if (href) return <a className={className} href={href} target="_blank" rel="noreferrer" style={style}>{children}</a>;
  return <button type="button" className={className} onClick={onClick} style={style} disabled={disabled}>{children}</button>;
}

/** A quiet one-line state inside a card (loading, empty, error, offseason): the spec's vocabulary for states it does
 *  not draw, never a new style. */
export function QuietLine({ children }: { children: ReactNode }) {
  return <div className="cb sm" data-testid="phone-quiet">{children}</div>;
}

/* ---------- Bottom sheet ---------- */

/**
 * The spec's bottom sheet (.scrim + .sheet, Apple's floating sheet with the grabber): a title row with a close button,
 * a scrolling body and an optional foot. Fixed to the screen, so it opens over any screen. Escape closes it.
 */
export function BottomSheet({ open, title, onClose, children, foot }: { open: boolean; title: string; onClose: () => void; children: ReactNode; foot?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useModal(open, ref, onClose);
  return (
    <>
      <div className={cx("scrim", "smp-fixed", open && "on")} onClick={onClose} aria-hidden="true" />
      <div ref={ref} className={cx("sheet", "smp-fixed", open && "on")} role="dialog" aria-modal={open || undefined} aria-label={title} aria-hidden={!open} tabIndex={-1} data-testid="phone-sheet">
        <span className="sh-g" />
        <div className="sh-h"><span className="h2">{title}</span><button type="button" className="tb-b" aria-label="Close" onClick={onClose}><Icon name="close" size="s" /></button></div>
        <div className="sh-b">{children}</div>
        {foot && <div className="sh-f">{foot}</div>}
      </div>
    </>
  );
}
