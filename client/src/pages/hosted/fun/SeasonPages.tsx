/**
 * One past season on the desktop: its pages on a line of tabs with the way back to every season, the
 * season's facts with the season picker, then the page: Final, Standings, Matchups, Draft, Moves or Rosters. What the
 * season holds, where the link stands and every step is the Season Viewer's (./LeagueHistoryHub), which draws the phone.
 */
import type { ReactNode } from "react";
import type { HistorySeasonRow } from "@shared/hosted/historyParts";
import { ordinal } from "@shared/hosted/ordinal";
import type { SeasonTab } from "@shared/hosted/seasonView";
import { FOCUS, LoadError } from "./AppShell";
import { Card } from "./DesktopShell";
import { LineStepper, LineTabs, TeamName } from "./seasonDesk";
import { SeasonSelect, PastStandingsView, type SummaryRead } from "./PastSeasonHome";
import type { IntentProps } from "./prefetch";
import { SeasonDraftDesk } from "./lazyParts";
import { SeasonFinal, sourceText, type SeasonFinalProps } from "./SeasonFinal";
import { SeasonMatchupsDesk } from "./SeasonMatchupsDesk";
import { SeasonMovesDesk } from "./SeasonMovesDesk";
import { SeasonRostersDesk } from "./SeasonRostersDesk";
import { CardRowsSkeleton } from "./Skeletons";

const LABEL: Record<SeasonTab, string> = { final: "Final", standings: "Standings", matchups: "Matchups", draft: "Draft", moves: "Moves", rosters: "Rosters" };

export interface SeasonPagesProps extends Pick<SeasonFinalProps, "leagueId" | "season" | "myFranchiseId" | "flogo" | "onTeam"> {
  seasons: readonly HistorySeasonRow[];
  q: SummaryRead & { error: unknown; refetch: () => unknown };
  categories: string[];
  tabs: SeasonTab[];
  part: SeasonTab;
  week: number | null;
  onPart: (k: SeasonTab) => void;
  /** The Matchups page's own step. */
  onWeek: (week: number) => void;
  /** A week named on Final: opens Matchups there. */
  onOpenWeek: (week: number) => void;
  onOpenDraft: () => void;
  onAll: () => void;
  onSeason: (season: number) => void;
  older: number | null;
  newer: number | null;
  stepIntent: (season: number | null) => IntentProps | undefined;
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <span className="text-[13px]"><span className="mb-0.5 block text-[12px] text-muted-foreground">{label}</span><b>{children}</b></span>
);

export function SeasonPages(p: SeasonPagesProps) {
  const { leagueId, season, seasons, q, myFranchiseId, flogo, onTeam, part, tabs, older, newer } = p;
  const row = seasons.find((s) => s.season === season) ?? null;
  const s = q.data;
  const fresh = s && !q.isPlaceholderData ? s : null;
  // The summary's podium first: the archive row can name none while the season's own bracket does.
  const first = fresh?.standings?.rows.find((r) => r.teamKey === fresh.podium.first) ?? null;
  const champion = first ? { name: first.name, id: first.franchiseId } : row?.podium?.championName ? { name: row.podium.championName, id: row.podium.championFranchiseId } : null;
  const teams = fresh?.standings?.rows.length || row?.teams || null;
  const step = (y: number | null) => (y == null ? undefined : () => p.onSeason(y));
  const parts = { leagueId, season, myFranchiseId, flogo, onTeam };
  const body = q.error ? <Card><LoadError pad="px-5" error={q.error} retry={() => q.refetch()} /></Card>
    : part === "standings" ? <Card><PastStandingsView page q={q} season={season} myFranchiseId={myFranchiseId} flogo={flogo} categories={p.categories} onTeam={onTeam} /></Card>
    : part === "matchups" ? <SeasonMatchupsDesk {...parts} categories={p.categories} week={p.week} onWeek={p.onWeek} />
    : part === "moves" ? <SeasonMovesDesk {...parts} />
    : part === "draft" ? <SeasonDraftDesk {...parts} onOpen={p.onOpenDraft} />
    : part === "rosters" ? <SeasonRostersDesk {...parts} order={(s?.lines ?? []).map((l) => l.teamKey)} />
    : s ? <SeasonFinal {...parts} summary={s} busy={q.isPlaceholderData} onWeek={p.onOpenWeek} />
    : <Card><CardRowsSkeleton pad="px-5" rows={5} label={`Loading ${season}`} /></Card>;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
        <LineTabs label="Season view" items={tabs.map((key) => ({ key, label: LABEL[key] }))} active={part} onChange={p.onPart} />
        <button type="button" onClick={p.onAll} className={`text-[13px] font-semibold text-primary hover:underline ${FOCUS}`}>All Seasons</button>
      </div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-7 gap-y-2.5 rounded-[10px] border border-secondary bg-background px-5 py-3">
        <span className="font-display text-[40px] leading-none text-secondary dark:text-foreground">{season}</span>
        {champion && <Fact label="Champion"><TeamName id={champion.id} name={champion.name} onTeam={onTeam} /></Fact>}
        {teams && <Fact label="Teams">{teams}</Fact>}
        {row?.myFinish != null && <Fact label="Your Finish">{ordinal(row.myFinish)}</Fact>}
        {fresh?.source && <Fact label="Source">{sourceText(fresh)}</Fact>}
        <span className="flex items-center gap-2">
          <SeasonSelect value={String(season)} options={seasons.map((x) => ({ value: String(x.season), label: String(x.season) }))} onChange={(v) => p.onSeason(Number(v))} />
          <LineStepper unit="season" label={String(season)} onPrev={step(older)} onNext={step(newer)} prevIntent={p.stepIntent(older)} nextIntent={p.stepIntent(newer)} />
        </span>
      </div>
      {body}
    </>
  );
}
