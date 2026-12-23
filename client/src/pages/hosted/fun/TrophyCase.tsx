/**
 * Trophy case (hardening plan 5.4): a manager's awards, weekly high scores and past titles, with a share card. The
 * sheet that opened it had no caller left and folded into the Franchise Card (League History PR 9c, TeamsHistory.tsx);
 * the My Team rail's card stays here.
 */
import { useQuery } from "@tanstack/react-query";
import { ShareCardButton } from "./InviteSheet";
import { Card, CardHead } from "./DesktopShell";
import { trophiesKey, trophyCardPath } from "./prefetch";

/**
 * My Team rail: the team in view's trophy case as a card, the same /fun/trophies read as the Franchise
 * Card: titles, then the latest honors, with the share card. Counts and results only. It leaves the rail while the
 * case is empty.
 */
export function TrophyRailCard({ leagueId, franchiseId, limit = 4 }: { leagueId: string; franchiseId: string; limit?: number }) {
  const q = useQuery<any>({ queryKey: [trophiesKey(leagueId, franchiseId)], staleTime: 300_000 });
  const d = q.data;
  if (!d || (d.titles === 0 && d.past.length === 0 && d.current.length === 0 && d.weekly.length === 0)) return null;
  const honors: { label: string; season: string }[] = [
    ...d.current.map((t: any) => ({ label: t.label, season: String(d.season) })),
    ...d.past.map((t: any) => ({ label: t.label, season: String(t.season) })),
  ];
  const shown = honors.slice(0, limit);
  return (
    <Card>
      <CardHead title="Trophy Case" pad="px-4" right={<ShareCardButton leagueId={leagueId} path={trophyCardPath(leagueId, franchiseId)} className="h-7" label="Share Card" />} />
      <div className="flex items-baseline gap-2 px-4 pb-1 pt-3"><span className="font-display text-[38px] leading-none tabular-nums">{d.titles}</span><span className="text-[13px]">{d.titles === 1 ? "Title" : "Titles"}</span></div>
      {(d.titles === 0 || d.weekly.length > 0) && <div className="px-4 pb-2 text-[12px] text-muted-foreground">{d.titles === 0 ? `${d.line} ` : ""}{d.weekly.length > 0 && `${d.weekly.length} weekly high score${d.weekly.length === 1 ? "" : "s"} this season.`}</div>}
      {shown.map((h, i) => <div key={i} className="flex items-baseline justify-between gap-3 border-t border-border/70 px-4 py-1.5 text-[13px]"><span>{h.label}</span><span className="text-[11px] tabular-nums text-muted-foreground">{h.season}</span></div>)}
      {honors.length > shown.length && <div className="border-t border-border/70 px-4 py-1.5 text-[11px] text-muted-foreground">{honors.length - shown.length} more in League History.</div>}
    </Card>
  );
}
