/**
 * What a commissioner decided, for every member (Fantrax parity, Nov 2026): the line under a table whose numbers an
 * adjustment changed, and the Rules tab's full list. The server writes every word (shared/hosted/commishOverrides.ts);
 * this file only shows it.
 */
import { useQuery } from "@tanstack/react-query";
import { useFramePad } from "./leagueFrame";

/** The lines under a table. Nothing shows when the commissioner changed nothing it reads. */
export function CommishNotes({ notes, className = "" }: { notes?: readonly string[] | null; className?: string }) {
  if (!notes?.length) return null;
  return (
    <span className={`mt-1 block text-[11px] leading-[15px] text-foreground/80 ${className}`} data-testid="text-commish-notes">
      {notes.map((n) => <span key={n} className="block">* {n}</span>)}
    </span>
  );
}

/** The Rules tab's list of every decision still standing. Nothing shows for a league with none. */
export function CommishDecisions({ leagueId, section, compact }: { leagueId: string; section: (props: { title: string; desc?: string; children: React.ReactNode }) => React.ReactNode; compact: boolean }) {
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/commish-overrides`] });
  const pad = useFramePad();
  const lines: any[] = [...(q.data?.podiums ?? []), ...(q.data?.adjustments ?? [])];
  const players: any[] = q.data?.players ?? [];
  if (!lines.length && !players.length) return null;
  return section({
    title: "Commissioner Decisions",
    desc: "Changes the commissioner made to this league's results. Each one is in the league's log with its reason.",
    children: (
      <div className={`divide-y divide-border ${compact ? "" : pad}`}>
        {lines.map((a) => (
          <div key={a.id ?? a.season} className="py-1.5 text-[13px]">{a.season}: {a.change}<span className="block text-[11px] text-muted-foreground">{a.reason}</span></div>
        ))}
        {players.map((p) => (
          <div key={p.playerId} className="py-1.5 text-[13px]">{p.name}: {p.change}<span className="block text-[11px] text-muted-foreground">An override for this league. Earned {p.earned.join(", ") || "none"}. {p.reason}</span></div>
        ))}
      </div>
    ),
  });
}
