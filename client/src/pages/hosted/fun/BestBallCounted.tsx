/**
 * The Counted Lineup (best ball, Nov 16 2026): on a best ball team page, the lineup best ball counted for the period
 * holding the page's day (the day, or a weekly league's week), slot by slot with each player's points, and the bench it
 * picked from. Every number comes from /api/hosted/leagues/:id/best-ball-lineup (server/hosted/bestBallLineupView.ts,
 * the scoring engine's own pick); this only lays it out.
 */
import { useQuery } from "@tanstack/react-query";
import { BEST_BALL_COUNTED_EMPTY, BEST_BALL_COUNTED_TITLE } from "@shared/hosted/bestBallLeague";
import { fmtPts } from "./AppShell";

interface Player { playerId: string; name: string; team: string | null; positions: string[]; points: number }
interface View {
  applies: boolean;
  period: { label: string; final: boolean } | null;
  starters: (Player & { slot: string; slotLabel: string })[];
  bench: Player[];
  total: number;
}

export function BestBallCounted({ leagueId, franchiseId, date, compact }: { leagueId: string; franchiseId: string | null; date: string; compact?: boolean }) {
  const q = useQuery<View>({ queryKey: [`/api/hosted/leagues/${leagueId}/best-ball-lineup?date=${date}${franchiseId ? `&franchiseId=${franchiseId}` : ""}`], staleTime: 60_000 });
  const v = q.data;
  if (!v?.applies || !v.period) return null;
  const pad = compact ? "px-4" : "px-6";
  return (
    <div className="pb-2" data-testid="best-ball-counted">
      <div className={`${pad} flex items-baseline gap-2 pb-1 pt-2 text-[13px]`}>
        <span className="font-bold">{BEST_BALL_COUNTED_TITLE}</span>
        <span className="text-muted-foreground">{v.period.label}</span>
        <span className="ml-auto font-bold tabular-nums">{fmtPts(v.total)} Pts</span>
      </div>
      {v.starters.length === 0
        ? <div className={`${pad} pb-1 text-[12px] text-muted-foreground`}>{BEST_BALL_COUNTED_EMPTY}</div>
        : (
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-y border-border text-[11px] text-muted-foreground">
                <th className={`${pad} py-1.5 text-left font-semibold`}>Slot</th>
                <th className="py-1.5 text-left font-semibold">Player</th>
                <th className={`${pad} py-1.5 text-right font-semibold`}>Pts</th>
              </tr>
            </thead>
            <tbody>
              {v.starters.map((s) => (
                <tr key={`${s.slot}-${s.playerId}`} className="border-b border-border/70">
                  <td className={`${pad} py-1.5 text-muted-foreground`}>{s.slotLabel}</td>
                  <td className="whitespace-nowrap py-1.5 font-semibold">{s.name}<span className="ml-1.5 text-[11px] font-normal text-muted-foreground">{s.team ?? ""} {s.positions.join(", ")}</span></td>
                  <td className={`${pad} py-1.5 text-right tabular-nums`}>{fmtPts(s.points)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      {v.bench.length > 0 && (
        <div className={`${pad} pt-1.5 text-[12px] text-muted-foreground`}>
          <span className="font-semibold text-foreground">Bench:</span> {v.bench.map((b) => `${b.name} ${fmtPts(b.points)}`).join(", ")}
        </div>
      )}
    </div>
  );
}
