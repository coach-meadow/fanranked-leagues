/**
 * Where "Leagues" goes for this visitor: the leagues landing until they are in a hosted league, then
 * My Leagues at /leagues. The header button and the Leagues menu's first tab both read it, so they always agree.
 */
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { LEAGUES_LANDING_PATH, MY_LEAGUES_PATH } from "@shared/hosted/leagueLinks";

export function useLeaguesHome(enabled = true): { href: string; label: string } {
  const { isAuthenticated } = useAuth();
  const { data } = useQuery<{ leagues: { id: string }[] }>({ queryKey: ["/api/hosted/leagues"], enabled: isAuthenticated && enabled });
  return (data?.leagues?.length ?? 0) > 0 ? { href: MY_LEAGUES_PATH, label: "My Leagues" } : { href: LEAGUES_LANDING_PATH, label: "Leagues" };
}
