/**
 * The desktop League tab's Contend or Rebuild, from GET /power:
 *   Ranks       the viewer's call and projected finish, then each number behind it with its rank in the league.
 *   League Map  every team by its average age and the value of its ten best players.
 * WindowCard (PowerPanel.tsx) is the version the team page and the phone draw.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePlotSize } from "@/hooks/usePlotSize";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { windowRanks, type PowerTeam, type WindowStat } from "@shared/hosted/powerRankings";
import { Avatar, FOCUS, Loading, LoadError, ordinal } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { Segmented, useFramePad } from "./leagueFrame";
import { along, spreadDots } from "./leagueMapPlot";
import { WINDOW } from "./PowerPanel";
import { teamInitials } from "./teamInitials";
import { TeamRow, TeamTag, type TeamLinks } from "./teamRows";

type View = "ranks" | "map";
const VIEWS: { key: View; label: string }[] = [{ key: "ranks", label: "Ranks" }, { key: "map", label: "League Map" }];

const tenth = (v: number | null) => (v == null ? "-" : Number(v).toFixed(1));
const share = (v: number | null) => (v == null ? "-" : `${Math.round(v * 100)}%`);
const STATS: { key: WindowStat; label: string; text: (v: number | null) => string }[] = [
  { key: "rosterValue", label: "Roster Value", text: tenth }, { key: "coreValue", label: "Top 10 Players", text: tenth }, { key: "youthShare", label: "25 and Under", text: share },
  { key: "vetShare", label: "30 and Over", text: share }, { key: "avgAge", label: "Average Age", text: tenth }, { key: "pickValue", label: "Picks", text: tenth },
];

const callOf = (t: PowerTeam) => WINDOW[t.window] ?? WINDOW.retool;

function Ranks({ teams, me }: { teams: PowerTeam[]; me: PowerTeam }) {
  const pad = useFramePad();
  const ranks = windowRanks(teams, me.franchiseId)!;
  // A league that trades no picks has nothing to rank them on.
  const stats = STATS.filter((s) => s.key !== "pickValue" || teams.some((t) => t.pickValue > 0));
  return (
    <div data-testid="window-ranks">
      <div className={`flex items-end justify-between gap-3 pb-2.5 pt-3.5 ${pad}`}><span className={`font-display text-[38px] leading-none ${callOf(me).cls}`}>{callOf(me).label}</span><span className="text-[13px] text-muted-foreground">Projected {ordinal(me.projected)}</span></div>
      {stats.map((s) => (
        <TeamRow key={s.key}>
          <b className="min-w-0 flex-1 font-bold">{s.label}</b>
          <span className="w-14 text-right tabular-nums">{s.text(me[s.key])}</span>
          <b className="w-11 text-right font-bold tabular-nums">{ranks[s.key] == null ? "-" : ordinal(ranks[s.key]!)}</b>
        </TeamRow>
      ))}
    </div>
  );
}

const PLOT_H = 216;
/** The strip inside the top and bottom edges that keeps Stronger and Weaker clear of the dots. */
const LABEL_STRIP = 24;
function LeagueMap({ teams, me, logoOf, onTeam }: TeamLinks & { teams: PowerTeam[]; me: PowerTeam }) {
  const pad = useFramePad();
  const [box, w] = usePlotSize(PLOT_H);
  const [over, setOver] = useState<string | null>(null);
  const placed = teams.filter((t): t is PowerTeam & { avgAge: number } => t.avgAge != null);
  const ages = placed.map((t) => t.avgAge), cores = placed.map((t) => t.coreValue);
  const inset = 26;
  const dots = spreadDots(placed.map((t) => ({ x: along(t.avgAge, ages, inset, w - inset), y: along(t.coreValue, cores, PLOT_H - LABEL_STRIP - 14, LABEL_STRIP + 14), r: t.franchiseId === me.franchiseId ? 16 : 13 })),
    { left: 4, right: w - 4, top: LABEL_STRIP, bottom: PLOT_H - LABEL_STRIP });
  return (
    <div data-testid="window-map">
      <div className={`py-3 ${pad}`}>
        <div ref={box} role="group" aria-label="Every team by average age and the value of its top 10 players" className="relative rounded-[3px] border border-border text-[12px] text-muted-foreground" style={{ height: PLOT_H }}>
          <span className="absolute left-2 top-1">Stronger</span><span className="absolute bottom-1 left-2">Weaker</span>
          {placed.length === 0 && <span className="absolute inset-0 flex items-center justify-center text-[13px]">No rosters to place yet.</span>}
          <TooltipProvider delayDuration={0} skipDelayDuration={0}>
            {placed.map((t, i) => {
              const mine = t.franchiseId === me.franchiseId, d = dots[i], logo = logoOf?.(t.franchiseId) ?? null;
              const facts = `Average Age ${tenth(t.avgAge)}, Top 10 Players ${tenth(t.coreValue)}`;
              return (
                <Tooltip key={t.franchiseId} open={over === t.franchiseId} onOpenChange={(o) => setOver((was) => (o ? t.franchiseId : was === t.franchiseId ? null : was))}>
                  <TooltipTrigger asChild>
                    <button type="button" data-no-touch-target aria-label={`${t.name}: ${facts}`} onClick={() => onTeam?.(t.franchiseId)}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background ${FOCUS} ${mine ? `[&>div]:!bg-primary [&>div]:!text-primary-foreground ${logo ? "ring-2 ring-primary" : ""}` : ""}`}
                      style={{ left: d.x, top: d.y, zIndex: over === t.franchiseId ? 3 : mine ? 2 : 1 }}>
                      <Avatar text={teamInitials(t.name)} src={logo} size={(d.r - 2) * 2} textSize={10} />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent collisionPadding={12} className="text-[12px] leading-snug">
                    <div className="text-[13px] font-semibold">{t.name}</div>
                    <div className="tabular-nums">Average Age <b>{tenth(t.avgAge)}</b></div>
                    <div className="tabular-nums">Top 10 Players <b>{tenth(t.coreValue)}</b></div>
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </TooltipProvider>
        </div>
        <div aria-hidden className="flex justify-between pt-1.5 text-[12px] text-muted-foreground"><span>Younger</span><span>Older</span></div>
      </div>
      <TeamRow mine><TeamTag id={me.franchiseId} name={me.name} size={24} logoOf={logoOf} onTeam={onTeam} className="mr-auto" /><span className={`font-display text-[24px] font-normal leading-none ${callOf(me).cls}`}>{callOf(me).label}</span></TeamRow>
    </div>
  );
}

export function TeamWindowCard({ leagueId, franchiseId, logoOf, onTeam }: TeamLinks & { leagueId: string; franchiseId: string }) {
  const { data, isLoading, error, refetch } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/power`], staleTime: 5 * 60_000 });
  const [view, setView] = useState<View>("ranks");
  const pad = useFramePad();
  const teams: PowerTeam[] = data?.teams ?? [];
  const me = teams.find((t) => t.franchiseId === franchiseId);
  if (!isLoading && !error && !me) return null;
  const info = view === "ranks"
    ? <><span>The last column is the rank among the {teams.length} teams. For Average Age, 1st is the youngest. For 30 and Over, 1st has the smallest share.</span><span><b>25 and Under, 30 and Over:</b> the share of the roster's value in players that age.</span></>
    : <><span>Up is the value of a team's ten best players. Right is an older roster.</span><span>Teams that would cover each other are moved slightly apart.</span></>;
  return (
    <Card>
      <CardHead title="Contend or Rebuild" info={me ? info : undefined} right={me ? <Segmented items={VIEWS} active={view} onChange={setView} /> : undefined} />
      {isLoading ? <Loading pad={pad} /> : error || !me ? <LoadError pad={pad} error={error} retry={() => refetch()} />
        : view === "ranks" ? <Ranks teams={teams} me={me} /> : <LeagueMap teams={teams} me={me} logoOf={logoOf} onTeam={onTeam} />}
    </Card>
  );
}
