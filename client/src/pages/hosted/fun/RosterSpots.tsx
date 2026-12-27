/**
 * Roster Spots: a team's filled and open spots, starters, bench, IL and MiLB alike. The desktop rail's
 * card, and on the phone the same rows closed under the roster beside Keeper Value and the Outlook. The counts and
 * words come from shared/hosted/rosterSpots.ts over the roster table's own read; this file lays them out.
 */
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TeamBadge } from "@/components/ui/team-badge";
import { benchFor, findLabel, rosterSpots, type RosterSpotRow, type RosterSpots } from "@shared/hosted/rosterSpots";
import { isCustomSlotKey } from "@shared/hosted/rosterSlots";
import { Card, CardHead } from "./DesktopShell";
import { FOCUS } from "./AppShell";
import { RAIL_LINK, useSeatMove, useTeamDayToday } from "./railRows";

interface SpotsProps {
  leagueId: string;
  franchiseId: string;
  settings: unknown;
  /** The signed-in manager's own team: open spots get their Fill and Add. */
  own: boolean;
  /** Opens the Players tab. */
  onPlayers?: () => void;
}

/** Today's spots for the team in view; null where there is nothing to count (best ball, a hidden lineup, no roster). */
function useSpots({ leagueId, franchiseId, settings }: SpotsProps): { day: any; spots: RosterSpots } | null {
  const day = useTeamDayToday(leagueId, franchiseId);
  if (!day || day.lineupHidden || day.bestBallLine) return null;
  const spots = rosterSpots({ slots: day.slots, custom: day.customSlots, players: [...(day.hitters ?? []), ...(day.pitchers ?? [])], settings, limit: day.roster?.max });
  return spots && { day, spots };
}

/** Past this many spots a row draws one bar, since single marks would be too thin to count. */
const MOST_MARKS = 20;
const FILLED = "bg-secondary dark:bg-foreground";

function Marks({ row }: { row: RosterSpotRow }) {
  if (row.spots > MOST_MARKS) {
    return (
      <span aria-hidden className="flex h-3 overflow-hidden rounded-[1.5px] ring-1 ring-inset ring-muted-foreground/50">
        <i className={FILLED} style={{ flexGrow: row.used }} /><i style={{ flexGrow: row.open }} />
      </span>
    );
  }
  const mark = "h-3 w-[9px] min-w-0 rounded-[1.5px]";
  return (
    <span aria-hidden className="flex gap-0.5">
      {Array.from({ length: row.used }, (_, i) => <i key={i} className={`${mark} ${FILLED}`} />)}
      {Array.from({ length: row.open }, (_, i) => <i key={`o${i}`} className={`${mark} ring-inset ${row.short ? "ring-[1.5px] ring-destructive" : "ring-1 ring-muted-foreground/60"}`} />)}
    </span>
  );
}

/** A row's link: taller to the touch than its text, without making its row taller than the others. */
const ROW_LINK = `-my-2 py-2 ${RAIL_LINK} ${FOCUS}`;

/** Fill: the bench players who can start there, then the Players tab. */
function FillMenu({ row, day, leagueId, franchiseId, onPlayers }: { row: RosterSpotRow; day: any; onPlayers?: () => void } & Pick<SpotsProps, "leagueId" | "franchiseId">) {
  const [open, setOpen] = useState(false);
  const { busy, move } = useSeatMove(leagueId, franchiseId);
  const bench = benchFor<any>([...day.hitters, ...day.pitchers], row.key, day.customSlots ?? []);
  if (bench.length === 0 && !onPlayers) return null;
  const item = `flex w-full items-center gap-1.5 rounded-[5px] p-2 text-left hover:bg-muted disabled:opacity-50 ${FOCUS}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><button type="button" data-no-touch-target="" aria-label={`Fill ${row.label}`} className={ROW_LINK}>Fill</button></PopoverTrigger>
      <PopoverContent align="end" className="w-[236px] p-1.5 text-[13px]">
        <div className="px-2 pb-1 pt-1.5 text-[12px] font-semibold text-muted-foreground">{bench.length ? `Bench Players at ${row.label}` : `No Bench Players at ${row.label}`}</div>
        {bench.map((p) => (
          <button key={p.playerId} type="button" disabled={busy} className={item} onClick={() => void move({ playerId: p.playerId, slot: row.key, displace: null, date: day.date }).then(() => setOpen(false))}>
            <span className="font-semibold text-primary">{p.name}</span>{p.team && <TeamBadge team={p.team} />}<span className={`ml-auto ${RAIL_LINK}`}>Start</span>
          </button>
        ))}
        {onPlayers && <button type="button" className={`${item} mt-1 border-t border-border/70 font-semibold text-primary`} onClick={onPlayers}>{findLabel(row)}</button>}
      </PopoverContent>
    </Popover>
  );
}

function SpotRows({ day, spots, tall = false, leagueId, franchiseId, own, onPlayers }: SpotsProps & { day: any; spots: RosterSpots; /** The phone's taller rows. */ tall?: boolean }) {
  const mine = own && !!day.canEdit;
  const find = mine && day.roster?.movesOpen ? onPlayers : undefined;
  // A league's own spot can have a long name; it wraps in a wider column.
  const wide = spots.rows.some((r) => isCustomSlotKey(r.key));
  const act = (r: RosterSpotRow) => {
    if (!mine || !r.open) return null;
    if (r.short) return <FillMenu row={r} day={day} leagueId={leagueId} franchiseId={franchiseId} onPlayers={find} />;
    return find && (r.key === "BN" || r.key === "MiLB") ? <button type="button" data-no-touch-target="" aria-label={`Add to ${r.label}`} onClick={find} className={ROW_LINK}>Add</button> : null;
  };
  return (
    <>
      {spots.rows.map((r) => (
        <div key={r.key} className={`grid items-center gap-2 border-b border-border/70 text-[13px] tabular-nums last:border-b-0 ${tall ? "min-h-9" : "min-h-[29px]"} ${wide ? "grid-cols-[84px_minmax(0,1fr)_auto_34px]" : "grid-cols-[44px_minmax(0,1fr)_auto_34px]"} ${r.starts ? "border-t border-t-secondary dark:border-t-foreground" : ""}`}>
          <span className="font-display text-[17px] leading-none text-secondary dark:text-foreground">{r.label}</span>
          <Marks row={r} />
          <span className={`min-w-[52px] text-right ${r.short ? "font-semibold text-destructive" : ""}`}>{r.count}</span>
          <span className="text-right">{act(r)}</span>
        </div>
      ))}
    </>
  );
}

/** The My Team rail's card. */
export function RosterSpotsCard(props: SpotsProps) {
  const read = useSpots(props);
  if (!read) return null;
  return (
    <Card>
      <CardHead title="Roster Spots" right={<span className="text-[12px] text-muted-foreground">{read.spots.active}</span>} />
      <SpotRows {...props} {...read} />
    </Card>
  );
}

/** The phone's section: closed, it says what is open; open, it is the card's rows. */
export function RosterSpotsSection(props: SpotsProps) {
  const [open, setOpen] = useState(false);
  const read = useSpots(props);
  if (!read) return null;
  const { needs, rest } = read.spots;
  return (
    <div className="border-t border-border">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left" aria-expanded={open}>
        <span><span className="font-display text-[18px] leading-none">Roster Spots</span><span className="ml-2 text-[12px] text-muted-foreground">{needs && <span className="font-semibold text-destructive">{needs}</span>}{rest}</span></span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="px-4 pb-2.5"><SpotRows {...props} {...read} tall /></div>}
    </div>
  );
}
