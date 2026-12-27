/**
 * The My Team rail's rows, shared by its cards: a label with a bold value, and a player with his
 * positions and club on one line over a quiet one. In the Open Sheet a row runs flush to the head's rule.
 */
import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/errMsg";
import { apiRequest } from "@/lib/queryClient";
import { TeamBadge } from "@/components/ui/team-badge";
import { etToday, posList } from "./AppShell";
import { invalidateLeague } from "./leagueKeys";
import { PlayerName } from "./PlayerCard";

export const RAIL_LINE = "border-b border-border/70 last:border-b-0";
export const RAIL_LINK = "whitespace-nowrap text-[12px] font-semibold text-primary hover:underline";

export const RailFact = ({ label, value }: { label: ReactNode; value: ReactNode }) => (
  <div className={`flex items-baseline justify-between gap-3 py-[7px] text-[13px] ${RAIL_LINE}`}><span className="shrink-0 text-muted-foreground">{label}</span><span className="text-right font-semibold tabular-nums">{value}</span></div>
);
/** A card's row with something at its end: 9px over and under. */
export const RAIL_ROW = `flex items-center gap-2.5 py-[9px] text-[13px] ${RAIL_LINE}`;

/** A player's name with his positions and club beside it; the positions wrap under the name before the name breaks. `line`: never wraps (a table's cell). */
export const RailPlayer = ({ id, name, positions, team, line = false }: { id: string; name: string; positions?: string[] | string | null; team?: string | null; line?: boolean }) => (
  <span className={`flex items-center gap-x-1.5 leading-tight ${line ? "whitespace-nowrap" : "flex-wrap"}`}>
    <span className="whitespace-nowrap text-[13px] font-semibold text-primary"><PlayerName id={id} name={name} /></span>
    {positions?.length ? <span className="text-[12px] text-muted-foreground">{typeof positions === "string" ? positions : posList(positions).join(", ")}</span> : null}
    {team && <TeamBadge team={team} />}
  </span>
);

/** The team's day: the roster table's own read (team-day), so the rail asks for nothing new. */
export function useTeamDayToday(leagueId: string, franchiseId: string): any {
  return useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/team-day?date=${etToday()}&franchiseId=${franchiseId}`], staleTime: 60_000 }).data;
}

/** The team's players today, by id. */
export function useTeamToday(leagueId: string, franchiseId: string): any[] {
  const data = useTeamDayToday(leagueId, franchiseId);
  return [...(data?.hitters ?? []), ...(data?.pitchers ?? [])];
}

/** Seats a player from a rail card: Lineup Check's fixes and Roster Spots' Start. */
export function useSeatMove(leagueId: string, franchiseId: string) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const move = async (m: { playerId: string; slot: string; displace: string | null; date: string }) => {
    setBusy(true);
    try {
      await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/roster/slot`, { ...m, franchiseId });
      toast({ title: "Lineup saved" });
      void invalidateLeague(qc, leagueId);
    } catch (e) { toast({ title: "Not moved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return { busy, move };
}
