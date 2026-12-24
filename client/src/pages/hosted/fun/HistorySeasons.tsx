/**
 * League History's front page on the desktop: Champions by Year, then every season as a table (who
 * won, their record, second and third, the viewer's finish) or as a grid of every team's finishes. A season opens its
 * own pages (./SeasonPages). The phone keeps its list (./LeagueHistoryHub).
 */
import { useState, type ReactNode } from "react";
import type { FranchiseRow } from "@shared/hosted/franchiseHistory";
import type { HistorySeasonRow, SeasonsListResponse } from "@shared/hosted/historyParts";
import { ordinal } from "@shared/hosted/ordinal";
import { liveSeasonText, SEASON_FINISH_NOTE, SEASON_SOURCE_SHORT } from "@shared/hosted/seasonView";
import { capFirst, plural } from "@shared/words";
import { Avatar, LoadError } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { FRAME_CELL, FRAME_TH, KeyMark, MY_ROW, Segmented } from "./leagueFrame";
import { TeamMark } from "./leagueTeamParts";
import { TeamName } from "./seasonDesk";
import { useHistoryTeams } from "./historyQueries";
import type { IntentProps } from "./prefetch";
import { CardRowsSkeleton } from "./Skeletons";
import { teamInitials } from "./teamInitials";

/** Seasons in a row of Champions by Year; an eleventh starts a second row. */
const ACROSS = 10;
/** A finish worth marking: a podium place. */
const PODIUM = 3;

export interface HistorySeasonsProps {
  leagueId: string;
  list: SeasonsListResponse;
  /** The league's current teams: a name links and wears its picture only while the team is here. */
  teams: readonly { id: string; name: string }[];
  myFranchiseId: string | null;
  flogo: (fid: string) => string | null | undefined;
  onTeam?: (fid: string) => void;
  onLeague: () => void;
  onSeason: (season: number) => void;
  intent: (season: number) => IntentProps;
}

const none = <span className="text-muted-foreground">-</span>;

export function HistorySeasons(p: HistorySeasonsProps) {
  const done = p.list.seasons.filter((s) => !s.inProgress);
  return (
    <>
      {done.some((s) => s.podium?.championName) && <ChampionsByYear {...p} done={done} />}
      <SeasonsCard {...p} />
    </>
  );
}

/** Who won, by year, oldest first. A year opens its season. */
function ChampionsByYear({ done, teams, flogo, onTeam, onSeason, intent }: HistorySeasonsProps & { done: HistorySeasonRow[] }) {
  const years = [...done].reverse();
  const across = Math.min(ACROSS, years.length);
  return (
    <Card>
      <CardHead title="Champions by Year" right={<span className="text-[12px] text-muted-foreground">{plural(done.length, "finished season")}</span>} />
      {/* The rules sit on each cell's left and top edges; pulling the grid 1px past the card's own edge hides the outer ones. */}
      <div className="-ml-px -mt-px grid" style={{ gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))` }}>
        {years.map((s) => {
          const name = s.podium?.championName ?? null;
          const id = teams.find((t) => t.id === s.podium?.championFranchiseId)?.id ?? null;
          return (
            <div key={s.season} className="flex flex-col items-center gap-[7px] border-l border-t border-border/60 px-1 py-3.5 text-center text-[12px]">
              <button type="button" onClick={() => onSeason(s.season)} {...intent(s.season)} aria-label={`${s.season} season`} className="font-display text-[20px] leading-none text-secondary hover:underline dark:text-foreground">{s.season}</button>
              {name ? <Avatar text={teamInitials(name)} src={id ? flogo(id) : null} size={34} textSize={12} teamId={id} muted={!id} title={name} /> : <span className="flex h-[34px] items-center text-muted-foreground">-</span>}
              {name ? <TeamName id={id} name={name} onTeam={onTeam} /> : <span className="text-muted-foreground">No champion</span>}
            </div>
          );
        })}
        {/* The last row's empty places, so its rule runs the card's width. */}
        {Array.from({ length: (across - (years.length % across)) % across }, (_, i) => <span key={`e${i}`} aria-hidden className={`border-t border-border/60 ${i ? "" : "border-l"}`} />)}
      </div>
    </Card>
  );
}

type View = "champions" | "grid";
const VIEWS: { key: View; label: string }[] = [{ key: "champions", label: "Champions" }, { key: "grid", label: "Finish Grid" }];
type Who = "current" | "everyone";
const WHO: { key: Who; label: string }[] = [{ key: "current", label: "Current Teams" }, { key: "everyone", label: "Everyone" }];

const TH = (align: "l" | "c" | "r", edge = "") => `${edge} whitespace-nowrap border-b ${FRAME_TH.navy} px-2.5 py-2 text-[12px] font-bold ${align === "r" ? "text-right" : align === "c" ? "text-center" : "text-left"}`;
const TD = (align: "l" | "c" | "r", edge = "") => `${edge} border-b border-border/70 px-2.5 py-2.5 text-[13px] ${align === "r" ? "text-right tabular-nums" : align === "c" ? "text-center tabular-nums" : ""}`;
const { first: FIRST, last: LAST } = FRAME_CELL.navy;
const stripe = (i: number) => (i % 2 ? "bg-card" : "");

function SeasonsCard(p: HistorySeasonsProps) {
  const [view, setView] = useState<View>("champions");
  const [who, setWho] = useState<Who>("current");
  const champions = view === "champions";
  const info = champions
    ? <><span>{SEASON_FINISH_NOTE} A top three finish is green.</span><span>A year opens that season.</span></>
    : <><span>Every team&#39;s final place by season. {SEASON_FINISH_NOTE}</span><KeyMark className="h-[11px] w-[11px] rounded-[2px] bg-primary">Champion</KeyMark><span>Second and third place are green. A dash is a season the team did not play. Average counts the seasons it did.</span></>;
  return (
    <Card>
      <CardHead title="Seasons" info={info} right={<>
        {!champions && <Segmented label="Teams shown" items={WHO} active={who} onChange={setWho} />}
        <Segmented items={VIEWS} active={view} onChange={setView} />
      </>} />
      {champions ? <ChampionsTable {...p} /> : <FinishGrid {...p} who={who} />}
    </Card>
  );
}

function ChampionsTable({ list, teams, myFranchiseId, flogo, onTeam, onLeague, onSeason, intent }: HistorySeasonsProps) {
  const heads: [string, "l" | "r"][] = [["Season", "l"], ["Champion", "l"], ["Record", "r"], ["Runner-Up", "l"], ["Third Place", "l"], ["Teams", "r"], ...(myFranchiseId ? [["Your Finish", "r"] as [string, "r"]] : []), ["Source", "l"]];
  // A second or third place is a name alone in the archive: it links while a team of that name is in the league.
  const named = (name: string | null | undefined) => (name ? <TeamName id={teams.find((t) => t.name === name)?.id} name={name} onTeam={onTeam} /> : none);
  const year = (s: number) => <button type="button" onClick={() => onSeason(s)} {...intent(s)} aria-label={`Open ${s}`} className="font-display text-[22px] leading-none text-primary hover:underline">{s}</button>;
  const live = list.live;
  const note = live ? liveSeasonText(live.state) : null;
  const rest = heads.length - 1;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead><tr>{heads.map(([h, a], i) => <th key={h} className={TH(a, i === 0 ? FIRST : i === rest ? LAST : "")}>{h}</th>)}</tr></thead>
        <tbody>
          {live && note && (
            <tr>
              <td className={TD("l", FIRST)}><button type="button" onClick={onLeague} className="font-display text-[22px] leading-none text-primary hover:underline">{live.season}</button></td>
              <td colSpan={rest} className={`${TD("l", LAST)} text-muted-foreground`}>{capFirst(note.chip.toLowerCase())}. {live.state === "offseason" && `${note.note} `}<button type="button" onClick={onLeague} className="font-semibold text-primary hover:underline">Standings and matchups on the League tab <span aria-hidden>›</span></button></td>
            </tr>
          )}
          {list.seasons.map((s, i) => {
            const pod = s.podium;
            const id = teams.find((t) => t.id === pod?.championFranchiseId)?.id ?? null;
            const source = <td className={`${TD("l", LAST)} whitespace-nowrap text-muted-foreground`}>{s.source ? SEASON_SOURCE_SHORT[s.source] : "-"}</td>;
            if (s.inProgress) return <tr key={s.season} className={stripe(i + 1)}><td className={TD("l", FIRST)}>{year(s.season)}</td><td colSpan={rest - 1} className={`${TD("l")} text-muted-foreground`}>In progress. Still in progress when it was imported.</td>{source}</tr>;
            return (
              <tr key={s.season} className={stripe(i + 1)}>
                <td className={TD("l", FIRST)}>{year(s.season)}</td>
                <td className={TD("l")}>{pod?.championName ? <TeamMark id={id} name={pod.championName} logo={id ? flogo(id) : null} sub={[pod.manager, pod.decided ? "Commissioner decision" : null].filter(Boolean).join(" · ") || undefined} onTeam={onTeam} muted={!id} /> : <span className="text-muted-foreground">No champion</span>}</td>
                <td className={`${TD("r")} whitespace-nowrap`}>{pod?.line ?? none}</td>
                <td className={TD("l")}>{named(pod?.runnerUpName)}</td>
                <td className={TD("l")}>{named(pod?.thirdName)}</td>
                <td className={TD("r")}>{s.teams || "-"}</td>
                {myFranchiseId && <td className={`${TD("r")} font-bold ${s.myFinish != null && s.myFinish <= PODIUM ? "text-primary" : ""}`}>{s.myFinish != null ? ordinal(s.myFinish) : none}</td>}
                {source}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** One team's place in one season: the title in a green box, second and third green. */
function Finish({ place }: { place: number | undefined }): ReactNode {
  if (place == null) return none;
  if (place === 1) return <span className="inline-block rounded bg-primary px-[7px] py-0.5 font-bold text-primary-foreground">{ordinal(place)}</span>;
  return place <= PODIUM ? <span className="font-bold text-primary">{ordinal(place)}</span> : <>{ordinal(place)}</>;
}

/** Every team's place in every finished season, oldest season on the left. */
function FinishGrid({ leagueId, list, myFranchiseId, flogo, onTeam, onSeason, intent, who }: HistorySeasonsProps & { who: Who }) {
  const q = useHistoryTeams(leagueId);
  if (q.isLoading) return <CardRowsSkeleton pad="px-5" rows={8} label="Loading every team's finishes" />;
  if (!q.data) return <LoadError pad="px-5" error={q.error} retry={() => q.refetch()} />;
  const years = list.seasons.filter((s) => !s.inProgress).map((s) => s.season).reverse();
  const rows: FranchiseRow[] = who === "everyone" ? [...q.data.teams, ...q.data.former] : q.data.teams;
  if (!years.length || !rows.length) return <p className="px-5 py-4 text-[13px] text-muted-foreground">Finishes fill in once a season is in the books.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead><tr>
          <th className={TH("l", FIRST)}>Team</th>
          {years.map((y) => <th key={y} style={{ width: 68 }} className={TH("c")}><button type="button" onClick={() => onSeason(y)} {...intent(y)} aria-label={`Open ${y}`} className="font-display text-[18px] font-normal leading-none text-secondary hover:underline dark:text-foreground">{y}</button></th>)}
          <th className={TH("r", LAST)}>Average</th>
        </tr></thead>
        <tbody>
          {rows.map((t, i) => {
            const at = new Map((t.finishes ?? []).map((x) => [x.season, x.place]));
            const mine = !!t.franchiseId && t.franchiseId === myFranchiseId;
            return (
              <tr key={t.key} className={mine ? MY_ROW : stripe(i)}>
                <td className={TD("l", FIRST)}><TeamMark id={t.franchiseId} name={t.teamName} logo={t.franchiseId ? flogo(t.franchiseId) : null} size={26} sub={t.name !== t.teamName ? t.name : undefined} onTeam={onTeam} muted={!t.franchiseId} /></td>
                {years.map((y) => <td key={y} className={`${TD("c")} whitespace-nowrap`}><Finish place={at.get(y)} /></td>)}
                <td className={`${TD("r", LAST)} font-semibold`}>{t.avg != null ? t.avg.toFixed(1) : none}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
