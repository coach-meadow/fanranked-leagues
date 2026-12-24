/**
 * The desktop League tab's Playoff Odds: each team's chance of every playoff seed
 * and of a spot, from the server's simulation (server/hosted/playoffOdds.ts). Display only.
 */
import { bySeedOdds, chanceText, seedColumnOdds, seedColumns } from "@shared/hosted/playoffOdds";
import { FOCUS, Loading, LoadError, fmtRecord } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { CUT_ROW, FRAME_CELL, FRAME_TH, MY_ROW, useFramePad, useLeagueFrame } from "./leagueFrame";
import { usePlayoffOdds } from "./leagueHooks";

export function PlayoffOddsCard({ leagueId, rows, fname, myFranchiseId, onTeam }: {
  leagueId: string; rows: any[]; fname: (id: string) => string; myFranchiseId: string | null; onTeam: (id: string) => void;
}) {
  const { ready, teams, spots, basis, afterWeek, q } = usePlayoffOdds(leagueId);
  const frame = useLeagueFrame() ?? "open";
  const pad = useFramePad();
  const list = [...teams].sort(bySeedOdds);
  // A server that sends no seeds yet: the record and the chance of a spot.
  const cols = ready && list.every((t) => t.seeds?.length) ? seedColumns(list[0].seeds!.length) : null;
  const rec = new Map<string, any>(rows.map((r) => [r.franchiseId, r]));
  const th = `border-b py-2 text-[12px] font-bold ${FRAME_TH[frame]}`;
  const info = <>{cols && <span>Percent chance of finishing in each playoff seed. In is the chance of any of them.</span>}<span>{spots} teams make the playoffs. Odds come from simulating the rest of the season on {basis}.</span>{!cols && <span>The green line is the playoff cut.</span>}</>;
  return (
    <Card>
      <CardHead title="Playoff Odds" info={ready ? info : undefined} right={ready && afterWeek ? <span className="text-[12px] text-muted-foreground">After Week {afterWeek}</span> : undefined} />
      {q.isLoading ? <Loading pad={pad} /> : q.error ? <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />
        : !ready ? <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>Odds fill in once the schedule and a week of results are in.</div> : (
        <table className="w-full border-separate border-spacing-0 text-[13px] tabular-nums">
          <thead>
            <tr>
              <th scope="col" className={`${FRAME_CELL[frame].first} pr-1 text-left ${th}`}>Team</th>
              {cols ? cols.map((c) => <th key={c.from} scope="col" className={`whitespace-nowrap px-0.5 text-center ${cols.length > 6 ? "w-[29px]" : "w-10"} ${th}`}>{c.label}</th>)
                : <th scope="col" className={`px-2 text-right ${th}`}>Record</th>}
              <th scope="col" className={`w-[54px] pl-1 text-right ${FRAME_CELL[frame].last} ${th}`}>In</th>
            </tr>
          </thead>
          <tbody>
            {list.map((t, k) => {
              const line = k < list.length - 1 ? "border-b border-border/70" : "";
              return (
                <tr key={t.franchiseId} className={`${t.franchiseId === myFranchiseId ? MY_ROW : k % 2 ? "bg-card" : ""} ${!cols && k + 1 === spots ? CUT_ROW : ""}`}>
                  <td className={`${FRAME_CELL[frame].first} py-[7px] pr-1 ${line}`}><button type="button" data-no-touch-target onClick={() => onTeam(t.franchiseId)} className={`text-left font-semibold leading-tight text-primary [overflow-wrap:anywhere] hover:underline ${FOCUS}`}>{fname(t.franchiseId)}</button></td>
                  {cols ? cols.map((c) => {
                    const v = seedColumnOdds(t.seeds!, c);
                    return <td key={c.from} className={`px-px py-1 text-center ${cols.length > 6 ? "text-[12px]" : ""} ${line}`}><span className="block whitespace-nowrap rounded-[3px] py-1" style={v > 0 ? { background: `hsl(var(--primary) / ${((v / 100) * 0.55).toFixed(3)})` } : undefined}>{v > 0 ? chanceText(v) : "-"}</span></td>;
                  }) : <td className={`whitespace-nowrap px-2 text-right ${line}`}>{rec.get(t.franchiseId) ? fmtRecord(rec.get(t.franchiseId)) : "-"}</td>}
                  <td className={`whitespace-nowrap pl-1 text-right font-bold ${FRAME_CELL[frame].last} ${line}`}>{chanceText(t.odds)}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}
