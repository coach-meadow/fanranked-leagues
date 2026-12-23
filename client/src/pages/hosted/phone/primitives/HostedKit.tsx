/**
 * Hosted Leagues on Phones: the shared parts every hosted phone screen draws with, ported from the spec's helpers
 * (tools/glib.mjs: prow, th, nb, seg, sh, card, plist, kpis, vtabs, tn) with the spec's own class names, so a screen's
 * markup is the spec's markup. Sizes, paddings and colors live only in the stylesheets (the kit's phoneKit.css and the
 * generated hostedPhone.css).
 *
 * Everything must sit inside <HostedRoot> (the kit's .smp scope plus the hosted .hsp scope).
 */
import "../styles";
import { Fragment, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { ClubChip } from "@/components/leagues/phone/kit/PhoneKit";
import { PlayerOverrideMark, usePlayerCard } from "../../fun/PlayerCard";
import { chgText, chgTone } from "./money";
import { clsx as cx } from "clsx";

export { Seg, SectionHead, Kpis, TeamName, ClubChip, QuietLine, Button, BottomSheet, useModal } from "@/components/leagues/phone/kit/PhoneKit";
export type { SwitchItem } from "@/components/leagues/phone/kit/PhoneKit";
export { usd, val, chgText, chgTone } from "./money";

/** The hosted phone's scope: the kit's .smp (tokens, the phone's 14px/1.35 type, phoneKit.css) and .hsp (hostedPhone.css). */
export function HostedRoot({ children, className, style, testId }: { children: ReactNode; className?: string; style?: CSSProperties; testId?: string }) {
  return <div className={cx("smp", "hsp", className)} style={style} data-testid={testId}>{children}</div>;
}

/** The navy segmented control (spec: seg(...).replace("seg", "seg nvs")): Matchups' This Week / Schedule, the matchup's
 *  Week / Day and Box Score team switch, and the Players tab's Hitters / Pitchers. The kit's Seg takes no class, so the markup is drawn here. */
export function NvSeg({ items, active, onChange, style }: { items: { id: string; label: ReactNode }[]; active: string; onChange: (id: string) => void; style?: CSSProperties }) {
  const i = Math.max(0, items.findIndex((it) => it.id === active));
  return (
    <div className="seg nvs" role="tablist" style={style}>
      <span className="seg-t" style={{ width: `calc((100% - 4px)/${items.length})`, transform: `translateX(${i * 100}%)` }} />
      {items.map((it) => (
        <button key={it.id} type="button" role="tab" aria-selected={it.id === active} className={cx("seg-b", it.id === active && "on")} onClick={() => onChange(it.id)}>{it.label}</button>
      ))}
    </div>
  );
}

/* ---------- Money ---------- */

/** A change in dollars, signed and colored (glib chg): +$26.2 in green, -$48.4 in red. */
export function Chg({ n, unit }: { n: number; unit?: string }) {
  return <span className={chgTone(n)}>{chgText(n, unit)}</span>;
}

/* ---------- The player row (glib prow) ---------- */

/** A trailing action (glib btnOf): one 76x40 button, "primary" (green), "out" (white with a line), "done" (green with a
 *  check), "off" (gray, disabled: a tag already used). */
export interface RowAction { label: string; kind: "primary" | "out" | "done" | "off"; onClick?: () => void; disabled?: boolean; ariaLabel?: string }
/** The round + for Add (glib act: "add"). */
export interface RowAdd { add: true; onClick?: () => void; ariaLabel?: string; disabled?: boolean }

function ActButton({ a }: { a: RowAction | RowAdd }) {
  if ("add" in a) return <button type="button" className="addb" aria-label={a.ariaLabel ?? "Add"} onClick={a.onClick} disabled={a.disabled}>+</button>;
  const off = a.kind === "off" || a.disabled;
  return (
    <button type="button" className={cx("btn", a.kind === "done" && "done", a.kind === "off" && "gray", a.kind === "out" && "out", "pa")} disabled={off} onClick={a.onClick} aria-label={a.ariaLabel}>
      {a.kind === "done" ? "✓ " : ""}{a.label}
    </button>
  );
}

const isZero = (s: ReactNode) => s === "-" || s === "-/-";

export interface HostedPlayerRowProps {
  /** The slot tile (C, 1B, BN, IL). Leave it out for a list row (no tile, the name takes the width). */
  slot?: ReactNode;
  /** A bench or reserve row: gray row and gray tile (.pr.bench, .pr-s.bn). */
  bench?: boolean;
  /** A row that needs action (not in the lineup): amber row (.pr.alert). */
  alert?: boolean;
  /** The viewer's own row: green tint (.pr.me). */
  me?: boolean;
  /** The full name, never shortened or cut (it wraps). */
  name: ReactNode;
  /** Drawn right after the name (a keeper's K). */
  mark?: ReactNode;
  /** Opens this player's card on a tap of the name, through today's hosted PlayerCardProvider (fun/PlayerCard.tsx). */
  playerId?: string | null;
  /** In place of the card: what a tap of the name does. */
  onName?: () => void;
  /** The MLB club for the color chip (.tm). */
  club?: string | null;
  /** Positions as shown: "1B, C". */
  pos?: ReactNode;
  /** Line 2 after the positions, joined by " · ": "Age 27", then ONE of contract term, rank, owner, nominator, status. */
  meta?: ReactNode[];
  /** Line 1's right figure in Bebas navy (.pf): a salary ($26), a value ($27.2). */
  right?: ReactNode;
  /** Line 2's right side (.gm): the game, the years. On a row with a button it goes in `detail` instead. */
  rightSub?: ReactNode;
  /** Line 2's right end, under the right figure, outside .gm: a contract's year boxes (LedgerKit YearBoxes). */
  box?: ReactNode;
  /** Line 3 as a stat line under the column heads (.pr-c.cc); "-" and "-/-" draw quiet. Needs `cols`. */
  stats?: ReactNode[];
  /** The stat line's grid-template-columns: the same string as the ColHead above it. */
  cols?: string;
  /** Line 3 as one detail line (.pd): a bid, Frank $ and the gap, next season's salary. */
  detail?: ReactNode;
  /** One trailing action: a 76x40 button, or the round + for Add. */
  act?: RowAction | RowAdd;
  /** Two actions as a full-width pair under the row (Tag, Let Go). */
  acts?: [RowAction, RowAction];
  /** Anything else across the row's full width at its foot (the Dynasty ledger's years buttons). */
  extra?: ReactNode;
  className?: string;
}

/**
 * One player per row, the spec's one format (glib prow; the rules are in its comment and in the `rows` block):
 * line 1 the green name and the Bebas navy right figure; line 2 the club chip, positions and context; line 3 a stat
 * line or one detail line; an optional 76x40 action or the round + for Add, or a pair of actions under the row.
 */
export function HostedPlayerRow(p: HostedPlayerRowProps) {
  const openCard = usePlayerCard();
  const meta = [p.pos, ...(p.meta ?? [])].filter((x) => x != null && x !== "" && x !== false);
  const onName = p.onName ?? (p.playerId && openCard ? () => openCard(p.playerId!, typeof p.name === "string" ? p.name : undefined) : undefined);
  const nameKey = onName ? (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onName(); } } : undefined;
  const hasSlot = p.slot != null;
  const cols = [hasSlot ? "38px" : "", "minmax(0,1fr)", p.act ? ("add" in p.act ? "44px" : "76px") : ""].filter(Boolean).join(" ");
  return (
    <div className={cx("pr", p.bench && "bench", p.alert && "alert", p.me && "me", p.className)} style={{ gridTemplateColumns: cols }}>
      {hasSlot && <span className={cx("pr-s", p.bench && "bn")}>{p.slot}</span>}
      <span className="pr-m">
        <span className="pr-h">
          <span className="pr-n" style={{ whiteSpace: "normal" }} {...(onName ? { role: "button", tabIndex: 0, onClick: onName, onKeyDown: nameKey } : {})}>{p.name}{p.mark}{p.playerId && <PlayerOverrideMark id={p.playerId} />}</span>
          {p.right != null && <span className="pf">{p.right}</span>}
        </span>
        <span className="pr-t">
          <span className="row" style={{ gap: 5, minWidth: 0 }}>
            {p.club && <ClubChip team={p.club} />}
            <span className="pm">{meta.map((m, i) => <Fragment key={i}>{i > 0 && " · "}{m}</Fragment>)}</span>
          </span>
          {p.rightSub != null && <span className="gm">{p.rightSub}</span>}
          {p.box}
        </span>
        {p.detail != null && <span className="pd">{p.detail}</span>}
      </span>
      {p.act && <ActButton a={p.act} />}
      {p.stats && (
        <div className="pr-c cc" style={{ gridTemplateColumns: p.cols }}>
          {p.stats.map((s, i) => <span key={i} className={isZero(s) ? "z" : undefined}>{s}</span>)}
        </div>
      )}
      {p.acts && <div className="pacts">{p.acts.map((a, i) => <ActButton key={i} a={a} />)}</div>}
      {p.extra}
    </div>
  );
}

/* ---------- Heads, bands, tabs ---------- */

/** A column head over the stat line of player rows (glib th): `cols` is the rows' stat grid; `pl` the left padding
 *  (10 by default, the row's own); `nv` the navy head. */
export function ColHead({ cols, heads, nv, pl = 10 }: { cols: string; heads: ReactNode[]; nv?: boolean; pl?: number }) {
  return (
    <div className={cx("th", "thc", nv && "nv")} style={{ gridTemplateColumns: cols, paddingLeft: pl }}>
      {heads.map((h, i) => <span key={i}>{h}</span>)}
    </div>
  );
}

export interface BandItem { id: string; label: ReactNode }

/** The navy band that switches a table (glib nb: Hitters / Pitchers), its lime underline sliding under the chosen one. */
export function NavyBand({ items, active, onChange }: { items: BandItem[]; active: string; onChange: (id: string) => void }) {
  const i = Math.max(0, items.findIndex((it) => it.id === active));
  return (
    <div className="nb" role="tablist">
      {items.map((it) => (
        <button key={it.id} type="button" role="tab" aria-selected={it.id === active} className={it.id === active ? "on" : undefined} onClick={() => onChange(it.id)}>{it.label}</button>
      ))}
      <span className="ti" style={{ width: `${100 / Math.max(1, items.length)}%`, transform: `translateX(${i * 100}%)` }} />
    </div>
  );
}

/** Page tabs with the green underline (glib vtabs): up to four share the width; five or more scroll in one row, never
 *  two rows. */
export function ViewTabs({ items, active, onChange }: { items: BandItem[]; active: string; onChange: (id: string) => void }) {
  return (
    <div className={cx("ptabs", items.length > 4 && "scr")} role="tablist" style={{ position: "relative", top: 0 }}>
      {items.map((it) => (
        <button key={it.id} type="button" role="tab" aria-selected={it.id === active} className={it.id === active ? "on" : undefined} onClick={() => onChange(it.id)}>{it.label}</button>
      ))}
    </div>
  );
}

/* ---------- Cards and lists ---------- */

/** A white card in the page's stack (glib card): .stack > .card. */
export function HostedCard({ children, style, cardStyle }: { children: ReactNode; style?: CSSProperties; cardStyle?: CSSProperties }) {
  return <div className="stack" style={style}><div className="card" style={cardStyle}>{children}</div></div>;
}

/** Player rows in a white card, with a "show all" footer row when there are more (glib plist). */
export function PlayerList({ children, more, onMore }: { children: ReactNode; more?: ReactNode; onMore?: () => void }) {
  return (
    <HostedCard>
      {children}
      {more != null && <button type="button" className="td link" style={{ gridTemplateColumns: "1fr", textAlign: "center" }} onClick={onMore}>{more}</button>}
    </HostedCard>
  );
}
