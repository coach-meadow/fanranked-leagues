/** Small parts the League tab's Draft Picks, League History, Dues and Members cards share. */
import type { ReactNode } from "react";
import { Avatar, FOCUS } from "./AppShell";
import { teamInitials } from "./teamInitials";
import { useFramePad, useLeagueFrame } from "./leagueFrame";

/** A team's picture and name, with a line under the name (its manager); the name opens the team where `onTeam` is given. */
export function TeamMark({ id, name, logo, size = 28, sub, onTeam, muted = false }: { id: string | null; name: string; logo?: string | null; size?: number; sub?: ReactNode; onTeam?: (id: string) => void; muted?: boolean }) {
  const cls = `text-left font-semibold leading-tight [overflow-wrap:anywhere] ${muted ? "text-muted-foreground" : "text-primary"}`;
  return (
    <span className="flex min-w-0 items-center gap-2.5 whitespace-normal">
      <Avatar text={teamInitials(name)} src={logo} size={size} textSize={Math.max(11, Math.round(size * 0.31))} teamId={id} muted={muted} />
      <span className="min-w-0">
        {id && onTeam ? <button type="button" data-no-touch-target="" onClick={() => onTeam(id)} className={`block ${cls} hover:underline ${FOCUS}`}>{name}</button> : <span className={`block ${cls}`}>{name}</span>}
        {sub && <span className="mt-0.5 block text-[12px] font-normal leading-tight text-muted-foreground [overflow-wrap:anywhere]">{sub}</span>}
      </span>
    </span>
  );
}

/** A named band between two parts of a card ("Payouts"), with a control on its right. */
export function CardBand({ label, right }: { label: string; right?: ReactNode }) {
  const open = useLeagueFrame() === "open";
  const pad = useFramePad();
  return <div className={`flex items-center justify-between gap-2.5 border-y border-border bg-muted/50 ${open ? "px-2" : pad} py-[7px] text-[12px] font-semibold text-secondary dark:text-foreground`}><span>{label}</span>{right}</div>;
}
