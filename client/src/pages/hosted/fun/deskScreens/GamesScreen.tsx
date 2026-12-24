/**
 * Live Games, the full screen on a computer: three strips across. While games are
 * on, the strips sit under a band for each status; a day that is all one status draws no bands.
 */
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { etToday } from "../AppShell";
import { Card, CardHead } from "../DesktopShell";
import { FrameBand } from "../leagueFrame";
import { gamesPollMs } from "../liveScoreKeys";
import { GamesSkeleton, orderGames, Strip, type Game } from "../LiveGames";

/** The day's games by status, in the order the bands draw; a status with no games is left out. */
export function gameGroups<T extends { live: boolean; final: boolean; start: string | null }>(games: T[]): { key: string; label: string; games: T[] }[] {
  const all = orderGames(games);
  return [
    { key: "live", label: "In Progress", games: all.filter((g) => g.live) },
    { key: "next", label: "Still to Come", games: all.filter((g) => !g.live && !g.final) },
    { key: "final", label: "Final", games: all.filter((g) => !g.live && g.final) },
  ].filter((g) => g.games.length > 0);
}

export function GamesScreen({ leagueId, back }: { leagueId: string; back: ReactNode }) {
  const q = useQuery<{ games: Game[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/games?date=${etToday()}`], refetchInterval: (query) => gamesPollMs(query.state.data?.games, Date.now()) });
  const all = q.data?.games ?? [];
  const groups = gameGroups(all);
  const live = groups.find((g) => g.key === "live")?.games.length ?? 0;
  const count = `${all.length} Game${all.length === 1 ? "" : "s"}`;
  const words = live ? `${live} in Progress` : !all.length ? "" : all.every((g) => g.final) ? `${count}, ${all.length === 1 ? "Final" : "All Final"}` : `${count} Today`;
  return (
    <Card>
      <CardHead title="Live Games" right={<><span className={`text-[12px] ${live ? "font-bold text-primary" : "text-muted-foreground"}`}>{words}</span>{back}</>} />
      {all.length === 0 && (q.isLoading ? <GamesSkeleton n={5} cls="px-5 py-3.5" /> : <div className="px-5 py-3.5 text-[13px] text-muted-foreground">{q.isError ? "The games could not be loaded. Try again in a minute." : "No MLB games today."}</div>)}
      {groups.map((g) => (
        <div key={g.key}>
          {groups.length > 1 && <FrameBand>{g.label}<span className="font-normal text-muted-foreground">{g.games.length}</span></FrameBand>}
          <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 px-5 py-3.5 lg:grid-cols-3">{g.games.map((x) => <Strip key={x.gamePk} g={x} wide />)}</div>
        </div>
      ))}
    </Card>
  );
}
