/**
 * My Team's Live Games: the day's MLB games, live ones first, each with how many
 * of the team's starters are in it; the count opens their lines. A final is one short row; a game under way or still to
 * come keeps the score bug (LiveGames Strip). The games come from the same read as the League tab's card, the starters
 * from the roster table's (team-day).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getTeamColors } from "@/lib/team-colors";
import { isReserveSlot } from "@shared/hosted/rosterSlots";
import { FOCUS, etToday } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { Strip, orderGames, type Game } from "./LiveGames";
import { gamesPollMs } from "./liveScoreKeys";
import { PlayerName } from "./PlayerCard";
import { RAIL_LINE, useTeamToday } from "./railRows";
import { boxLine } from "./rosterRow";

const Club = ({ team }: { team: string }) => {
  const c = getTeamColors(team);
  return <span className="flex h-6 items-center justify-center rounded-[3px] font-display text-[16px] leading-none" style={{ backgroundColor: c.bg, color: c.text }}>{team}</span>;
};

function GameRow({ g, starters }: { g: Game; starters: any[] }) {
  const [open, setOpen] = useState(false);
  const words = `${starters.length} starter${starters.length === 1 ? "" : "s"}`;
  const toggle = starters.length > 0 && (
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`whitespace-nowrap text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>{words} <span aria-hidden className="text-[11px]">{open ? "▴" : "▾"}</span></button>
  );
  const run = (mine: number, theirs: number) => <span className={`text-center font-display text-[21px] leading-none tabular-nums ${mine < theirs ? "text-muted-foreground/70" : "text-secondary dark:text-foreground"}`}>{mine}</span>;
  return (
    <div className={RAIL_LINE}>
      {g.final && g.score
        ? <div className="grid min-h-9 items-center" style={{ gridTemplateColumns: "38px 40px 38px 40px minmax(0,1fr)" }}><Club team={g.away} />{run(g.score.away, g.score.home)}<Club team={g.home} />{run(g.score.home, g.score.away)}<span className="text-right">{toggle || <span className="text-[12px] text-muted-foreground">Final</span>}</span></div>
        : <div className="py-1.5"><Strip g={g} wide />{toggle && <div className="pt-1 text-right">{toggle}</div>}</div>}
      {open && (
        <div className="mb-1.5 rounded-md bg-muted/60 px-2.5 py-1.5 text-[12.5px]">
          {starters.map((p) => <div key={p.playerId} className="flex flex-wrap items-baseline justify-between gap-x-3 py-[3px]"><span className="whitespace-nowrap font-semibold text-primary"><PlayerName id={p.playerId} name={p.name} /></span><span className="tabular-nums text-muted-foreground">{boxLine(p) || (g.final ? "Did not play" : "No line yet")}</span></div>)}
        </div>
      )}
    </div>
  );
}

export function TeamLiveGames({ leagueId, franchiseId }: { leagueId: string; franchiseId: string }) {
  const q = useQuery<{ games: Game[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/games?date=${etToday()}`], refetchInterval: (query) => gamesPollMs(query.state.data?.games, Date.now()) });
  const roster = useTeamToday(leagueId, franchiseId);
  const games = orderGames(q.data?.games ?? []);
  // No card on a day without MLB games, so the off-season rail has no empty box.
  if (!games.length) return null;
  const live = games.filter((g) => g.live).length;
  const n = `${games.length} Game${games.length === 1 ? "" : "s"}`;
  const words = live ? `${live} in Progress` : games.every((g) => g.final) ? `${n}, ${games.length === 1 ? "Final" : "All Final"}` : `${n} Today`;
  const inGame = (g: Game) => roster.filter((p) => p.slot !== "BN" && !isReserveSlot(p.slot) && p.game?.gamePk === g.gamePk);
  return (
    <Card>
      <CardHead title="Live Games" right={<span className={`text-[12px] ${live ? "font-semibold text-primary" : "text-muted-foreground"}`}>{words}</span>} />
      {games.map((g) => <GameRow key={g.gamePk} g={g} starters={inGame(g)} />)}
    </Card>
  );
}
