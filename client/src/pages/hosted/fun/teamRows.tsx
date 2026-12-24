/**
 * What the League tab's ranked team lists share: a row in the column's frame, the rank, a team's picture and name that opens
 * the team, and a bar to scale.
 */
import type { ReactNode } from "react";
import { Avatar, FOCUS } from "./AppShell";
import { MY_ROW, useFramePad, useLeagueFrame } from "./leagueFrame";
import { teamInitials } from "./teamInitials";

/** How a module draws a team: its picture, and what a tap on it opens (nothing where the caller has no team page). */
export interface TeamLinks { logoOf?: (franchiseId: string) => string | null; onTeam?: (franchiseId: string) => void }

export function TeamTag({ id, name, size = 26, logoOf, onTeam, className = "" }: TeamLinks & { id: string; name: string; size?: number; className?: string }) {
  const body = <><Avatar text={teamInitials(name)} src={logoOf?.(id) ?? null} size={size} textSize={Math.max(9, Math.round(size * 0.34))} /><span className="min-w-0 font-semibold leading-tight text-primary [overflow-wrap:anywhere]">{name}</span></>;
  const cls = `inline-flex min-w-0 items-center gap-2.5 text-left ${className}`;
  return onTeam ? <button type="button" data-no-touch-target onClick={() => onTeam(id)} className={`${cls} rounded-sm ${FOCUS}`}>{body}</button> : <span className={cls}>{body}</span>;
}

/** A team's picture alone, where the row names someone else (its best keeper, the player it won). */
export function TeamPic({ id, name, size, logoOf, onTeam }: TeamLinks & { id: string; name: string; size: number }) {
  const pic = <Avatar text={teamInitials(name)} src={logoOf?.(id) ?? null} size={size} textSize={Math.max(9, Math.round(size * 0.34))} title={name} />;
  return onTeam ? <button type="button" data-no-touch-target onClick={() => onTeam(id)} aria-label={name} className={`shrink-0 rounded-full ${FOCUS}`}>{pic}</button> : pic;
}

export const RankNum = ({ n }: { n: ReactNode }) => <span className="inline-block min-w-[18px] shrink-0 font-display text-[20px] font-normal leading-none tabular-nums text-primary">{n}</span>;

/** One row of a list; the viewer's own is tinted, and pulled off the edge where the frame has no side padding. */
export function TeamRow({ mine = false, className = "", children }: { mine?: boolean; className?: string; children: ReactNode }) {
  const pad = useFramePad();
  const flush = useLeagueFrame() === "open";
  return <div className={`flex items-center gap-2.5 border-b border-border/70 py-[9px] text-[13px] last:border-b-0 ${mine ? `${MY_ROW} ${flush ? "px-2" : pad}` : pad} ${className}`}>{children}</div>;
}

/** The light band that names the rows under it. */
export function RowBand({ children, right }: { children: ReactNode; right?: ReactNode }) {
  const pad = useFramePad();
  const flush = useLeagueFrame() === "open";
  return <div className={`flex justify-between gap-2.5 border-b border-border bg-muted/60 py-[7px] text-[12px] font-semibold text-secondary dark:text-foreground ${flush ? "px-2" : pad}`}><span>{children}</span>{right && <span className="text-right text-muted-foreground">{right}</span>}</div>;
}

/** A bar `share` (0 to 1) of its track; the viewer's is green. */
export const RowBar = ({ share, mine }: { share: number; mine: boolean }) => (
  <div aria-hidden className="h-2 overflow-hidden rounded bg-muted"><div className={`h-full rounded ${mine ? "bg-primary" : "bg-secondary"}`} style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%` }} /></div>
);
