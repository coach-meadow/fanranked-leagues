/**
 * A past season's closing rosters on the desktop: the teams side by side with every player under his
 * position, the viewer's team in the first group. The phone keeps PastRosters, one team at a time.
 */
import { useState } from "react";
import { closingRosterGroups, closingRosterRows } from "@shared/hosted/closingRosters";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import type { HistoryRosterPlayer } from "@shared/hosted/historyShapes";
import { TeamBadge } from "@/components/ui/team-badge";
import { LoadError, SeasonBody } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { DeskCircle } from "./historyDesk";
import { TeamName } from "./seasonDesk";
import { useSeasonRosters } from "./historyQueries";
import { FRAME_CELL, FRAME_TH, Segmented } from "./leagueFrame";
import { PlayerName } from "./PlayerCard";
import type { SeasonFinalProps } from "./SeasonFinal";

const keptText = (p: HistoryRosterPlayer) => (p.keeper?.kept ? `Kept${p.keeper.cost != null ? ` $${p.keeper.cost}` : ""}` : null);

export function SeasonRostersDesk({ leagueId, season, order, myFranchiseId, flogo, onTeam }: Pick<SeasonFinalProps, "leagueId" | "season" | "myFranchiseId" | "flogo" | "onTeam"> & { /** The season's table, team keys best first. */ order: readonly string[] }) {
  const q = useSeasonRosters(leagueId, season);
  const [picked, setPicked] = useState("0");
  const data = q.data?.rosters ?? null;
  const groups = closingRosterGroups(data?.teams ?? [], myFranchiseId, order);
  const group = groups.find((g) => g.key === picked) ?? groups[0];
  const line = (words: string) => <p className="px-5 py-4 text-[13px] text-muted-foreground">{words}</p>;
  const when = !data ? "" : data.at.week != null ? `as of week ${data.at.week}` : data.at.date ? `on ${fmtIsoMonthDay(data.at.date.slice(0, 10))}` : "at season's end";
  const edge = (i: number, n: number) => `${i === n - 1 ? FRAME_CELL.navy.last : "pr-2.5"} pl-2.5`;
  return (
    <Card>
      <CardHead title={`${season} Closing Rosters`} info={group ? <span>Rosters {when}. A player sits under the position he is listed at first; Minors holds a team&#39;s minor-league spots.</span> : undefined}
        right={groups.length > 1 ? <Segmented label="Teams shown" items={groups.map((g) => ({ key: g.key, label: g.label }))} active={group!.key} onChange={setPicked} /> : undefined} />
      {q.isLoading ? line(`Loading ${season}.`) : q.isError ? <LoadError pad="px-5" error={q.error} retry={() => q.refetch()} /> : !group ? line(`No closing rosters are stored for ${season}.`) : (
        <SeasonBody busy={q.isPlaceholderData}>
          <div className="overflow-x-auto">
            <table className="w-full table-fixed border-collapse">
              <colgroup><col style={{ width: 88 }} />{group.teams.map((t) => <col key={t.teamKey} />)}</colgroup>
              <thead><tr>
                <th className={`${FRAME_CELL.navy.first} ${FRAME_TH.navy} border-b py-2 text-left text-[12px] font-bold`}>Pos</th>
                {group.teams.map((t, i) => <th key={t.teamKey} title={t.manager ?? undefined} className={`${edge(i, group.teams.length)} ${FRAME_TH.navy} border-b py-2 text-left text-[12px] font-bold`}><span className="flex items-center gap-2.5"><DeskCircle id={t.franchiseId ?? null} former={!t.franchiseId} name={t.name} flogo={flogo} size={24} /><TeamName id={t.franchiseId} name={t.name} onTeam={onTeam} /></span></th>)}
              </tr></thead>
              <tbody>
                {closingRosterRows(group.teams).map((r, k) => (
                  <tr key={r.row} className={`align-top ${k % 2 ? "bg-card" : ""}`}>
                    <td className={`${FRAME_CELL.navy.first} border-b border-border/70 py-2.5 font-display text-[20px] leading-none text-secondary dark:text-foreground`}>{r.row}</td>
                    {r.players.map((list, i) => (
                      <td key={group.teams[i].teamKey} className={`${edge(i, r.players.length)} border-b border-border/70 py-2 text-[13px]`}>
                        {list.length ? list.map((p, n) => (
                          <div key={`${p.playerId ?? p.name}-${n}`} className="flex flex-wrap items-center gap-x-1.5 py-0.5 leading-[19px]">
                            <span className={`whitespace-nowrap font-semibold ${p.playerId ? "text-primary" : ""}`}>{p.playerId ? <PlayerName id={p.playerId} name={p.name} /> : p.name}</span>
                            {p.team && <TeamBadge team={p.team} className="text-[11px]" />}
                            {keptText(p) && <span className="whitespace-nowrap text-[12px] text-muted-foreground">{keptText(p)}</span>}
                          </div>
                        )) : <span className="text-muted-foreground">-</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SeasonBody>
      )}
    </Card>
  );
}
