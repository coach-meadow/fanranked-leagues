/**
 * Trophy case (hardening plan 5.4): a manager's awards, weekly high scores and past titles, with a share card. The
 * sheet that opened it had no caller left and folded into the Franchise Card (League History PR 9c, TeamsHistory.tsx);
 * the My Team rail's card stays here.
 */
import { useQuery } from "@tanstack/react-query";
import { ShareCardButton } from "./InviteSheet";
import { Card, CardHead } from "./DesktopShell";
import { titleCase } from "@shared/hosted/titleCase";
import { trophyRows } from "@shared/hosted/seasonAwards";
import { RailFact } from "./railRows";
import { trophiesKey, trophyCardPath } from "./prefetch";

/**
 * My Team rail: the team in view's trophy case as a card, the same /fun/trophies read as the Franchise
 * Card: titles, then each honor with the years it was won, with the share card. Counts and results only. It leaves the rail while the
 * case is empty.
 */
export function TrophyRailCard({ leagueId, franchiseId }: { leagueId: string; franchiseId: string }) {
  const q = useQuery<any>({ queryKey: [trophiesKey(leagueId, franchiseId)], staleTime: 300_000 });
  const d = q.data;
  if (!d || (d.titles === 0 && d.past.length === 0 && d.current.length === 0 && d.weekly.length === 0)) return null;
  return (
    <Card>
      <CardHead title="Trophy Case" right={<ShareCardButton leagueId={leagueId} path={trophyCardPath(leagueId, franchiseId)} className="h-7 bg-background [&_svg]:hidden" label="Share Card" />} />
      {trophyRows(d).map((r) => <RailFact key={r.label} label={titleCase(r.label)} value={r.value} />)}
    </Card>
  );
}
