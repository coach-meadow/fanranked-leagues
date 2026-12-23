/**
 * PD5: the commissioner's warning on a rookie or MiLB draft whose rounds are more than some teams' open
 * roster spots, shown on the Schedule the Draft form and the Draft Settings sheet as the rounds change. The server
 * counts the spots and writes the sentence (GET /api/hosted/leagues/:id/drafts/room-check); this only shows it. A
 * warning, never a block: the form saves as it is.
 */
import { useQuery } from "@tanstack/react-query";

export function DraftRoomWarning({ leagueId, type, rounds, className = "mt-2" }: { leagueId: string | null | undefined; type: string | null | undefined; rounds: number; className?: string }) {
  const asked = !!leagueId && (type === "rookie" || type === "reserve") && Number.isInteger(rounds) && rounds > 0;
  const { data } = useQuery<{ warning: string | null }>({
    queryKey: [`/api/hosted/leagues/${leagueId}/drafts/room-check?type=${type}&rounds=${rounds}`],
    enabled: asked,
    staleTime: 30_000,
  });
  if (!asked || !data?.warning) return null;
  return <div className={`${className} text-[12px] text-amber-700 dark:text-amber-400`} data-testid="text-draft-room-warning">{data.warning}</div>;
}
