/**
 * The My Team rail's own cards: Roster Value, Lineup Check,
 * Probable Starts, Waivers, Rivalry, the games-left line under This Week and the Viewing bar. Each reads one server answer and only displays
 * it; a card with nothing to show draws nothing. The cards built from existing panels live beside those panels.
 */
import { useQuery } from "@tanstack/react-query";
import { TeamBadge } from "@/components/ui/team-badge";
import { Card, CardHead } from "./DesktopShell";
import { fmtMoney, fmtWhenEt, ordinal } from "./AppShell";
import { fmtValue } from "./numbers";
import { PlayerName } from "./PlayerCard";
import { bidLeftLabel, usesFaab, waiverOrderShown, waiverSystemsLine } from "@shared/hosted/waivers";
import { probableDatesLine, probableStartsLabel, probablesListedLabel, probablesNote } from "@shared/hosted/lineupIntel";
import { rivalryCard } from "@shared/hosted/rivalry";

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex items-baseline justify-between gap-3 border-b border-border/70 px-4 py-1.5 text-[13px] last:border-b-0"><span className="text-muted-foreground">{label}</span><span className="font-semibold tabular-nums">{value}</span></div>
);
/** A rail card's label and value line, for another page's rail card (the synced league look's Team Grade, Nov 3 2026). */
export { Row as RailRow };

/** Roster Value: the team's league dollars earned, its rank, the hitter and pitcher split, and Frank's next season once it exists. */
export function RosterValueCard({ leagueId, franchiseId }: { leagueId: string; franchiseId: string }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/team-value?franchiseId=${franchiseId}`], staleTime: 10 * 60_000 });
  if (!data?.earned) return null;
  const e = data.earned;
  return (
    <Card>
      <CardHead title="Roster Value" pad="px-4" right={<span className="text-[11px] text-muted-foreground">League $</span>} />
      <div className="flex items-end justify-between gap-3 px-4 pb-2 pt-3">
        <div><div className="font-display text-[34px] leading-none tabular-nums">{fmtValue(e.total)}</div><div className="mt-1 text-[11px] text-muted-foreground">Earned in {e.season}</div></div>
        <div className="text-right"><div className="font-display text-[22px] leading-none">{ordinal(e.rank)}</div><div className="mt-1 text-[11px] text-muted-foreground">of {data.teams}</div></div>
      </div>
      <Row label="Hitters" value={fmtValue(e.hitters)} />
      <Row label="Pitchers" value={fmtValue(e.pitchers)} />
      {data.averageAge != null && <Row label="Average Age" value={Number(data.averageAge).toFixed(1)} />}
      {data.projected && <Row label={`Frank ${data.projected.season} Projected`} value={`${fmtValue(data.projected.total)} (${ordinal(data.projected.rank)})`} />}
    </Card>
  );
}

/** Lineup Check: today's problems before lock, or one line when the lineup is clean. Your own team only. */
export function LineupCheckCard({ leagueId }: { leagueId: string }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/lineup-check`], staleTime: 60_000 });
  if (!data || data.starters === 0) return null;
  const issues: any[] = data.issues ?? [];
  const lock = data.lockMs ? (data.lockMs > Date.now() ? `First Lock ${fmtWhenEt(data.lockMs, { hour: "numeric", minute: "2-digit" })}` : "Locked") : null;
  return (
    <Card>
      <CardHead title="Lineup Check" pad="px-4" right={lock ? <span className="text-[11px] text-muted-foreground">{lock}</span> : undefined} />
      {issues.length === 0 && <div className="px-4 py-2.5 text-[13px] font-semibold text-emerald-700 dark:text-emerald-400">Your lineup is set. Nothing to fix.</div>}
      {issues.map((i, n) => <div key={`${i.kind}:${i.playerId ?? i.slot ?? n}`} className="border-b border-border/70 px-4 py-2 text-[13px] leading-snug">{i.line}</div>)}
      <div className="flex justify-between gap-3 px-4 py-2 text-[11px] text-muted-foreground">
        <span>{data.playing} of {data.starters} starters play today</span>
        {data.il?.slots > 0 && <span>IL {data.il.used} of {data.il.slots}</span>}
      </div>
    </Card>
  );
}

/** Probable Starts: this week's listed starts for the team in view, two-start pitchers first. */
export function ProbablesCard({ leagueId, franchiseId, to }: { leagueId: string; franchiseId: string; to?: string | null }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/probables?franchiseId=${franchiseId}${to ? `&to=${to}` : ""}`], staleTime: 30 * 60_000 });
  const starts: any[] = data?.starts ?? [];
  if (starts.length === 0) return null;
  return (
    <Card>
      <CardHead title="Probable Starts" pad="px-4" right={<span className="text-[11px] text-muted-foreground">{probablesListedLabel(data.total)}</span>} />
      {starts.map((s, i) => (
        <div key={s.playerId} className={`grid items-center gap-2.5 border-b border-border/70 px-4 py-2 ${i % 2 ? "bg-card" : ""}`} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
          <span className="min-w-0">
            <span className="flex items-center gap-1.5"><span className="whitespace-nowrap text-[13px] font-semibold text-primary"><PlayerName id={s.playerId} name={s.name} /></span>{s.team && <TeamBadge team={s.team} />}</span>
            <span className="mt-0.5 block text-[11px] text-muted-foreground">{probableDatesLine(s.dates)}</span>
          </span>
          <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-bold ${s.dates.length > 1 ? "bg-primary text-primary-foreground" : "bg-muted"}`}>{probableStartsLabel(s.dates.length)}</span>
        </div>
      ))}
      <div className="px-4 py-2 text-[11px] text-muted-foreground">{probablesNote(data.to)}</div>
    </Card>
  );
}

/** Waivers: the mode, FAAB left, your spot in the order, the next run and your pending claims. Your own team only. */
export function WaiversRailCard({ leagueId, franchiseId }: { leagueId: string; franchiseId: string }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/waivers`], staleTime: 30_000 });
  const ws = data?.waivers?.settings;
  if (!ws) return null;
  // The claim order the league keeps: the waiver mode's, or its free agents' where only they go by a priority order.
  const priority: string[] = (waiverOrderShown(ws.mode) ? data.waivers.priority : data.waivers.freeAgentPriority) ?? [];
  const spot = priority.indexOf(franchiseId);
  const pending = ((data.claims ?? []) as any[]).filter((c) => c.status === "pending" && c.franchiseId === franchiseId).length;
  return (
    <Card>
      <CardHead title="Waivers" pad="px-4" right={<span className="text-[11px] text-muted-foreground">{waiverSystemsLine(ws)}</span>} />
      {usesFaab(ws) && data.faabRemaining != null && <Row label={bidLeftLabel(data.bidLimit)} value={fmtMoney(data.faabRemaining)} />}
      {spot >= 0 && <Row label="Waiver Order" value={`${ordinal(spot + 1)} of ${priority.length}`} />}
      {data.waivers.nextRunAt && <Row label="Next Run" value={fmtWhenEt(data.waivers.nextRunAt)} />}
      {data.waivers.openPickups?.open && data.waivers.openPickups.closesAt && <Row label="Open Pickups Until" value={fmtWhenEt(data.waivers.openPickups.closesAt)} />}
      <Row label="Your Claims" value={pending ? `${pending} pending` : "None pending"} />
    </Card>
  );
}

/** Under This Week while the week is live: days left, and each side's hitter games and probable starts still to play. */
export function MatchupLeftLine({ leagueId, matchup, franchiseId, fname }: { leagueId: string; matchup: { id: string; franchiseA: string; franchiseB: string | null }; franchiseId: string; fname: (id: string) => string }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/matchups/${matchup.id}/recap`], staleTime: 60_000 });
  const intel = data?.intel;
  if (!intel || !matchup.franchiseB || intel.daysLeft === 0) return null;
  const iAmA = matchup.franchiseA === franchiseId;
  const side = (s: "a" | "b") => [intel.gamesLeft ? `${intel.gamesLeft[s]} games` : null, intel.startsLeft ? `${intel.startsLeft[s]} starts` : null].filter(Boolean).join(" · ");
  const rows: [string, "a" | "b"][] = [[franchiseId, iAmA ? "a" : "b"], [iAmA ? matchup.franchiseB : matchup.franchiseA, iAmA ? "b" : "a"]];
  return (
    <div className="border-t border-border px-4 py-2 text-[12px]">
      <div className="mb-1 text-[11px] font-semibold text-muted-foreground">{intel.daysLeft} of {intel.daysTotal} Days Left</div>
      {(intel.gamesLeft || intel.startsLeft) && rows.map(([id, s]) => (
        <div key={id} className="flex items-baseline justify-between gap-3"><span className="min-w-0 [overflow-wrap:anywhere]">{fname(id)}</span><span className="whitespace-nowrap tabular-nums text-muted-foreground">{side(s)}</span></div>
      ))}
    </div>
  );
}


/** Rivalry, on a rival's team: your all-time record against them, the playoffs, the last meeting and trades made together. */
export function RivalryCard({ leagueId, franchiseId, name }: { leagueId: string; franchiseId: string; name: string }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/rivalry?franchiseId=${franchiseId}`], staleTime: 10 * 60_000 });
  const card = rivalryCard(data, name, (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }));
  if (!card) return null;
  return (
    <Card>
      <CardHead title="Rivalry" pad="px-4" right={card.span ? <span className="text-[11px] text-muted-foreground">{card.span}</span> : undefined} />
      {card.record && (
        <div className="px-4 pb-2 pt-3">
          <div className="font-display text-[34px] leading-none tabular-nums">{card.record}</div>
          <div className="mt-1 text-[11px] text-muted-foreground">{card.recordNote}</div>
        </div>
      )}
      {card.rows.map((row) => <Row key={row.key} label={row.label} value={row.value} />)}
    </Card>
  );
}

/** On a rival's team: a navy bar that says whose team the rail is showing, with the way back to your own. */
export function ViewingBar({ name, onMine, backLabel = "My Team" }: { name: string; onMine?: () => void; /** The button's words (the synced league look says "Back to My Team"). */ backLabel?: string }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3 rounded-[9px] bg-secondary px-4 py-2.5 text-secondary-foreground">
      <span className="min-w-0 text-[13px] leading-tight"><span className="opacity-70">Viewing </span><b className="[overflow-wrap:anywhere]">{name}</b></span>
      {onMine && <button type="button" onClick={onMine} className="shrink-0 rounded-md bg-background/15 px-2.5 py-1 text-[12px] font-semibold hover:bg-background/25">{backLabel}</button>}
    </div>
  );
}

