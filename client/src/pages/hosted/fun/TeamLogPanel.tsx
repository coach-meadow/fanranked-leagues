/**
 * The Team Log: each day's real lineups, read from Yahoo in
 * the background, so a traded player counts only on the days his team
 * started him. Since Oct 14 2026 it lives in Settings, History Tools (it was a box
 * on League History): the commissioner starts it there and watches it fill;
 * once a season is read, it says how well it checked against Yahoo's own
 * weekly totals. League History's Trades view shows one line on where it
 * stands (TeamLogStatusLine), never its error text.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/errMsg";
import { LoadError, SmallButton } from "./AppShell";
import { invalidateLeague } from "./leagueKeys";
import { SettingsLink } from "./SetupChecklist";
import { teamLogBusy, teamLogStartable, teamLogStatusLine, type TeamLogAnswer } from "@shared/hosted/teamLog";
import { TEAM_LOG_HREF } from "@shared/hosted/whatsNew";

const teamLogKey = (leagueId: string) => `/api/hosted/leagues/${leagueId}/trade-history/team-log`;

/** The Team Log's answer for this viewer; it polls every 20 seconds while the log reads. */
export function useTeamLog(leagueId: string) {
  return useQuery<TeamLogAnswer>({ queryKey: [teamLogKey(leagueId)], refetchInterval: (q) => (teamLogBusy(q.state.data?.status) ? 20_000 : false) });
}

const whenDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** The Team Log section's body in Settings, History Tools; the section draws the heading. */
export function TeamLogPanel({ leagueId, compact }: { leagueId: string; compact: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useTeamLog(leagueId);
  const d = q.data;
  const pad = compact ? "px-4" : "px-6";
  // The section heading is always drawn, so the body says something in every state: loading, a failed load, and a
  // league that cannot start it (a sample league, or settings older than the server's answer).
  if (q.error && !d) return <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />;
  if (!d) return <p className={`${pad} py-3 text-[13px] text-muted-foreground`}>Loading the Team Log.</p>;
  const s = d.state;
  const seasons = Object.entries(s?.seasons ?? {}).sort((a, b) => Number(a[0]) - Number(b[0]));
  const done = seasons.filter(([, x]) => x.complete).length;
  const checked = seasons.filter(([, x]) => x.matched);
  const start = async () => {
    try { await apiRequest("POST", teamLogKey(leagueId), {}); toast({ title: "Team Log started", description: "It reads one day at a time in the background. This page updates by itself." }); invalidateLeague(qc, leagueId, "/trade-history"); }
    catch (e) { toast({ title: "Not started", description: errMsg(e), variant: "destructive" }); }
  };
  const startButton = teamLogStartable(d) ? <SmallButton size="xs" variant="outline" onClick={start}>{s ? "Start Again" : "Start"}</SmallButton> : null;
  // Settings older than the server's answer: a newer Yahoo import is running, and the tick queues the log again once it
  // finishes, so the stopped text and its Start again would only mislead.
  const waiting = d.available ? "" : ` It starts${s ? " again" : ""} by itself once the Yahoo import finishes.`;
  return (
    <div className={`${pad} py-3 text-[13px]`}>
      {!s && <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-muted-foreground">Not started yet.{waiting}</span>{startButton}</div>}
      {s && (
        <>
          <div className="flex items-center gap-3">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Days read" aria-valuenow={d.progress.pct} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-primary" style={{ width: `${d.progress.pct}%` }} /></div>
            <span className="shrink-0 font-bold tabular-nums">{d.progress.pct}%</span>
          </div>
          <div className="mt-1 text-[12px] text-muted-foreground">
            {!waiting && teamLogBusy(s.status) ? "Reading now. " : ""}<span className="tabular-nums">{d.progress.read}</span> of <span className="tabular-nums">{d.progress.due}</span> days read; <span className="tabular-nums">{done}</span> of <span className="tabular-nums">{seasons.length}</span> seasons finished.
            {waiting || (
              <>
                {s.status === "paused" && s.pausedUntil ? ` Yahoo asked us to slow down; it picks up again ${whenDay(s.pausedUntil)}.` : ""}
                {s.status === "failed" ? ` It stopped before it finished.${s.error ? ` ${s.error}` : ""}` : ""}
              </>
            )}
          </div>
          {checked.length > 0 && (
            <ul className="mt-2 grid gap-0.5 text-[12px]">
              {checked.map(([y, x]) => <li key={y}><span className="font-semibold tabular-nums">{y}</span>: checked against Yahoo's weekly totals, {x.matched}.</li>)}
            </ul>
          )}
          {startButton && <div className="mt-2">{startButton}</div>}
        </>
      )}
    </div>
  );
}

/** League History's Trades view: at most one muted line on where the Team Log stands. A load error draws
 *  nothing, so the line never shows error text.
 */
export function TeamLogStatusLine({ leagueId }: { leagueId: string }) {
  const q = useTeamLog(leagueId);
  const line = q.data ? teamLogStatusLine(q.data) : null;
  if (!line) return null;
  return <p className="mt-1 text-[12px] text-muted-foreground" role="status">{line.text}{line.link && <> Details in <SettingsLink href={TEAM_LOG_HREF}>History Tools</SettingsLink>.</>}</p>;
}
