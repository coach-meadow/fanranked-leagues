/** Small parts League History's desktop pages share: the underlined tabs, a season's stepper and a team's name. */
import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { FOCUS } from "./AppShell";
import type { IntentProps } from "./prefetch";

/** The hub's views, and an open season's pages: words on a line, the open one underlined in green. */
export function LineTabs<T extends string>({ items, active, onChange, label }: { items: readonly { key: T; label: string }[]; active: T; onChange: (k: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-x-5">
      {items.map((t) => {
        const on = t.key === active;
        return <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => onChange(t.key)} className={`whitespace-nowrap border-b-2 pb-[5px] pt-[7px] text-[13px] font-semibold ${FOCUS} ${on ? "border-primary text-secondary dark:text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{t.label}</button>;
      })}
    </div>
  );
}

/** Back, where it stands, forward. In a card's navy head it takes the head's light colors. */
export function LineStepper({ label, unit, onPrev, onNext, prevIntent, nextIntent, navy = false }: {
  label: string; /** What a step moves by, for the buttons' names: "week", "season". */ unit: string;
  onPrev?: () => void; onNext?: () => void; prevIntent?: IntentProps; nextIntent?: IntentProps; navy?: boolean;
}) {
  const edge = navy ? "border-[#50648A]" : "border-border";
  const btn = `flex h-8 w-8 items-center justify-center disabled:opacity-40 ${FOCUS}`;
  return (
    <span className={`inline-flex shrink-0 items-center overflow-hidden rounded-[7px] border ${edge} ${navy ? "" : "bg-background"}`}>
      <button type="button" aria-label={`Previous ${unit}`} disabled={!onPrev} onClick={onPrev} {...prevIntent} className={btn}><ChevronLeft className="h-4 w-4" /></button>
      <span className={`flex h-8 items-center border-x px-3 text-[12px] font-semibold tabular-nums ${edge}`}>{label}</span>
      <button type="button" aria-label={`Next ${unit}`} disabled={!onNext} onClick={onNext} {...nextIntent} className={btn}><ChevronRight className="h-4 w-4" /></button>
    </span>
  );
}

/** A team's name in green, which opens the team while it is in the league; a team that left reads in plain ink. */
export function TeamName({ id, name, onTeam, className = "" }: { id: string | null | undefined; name: ReactNode; onTeam?: (id: string) => void; className?: string }) {
  const cls = `font-semibold leading-tight [overflow-wrap:anywhere] ${id ? "text-primary" : ""} ${className}`;
  return id && onTeam ? <button type="button" data-no-touch-target="" onClick={() => onTeam(id)} className={`text-left ${cls} hover:underline ${FOCUS}`}>{name}</button> : <span className={cls}>{name}</span>;
}
