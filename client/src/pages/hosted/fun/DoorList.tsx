/**
 * The ways to start a league as cards, one tree for phone and desktop (W129). The Start a New League card lists every
 * league type (LEAGUE_TYPES); each opens the wizard with that type picked (W066, Oct 13 2026). The card itself opens it
 * on the standard type. The door page (/leagues/new) renders the list only while no door is open, so the cards are
 * plain buttons, never radios: the empty circle is the cards' approved look and says nothing to a screen reader.
 */
import { LEAGUE_TYPES, type LeagueTypeChoice } from "@shared/hosted/setup";
import { Radio } from "./DesktopShell";
import { SmallButton } from "./AppShell";
import { DOORS, type Door } from "./doors";

type DoorCard = (typeof DOORS)[number];

/** A door card's circle, title, tag and description. */
function DoorText({ d }: { d: DoorCard }) {
  return (
    <>
      <span className="flex items-center gap-2.5"><Radio on={false} /><span className="font-display text-[24px] leading-none">{d.title}</span></span>
      <span className="text-[11px] font-bold text-muted-foreground">{d.tag}</span>
      <span className="text-[13px] leading-relaxed">{d.desc}</span>
    </>
  );
}

export function DoorList({ phone, onPick }: { phone: boolean; onPick: (door: Door, leagueType?: LeagueTypeChoice) => void }) {
  return (
    <div className={phone ? "grid gap-2.5 px-4 pt-3" : "grid gap-3 sm:grid-cols-2 xl:grid-cols-3"} role="group" aria-label="How do you want to start">
      {DOORS.map((d) => d.key === "fresh" ? (
        // A row of type buttons cannot sit inside the card's own button, so the fresh card is a box holding both.
        <div key={d.key} className="flex flex-col gap-2.5 rounded-[9px] border-2 border-border bg-background p-4">
          <button type="button" onClick={() => onPick("fresh")} className="flex flex-col gap-1.5 text-left" data-testid="door-fresh"><DoorText d={d} /></button>
          <div role="group" aria-label="League Type" className="flex flex-wrap gap-1.5" data-testid="door-fresh-types">
            {LEAGUE_TYPES.map((t) => <SmallButton key={t.key} variant="outline" onClick={() => onPick("fresh", t.key)}>{t.label}</SmallButton>)}
          </div>
        </div>
      ) : (
        <button key={d.key} type="button" onClick={() => onPick(d.key)} className="flex flex-col gap-1.5 rounded-[9px] border-2 p-4 text-left border-border bg-background" data-testid={`door-${d.key}`}>
          <DoorText d={d} />
        </button>
      ))}
    </div>
  );
}
