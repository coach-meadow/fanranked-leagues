/**
 * The My Team rail's own cards: Roster Value, Lineup Check,
 * Probable Starts, Waivers, Rivalry, the games-left line under This Week and the Viewing bar. Each reads one server answer and only displays
 * it; a card with nothing to show draws nothing. The cards built from existing panels live beside those panels.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/errMsg";
import { apiRequest } from "@/lib/queryClient";
import { TeamBadge } from "@/components/ui/team-badge";
import { Card, CardHead } from "./DesktopShell";
import { FOCUS, fmtMoney, fmtWhenEt, ordinal } from "./AppShell";
import { FrameBand, KeyMark } from "./leagueFrame";
import { invalidateLeague } from "./leagueKeys";
import { RAIL_LINE, RAIL_LINK, RailFact, RailPlayer, useTeamToday } from "./railRows";
import { openLeagueView } from "./tabParam";
import { MINE, THEIRS, TIED } from "./ThisWeekCard";
import { fmtValue } from "./numbers";
import { bidLeftLabel, usesFaab, waiverOrderShown, waiverSystemsLine } from "@shared/hosted/waivers";
import { lineupIssueRow, probablesByDay, probablesListedLabel, probablesNote, type LineupFix, type LineupIssue } from "@shared/hosted/lineupIntel";
import { dayHead } from "@shared/hosted/playersFilters";
import { meetingScore, rivalryCard, type SeasonMeeting } from "@shared/hosted/rivalry";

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
  const facts: [string, string][] = [
    ["Hitters", fmtValue(e.hitters)], ["Pitchers", fmtValue(e.pitchers)],
    ...(data.averageAge != null ? [["Average Age", Number(data.averageAge).toFixed(1)] as [string, string]] : []),
    ...(data.projected ? [[`Frank ${data.projected.season} Projected`, `${fmtValue(data.projected.total)} (${ordinal(data.projected.rank)})`] as [string, string]] : []),
  ];
  const big = "font-display leading-none tabular-nums text-secondary dark:text-foreground";
  return (
    <Card>
      <CardHead title="Roster Value" right={<span className="text-[12px] text-muted-foreground">League $</span>} />
      <div className="flex items-end justify-between gap-3 pb-1.5 pt-2.5 text-[12px] leading-[18px] text-muted-foreground">
        <div><div className={`${big} text-[34px]`}>{fmtValue(e.total)}</div>Earned in {e.season}</div>
        <div className="text-right"><div className={`${big} text-[24px]`}>{ordinal(e.rank)}</div>of {data.teams}</div>
      </div>
      {facts.map(([label, value]) => <RailFact key={label} label={label} value={value} />)}
    </Card>
  );
}

/** Lineup Check: today's problems before lock, each with the press that fixes it, or one line when the lineup is clean. Your own team only. */
export function LineupCheckCard({ leagueId, franchiseId, onPlayers }: { leagueId: string; franchiseId: string; /** Where an open spot nobody on the bench can fill sends you: the Players tab. */ onPlayers?: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/lineup-check`], staleTime: 60_000 });
  const roster = useTeamToday(leagueId, franchiseId);
  if (!data || data.starters === 0) return null;
  const rows = ((data.issues ?? []) as LineupIssue[]).map((i) => ({ kind: i.kind, ...lineupIssueRow(i) }));
  const lock = data.lockMs ? (data.lockMs > Date.now() ? `First Lock ${fmtWhenEt(data.lockMs, { hour: "numeric", minute: "2-digit" })}` : "Locked") : null;
  const facts = [lock, data.il?.slots > 0 ? `IL ${data.il.used} of ${data.il.slots}` : null].filter(Boolean).join(", ");
  const run = async (f: LineupFix) => {
    setBusy(true);
    try {
      await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/roster/slot`, { playerId: f.playerId, slot: f.slot, displace: f.displace, date: data.date, franchiseId });
      toast({ title: "Lineup saved" });
      void invalidateLeague(qc, leagueId);
    } catch (e) { toast({ title: "Not moved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Card>
      <CardHead title="Lineup Check" right={facts ? <span className="text-[12px] text-muted-foreground">{facts}</span> : undefined} />
      {rows.length === 0 && <div className="py-3 text-[13px] font-semibold text-primary">Your lineup is set. Nothing to fix.</div>}
      {rows.map((r, n) => {
        const p = r.player ? roster.find((x) => x.playerId === r.player!.id) : null;
        const act = r.fix ? { label: r.fix.label, go: () => void run(r.fix!) } : r.kind === "empty_slot" && onPlayers ? { label: "Fill", go: onPlayers } : null;
        return (
          <div key={n} className={`flex items-center justify-between gap-3 py-[9px] ${RAIL_LINE}`}>
            <span className="min-w-0">
              {r.player ? <RailPlayer id={r.player.id} name={r.player.name} positions={p?.positions} team={p?.team} /> : <span className="text-[13px] font-semibold">{r.title}</span>}
              {r.why && <span className="mt-0.5 block text-[12px] leading-snug text-muted-foreground">{r.why}</span>}
            </span>
            {act && <button type="button" disabled={busy} onClick={act.go} className={`shrink-0 disabled:opacity-50 ${RAIL_LINK} ${FOCUS}`}>{act.label}</button>}
          </div>
        );
      })}
    </Card>
  );
}

/** Probable Starts by day: a band a day, each pitcher with the club he faces. A two-start pitcher sits under both days. */
export function ProbablesCard({ leagueId, franchiseId, to }: { leagueId: string; franchiseId: string; to?: string | null }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/probables?franchiseId=${franchiseId}${to ? `&to=${to}` : ""}`], staleTime: 30 * 60_000 });
  const roster = useTeamToday(leagueId, franchiseId);
  const days = probablesByDay(data?.starts ?? []);
  if (days.length === 0) return null;
  return (
    <Card>
      <CardHead title="Probable Starts" info={probablesNote(data.to)} right={<span className="text-[12px] text-muted-foreground">{probablesListedLabel(data.total)}</span>} />
      {days.map((d) => (
        <div key={d.date} className="[&:not(:last-child)>:last-child]:border-b-0">
          <FrameBand>{dayHead(d.date)}</FrameBand>
          {d.starts.map((s) => (
            <div key={s.playerId} className={`flex items-center justify-between gap-3 py-[9px] ${RAIL_LINE}`}>
              <RailPlayer id={s.playerId} name={s.name} positions={roster.find((x) => x.playerId === s.playerId)?.positions} team={s.team} />
              <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-muted-foreground">{s.home ? "vs" : "@"}{s.opponent ? <TeamBadge team={s.opponent} /> : "TBD"}</span>
            </div>
          ))}
        </div>
      ))}
    </Card>
  );
}

/** Waivers: FAAB left, your spot in the order, the next run and your pending claims. Your own team only. */
export function WaiversRailCard({ leagueId, franchiseId }: { leagueId: string; franchiseId: string }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/waivers`], staleTime: 30_000 });
  const ws = data?.waivers?.settings;
  if (!ws) return null;
  // The claim order the league keeps: the waiver mode's, or its free agents' where only they go by a priority order.
  const priority: string[] = (waiverOrderShown(ws.mode) ? data.waivers.priority : data.waivers.freeAgentPriority) ?? [];
  const spot = priority.indexOf(franchiseId);
  const pending = ((data.claims ?? []) as any[]).filter((c) => c.status === "pending" && c.franchiseId === franchiseId).length;
  const when = (at: any) => fmtWhenEt(at, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <Card>
      <CardHead title="Waivers" info={<span>How this league runs waivers: {waiverSystemsLine(ws)}.</span>} right={<button type="button" onClick={() => openLeagueView("waivers")} className={`${RAIL_LINK} ${FOCUS}`}>All Claims <span aria-hidden>›</span></button>} />
      {usesFaab(ws) && data.faabRemaining != null && <RailFact label={bidLeftLabel(data.bidLimit)} value={fmtMoney(data.faabRemaining)} />}
      {spot >= 0 && <RailFact label="Waiver Order" value={`${ordinal(spot + 1)} of ${priority.length}`} />}
      {data.waivers.nextRunAt && <RailFact label="Next Run" value={when(data.waivers.nextRunAt)} />}
      {data.waivers.openPickups?.open && data.waivers.openPickups.closesAt && <RailFact label="Open Pickups Until" value={when(data.waivers.openPickups.closesAt)} />}
      <RailFact label="Your Claims" value={pending ? `${pending} pending` : "None pending"} />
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
    <div className="border-t border-border py-2 text-[12px]">
      <div className="mb-1 text-[11px] font-semibold text-muted-foreground">{intel.daysLeft} of {intel.daysTotal} Days Left</div>
      {(intel.gamesLeft || intel.startsLeft) && rows.map(([id, s]) => (
        <div key={id} className="flex items-baseline justify-between gap-3"><span className="min-w-0 [overflow-wrap:anywhere]">{fname(id)}</span><span className="whitespace-nowrap tabular-nums text-muted-foreground">{side(s)}</span></div>
      ))}
    </div>
  );
}


/** One of this season's meetings: the score, and in a category league a square per category. */
function MeetingRow({ m }: { m: SeasonMeeting }) {
  const cats = m.kind === "h2h_categories" ? [...Array(m.mine).fill(MINE.box), ...Array(m.tied).fill(TIED), ...Array(m.theirs).fill(THEIRS.box)] as string[] : [];
  return (
    <div className="border-t border-border/70 py-[7px] text-[13px]">
      <div className="flex justify-between gap-3"><b>{m.label}</b><span className="tabular-nums"><b className={m.mine > m.theirs ? "text-primary" : ""}>{meetingScore(m, m.mine)}</b> to <b>{meetingScore(m, m.theirs)}</b>{m.tied ? `, ${m.tied} tied` : ""}</span></div>
      {cats.length > 0 && <div aria-hidden className="mt-[5px] flex gap-0.5">{cats.map((c, i) => <i key={i} className={`h-2.5 flex-1 rounded-[2px] ${c}`} />)}</div>}
    </div>
  );
}

/** Rivalry, on a rival's team: your all-time record against them, each meeting this season, the playoffs, the last meeting and trades made together. */
export function RivalryCard({ leagueId, franchiseId, name, meetings = [] }: { leagueId: string; franchiseId: string; name: string; meetings?: SeasonMeeting[] }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/rivalry?franchiseId=${franchiseId}`], staleTime: 10 * 60_000 });
  const card = rivalryCard(data, name, (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }));
  if (!card) return null;
  const cats = meetings.some((m) => m.kind === "h2h_categories");
  return (
    <Card>
      <CardHead title="Rivalry" right={card.span ? <span className="text-[12px] text-muted-foreground">{card.span}</span> : undefined}
        info={cats ? <><KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${MINE.box}`}>Categories you won</KeyMark><KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${THEIRS.box}`}>Categories they won</KeyMark><KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${TIED}`}>Tied</KeyMark></> : undefined} />
      {card.record && (
        <div className="pb-1.5 pt-2.5">
          <div className="font-display text-[34px] leading-none tabular-nums text-secondary dark:text-foreground">{card.record}</div>
          <div className="mt-0.5 text-[12px] text-muted-foreground">{card.recordNote}</div>
        </div>
      )}
      {meetings.map((m) => <MeetingRow key={m.id} m={m} />)}
      <div className="border-t border-border/70">{card.rows.map((row) => <RailFact key={row.key} label={row.label} value={row.value} />)}</div>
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

