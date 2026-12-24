import { X } from "lucide-react";
import { useNow } from "./entryLock";
/**
 * Posted-lineup mark: a green bubble with the batting spot once
 * the lineup posts, "Probable" for the announced arm, red "Not starting",
 * muted "Lineup pending" before it posts. Shared by the phone row and the
 * desktop table.
 */
import { lineupText, gameParts } from "./rosterRow";
import { TeamBadge } from "@/components/ui/team-badge";
import { type ReactNode } from "react";
import { fmtTime } from "./AppShell";

/**
 * The game line with the opponent as a colored badge, in one of
 * three looks: a game not started reads its time in plain grey;
 * a game in progress reads the inning in green and the score in bold, the
 * player's team first; a game over reads Final and the score, dimmed, badge
 * and all. Postponed and the like read the feed's word, dimmed.
 */
export function GameLine({ g, stacked, mark }: { g: any; stacked?: boolean; mark?: ReactNode }) {
  const { state, when, score, also } = gameParts(g, fmtTime);
  const done = state === "final" || state === "off";
  const whenCls = state === "live" ? "font-semibold text-primary" : state === "upcoming" ? "text-muted-foreground" : "text-muted-foreground/80";
  const scoreCls = state === "live" ? "font-bold text-foreground" : "text-muted-foreground/80";
  const matchup = g ? (
    <>
      <span className="inline-block w-3 shrink-0 text-center">{g.home ? "v" : "@"}</span>
      <span className="inline-flex w-[34px] shrink-0 justify-start">{g.opp && <TeamBadge team={g.opp} />}</span>
    </>
  ) : null;
  const whenEl = (
    <span className={`inline-flex items-baseline gap-1.5 whitespace-nowrap tabular-nums ${whenCls}`}>
      <span>{when}</span>
      {score && <span className={scoreCls}>{score}</span>}
    </span>
  );
  if (stacked) {
    // No game is one line in the middle of the row, not the score's line under an empty matchup.
    if (!g) return <span className={`whitespace-nowrap ${whenCls}`}>{when}</span>;
    // The desktop cell stacks the matchup over the inning and score, so the game column stays inside its container whatever the score reads.
    return (
      <span className="inline-flex flex-col items-end">
        {/* The two lines share the player name's 19.5px line and the team-and-positions 16.5px line, so the row reads as one. */}
        <span className={`inline-flex h-[19.5px] items-center gap-1 ${done ? "opacity-60" : ""}`}>
          {mark}
          {matchup}
        </span>
        <span className="inline-flex h-[16.5px] items-center">{whenEl}</span>
        {also ? <span className="whitespace-nowrap text-[10px] tabular-nums text-muted-foreground">{also}</span> : null}
      </span>
    );
  }
  if (!g) return <span className="text-muted-foreground/80">No game</span>;
  return (
    <span className={`inline-flex min-w-0 items-center gap-1 ${done ? "opacity-70" : ""}`}>
      {/* Fixed slots for v or @, the badge and the time, so rows line up whatever glyph they carry. */}
      {matchup}
      <span className="inline-flex min-w-[54px] justify-end truncate">{whenEl}{also ? <span className="ml-1 whitespace-nowrap text-muted-foreground">· {also}</span> : null}</span>
    </span>
  );
}

/** "locks in 12 min" inside the last hour before first pitch (hardening plan 4.3). One and Done shows it on a pending pick; the roster game line dropped it. */
export function LockCountdown({ start }: { start?: string | null }) {
  const now = useNow();
  if (!start) return null;
  const mins = Math.ceil((new Date(start).getTime() - now) / 60_000);
  if (mins <= 0 || mins > 60) return null;
  return <span className="shrink-0 text-[11px] font-semibold text-amber-700">locks in {mins} min</span>;
}

/** `large`: the 19px mark in My Team's framed table. */
export function LineupMark({ p, large = false }: { p: any; large?: boolean }) {
  const size = large ? "h-[19px] min-w-[19px] text-[11px]" : "h-4 min-w-4 text-[10px]";
  const l = p?.lineup;
  if (!l || !p?.game) return null;
  if (!p.pitcher && l.batting != null) {
    return <span className={`inline-flex ${size} shrink-0 items-center justify-center rounded-full bg-primary px-1 font-bold leading-none text-primary-foreground`} title={`Batting ${l.batting}`} aria-label={`Batting ${l.batting}`}>{l.batting}</span>;
  }
  // Pitchers: a P in a green circle when they are the announced starter, nothing otherwise.
  if (p.pitcher) return l.probable === true ? <span className={`inline-flex ${size} shrink-0 items-center justify-center rounded-full bg-primary px-1 font-bold leading-none text-primary-foreground`} title="Probable starter" aria-label="Probable starter">P</span> : null;
  const t = lineupText(p);
  if (!t) return null;
  // A red circle with an X, the same shape as the batting spot and the probable starter marks.
  if (t === "Not starting") return <span className={`inline-flex ${large ? "h-[19px] w-[19px]" : "h-4 w-4"} shrink-0 items-center justify-center rounded-full bg-destructive text-white`} title="Not in the posted lineup" aria-label="Not starting"><X className="h-3 w-3" strokeWidth={3} /></span>;
  return null; // "Lineup pending" says nothing a blank does not
}
