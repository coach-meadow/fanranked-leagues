/** League History on the desktop, the small pieces its Drafts, Records, Teams and Trades layouts share: a menu in a
 *  card's head, a team with its circle, a list that opens the rest of itself. */
import { useState, type ReactNode } from "react";
import { Avatar, FOCUS } from "./AppShell";
import { useFramePad } from "./leagueFrame";
import { teamInitials } from "./teamInitials";

export type TeamLogo = ((fid: string) => string | null | undefined) | undefined;

const SELECT = `h-[31px] max-w-full rounded-[7px] border border-border bg-background px-2 text-[12.5px] font-medium text-foreground ${FOCUS}`;

/** A menu that reads on a navy head and on the page alike. */
export function DeskSelect({ label, value, onChange, items, showLabel = false }: { label: string; value: string; onChange: (v: string) => void; items: readonly (readonly [string, string])[]; /** Draws the label before the menu. */ showLabel?: boolean }) {
  const menu = <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={SELECT}>{items.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
  return showLabel ? <span className="inline-flex items-center gap-2 text-[12.5px]">{label}{menu}</span> : menu;
}

/** An outlined button for a navy head. */
export function HeadButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" onClick={onClick} className={`inline-flex h-[31px] items-center gap-1.5 whitespace-nowrap rounded-[7px] border border-[#50648A] px-3 text-[12.5px] font-semibold hover:bg-white/10 ${FOCUS}`}>{children}</button>;
}

/** A team's circle; grey for a team that left. */
export function DeskCircle({ id, name, flogo, size = 24, former = false }: { id: string | null; name: string; flogo: TeamLogo; size?: number; former?: boolean }) {
  return <Avatar text={teamInitials(name)} src={(id && flogo?.(id)) || null} size={size} textSize={Math.max(11, Math.round(size * 0.34))} title={name} teamId={id} muted={former} />;
}

/** A team's circle and name, with a small line under the name. `onOpen` makes the name a link. */
export function DeskTeam({ id, name, flogo, size = 24, me = false, sub, onOpen, former = false }: { id: string | null; name: string; flogo: TeamLogo; size?: number; me?: boolean; sub?: ReactNode; onOpen?: () => void; /** A team that left: its circle is grey. */ former?: boolean }) {
  const cls = `[overflow-wrap:anywhere] ${me ? "font-bold text-primary" : onOpen ? "font-semibold text-primary" : "font-semibold"}`;
  return (
    <span className="inline-flex min-w-0 items-center gap-2.5">
      <DeskCircle id={id} name={name} flogo={flogo} size={size} former={former} />
      <span className="min-w-0 leading-tight">
        {onOpen ? <button type="button" onClick={onOpen} className={`text-left hover:underline ${cls} ${FOCUS}`}>{name}</button> : <span className={cls}>{name}</span>}
        {sub != null && sub !== "" && <span className="mt-0.5 block text-[12px] font-normal text-muted-foreground">{sub}</span>}
      </span>
    </span>
  );
}

/** A quiet text link in a card. */
export function DeskLink({ onClick, children, ...rest }: { onClick: () => void; children: ReactNode } & Record<string, unknown>) {
  return <button type="button" onClick={onClick} {...rest} className={`whitespace-nowrap font-semibold text-primary hover:underline ${FOCUS}`}>{children}</button>;
}

/** The first `n` of a list, and whether the rest is open. */
export function useShowAll<T>(items: readonly T[], n: number) {
  const [all, setAll] = useState(false);
  return { shown: all ? items : items.slice(0, n), all, toggle: () => setAll((x) => !x), more: items.length > n };
}

/** "Show all 26 rounds" under a list, and "Show 8 rounds" once it is open. */
export function ShowAllRow({ s, n, total, unit }: { s: { all: boolean; toggle: () => void; more: boolean }; n: number; total: number; unit: string }) {
  const pad = useFramePad();
  if (!s.more) return null;
  return <div className={`border-t border-border ${pad} py-3 text-[12.5px]`}><DeskLink onClick={s.toggle}>{s.all ? `Show ${n} ${unit}` : `Show all ${total} ${unit}`}</DeskLink></div>;
}
