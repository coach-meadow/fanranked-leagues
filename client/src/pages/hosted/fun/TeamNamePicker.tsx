import { ChevronDown } from "lucide-react";

/** Team switcher: the team name in the header IS the picker. A
 *  transparent native select sits over the styled name so the platform's own
 *  menu opens on tap; the chevron says it can change. On a team color (TeamBlock, TeamCard) the chevron and the
 *  hover read the block's --tb-sub and --tb-hover; elsewhere the fallbacks are the site's own muted text and card.
 *  The menu sets its own popover colors: on a team color the select inherits the block's white text, and the
 *  platform menu drew every team but the highlighted one white on white.
 */
export function TeamNamePicker({ name, value, franchises, onChange }: { name: string; value: string; franchises: { id: string; name: string }[]; onChange: (id: string) => void }) {
  if (franchises.length < 2) return <>{name}</>;
  return (
    <span className="relative inline-flex min-w-0 max-w-full items-center gap-1.5 rounded px-0.5 hover:bg-[color:var(--tb-hover,hsl(var(--card)))]" title="View another team">
      <span className="break-words">{name}</span>
      <ChevronDown className="h-5 w-5 shrink-0 text-[color:var(--tb-sub,hsl(var(--muted-foreground)))]" />
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Team" className="absolute inset-0 h-full w-full cursor-pointer bg-popover font-sans text-[14px] font-normal text-popover-foreground opacity-0" style={{ fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif" }}>
        {franchises.map((f) => <option key={f.id} value={f.id} className="bg-popover text-popover-foreground">{f.name}</option>)}
      </select>
    </span>
  );
}
