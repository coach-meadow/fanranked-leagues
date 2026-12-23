/**
 * The League tab's League History card: the last champion, the teams with the most titles
 * and the newest finished draft, with the way to its results; the card
 * head's Open link (DynastyLeague) opens the League History hub. It takes the place of the desktop League tab's Record
 * Book, Awards and Season History modules (a saved layout keeps a card in their slot: shared/hosted/leaguePage
 * RETIRED_MODULE_IDS), so the league's past has one home and the League tab stays about today. It reads the season list
 * the League tab already reads for its season picker (useHistorySeasons). Its mount never reads again a list the
 * server refused or that failed (retryOnMount: false), so a visitor's card does not drop back to its loading rows each
 * time the League tab draws it, and a failed list waits for the card's retry; a list it holds refreshes like any other
 * read. No ad slot.
 */
import { Fragment, type ReactNode } from "react";
import { IMPORT_DOORS } from "@/lib/siteImportParts";
import { LoadError } from "./AppShell";
import { CardRowsSkeleton } from "./Skeletons";
import { SettingsLink } from "./SetupChecklist";
import { historyMember, useDraftHistory, useHistorySeasons, HISTORY_VISITOR_LINE } from "./historyQueries";
import { openHistory } from "./useHistoryRoute";
import { draftTitle } from "@shared/hosted/draftHistory";
import { historyGlance } from "@shared/hosted/historyParts";
import { NO_SEASONS_LINE } from "@shared/hosted/seasonView";
import { IMPORT_PAST_SEASONS_HREF } from "@shared/hosted/whatsNew";
import { andListGlue } from "@shared/words";

export interface LeagueHistoryCardProps {
  leagueId: string;
  /** The league's current teams' ids: a champion or title holder links to the Team tab only while the team is here. */
  teamIds: readonly string[];
  myFranchiseId: string | null;
  /** The commissioner's empty card links to Import Past Seasons. */
  isCommissioner: boolean;
  /** The rail version. */
  compact?: boolean;
  /** A team's name opens that team's page. */
  onTeam?: (fid: string) => void;
}

export function LeagueHistoryCard({ leagueId, teamIds, myFranchiseId, isCommissioner, compact = false, onTeam }: LeagueHistoryCardProps) {
  const list = useHistorySeasons(leagueId, { retryOnMount: false });
  const latest = useDraftHistory(leagueId, { enabled: !!list.data }).data?.drafts[0] ?? null;
  const pad = compact ? "px-4" : "px-6";
  if (list.isLoading) return <CardRowsSkeleton pad={pad} rows={2} label="Loading the league's history" />;
  const line = (text: ReactNode) => <p className={`${pad} py-3 text-[13px] text-muted-foreground`}>{text}</p>;
  // The season list is members-only: a visitor to a public league has the trade history alone, where the head's Open
  // lands them (hubViewsFor), and never reads an error here.
  if (!historyMember(list.error)) return line(HISTORY_VISITOR_LINE);
  const d = list.data;
  if (!d) return <LoadError pad={pad} error={list.error} retry={() => list.refetch()} />;
  const fact = (label: string, body: ReactNode) => (
    <div className="min-w-0">
      <div className="text-[12px] font-semibold text-muted-foreground">{label}</div>
      <div className="mt-1">{body}</div>
    </div>
  );
  const draft = latest && fact("Latest Draft", (
    <>
      <div className="text-[14px] font-semibold leading-tight">{draftTitle(latest)}</div>
      <button type="button" onClick={() => openHistory({ view: "drafts", draft: latest.id })} className="mt-1 text-[13px] font-semibold text-primary hover:underline">Draft Results</button>
    </>
  ));
  if (!d.on || d.seasons.length === 0) {
    const empty = line(<>{NO_SEASONS_LINE}{isCommissioner && IMPORT_DOORS.length > 0 ? <> Earlier seasons from the old host come in through <SettingsLink href={IMPORT_PAST_SEASONS_HREF}>Import Past Seasons</SettingsLink>.</> : null}</>);
    return draft ? <>{empty}<div className={`${pad} pb-4`}>{draft}</div></> : empty;
  }
  const g = historyGlance(d, teamIds);
  const team = (name: string, fid: string | null) => {
    const cls = `text-[14px] font-semibold leading-tight [overflow-wrap:anywhere] ${fid && fid === myFranchiseId ? "text-primary" : ""}`;
    return fid && onTeam ? <button type="button" onClick={() => onTeam(fid)} className={`${cls} text-left hover:underline`}>{name}</button> : <span className={cls}>{name}</span>;
  };
  const none = (text: string) => <div className="text-[13px] text-muted-foreground">{text}</div>;
  const champion = g.champion ? (
    <>
      <div className="flex items-baseline gap-2">
        <span className="shrink-0 font-display text-[22px] leading-none tabular-nums">{g.champion.season}</span>
        <span className="min-w-0">{team(g.champion.name, g.champion.franchiseId)}</span>
      </div>
      {g.champion.sub && <div className="mt-0.5 text-[12px] text-muted-foreground [overflow-wrap:anywhere]">{g.champion.sub}</div>}
    </>
  ) : none("No champion on record yet.");
  const leaders = g.leaders ? (() => {
    const items: ReactNode[] = [...g.leaders.teams.map((t) => team(t.name, t.franchiseId)), ...(g.leaders.more > 0 ? [<span key="more" className="text-[14px]">{g.leaders.more} more</span>] : [])];
    return (
      <>
        <div className="text-[14px] leading-tight">{items.map((item, i) => <Fragment key={i}>{andListGlue(i, items.length)}{item}</Fragment>)}</div>
        <div className="mt-1 flex items-baseline gap-1.5">
          <span className="font-display text-[22px] leading-none tabular-nums">{g.leaders.titles}</span>
          <span className="text-[12px] text-muted-foreground">{g.leaders.unit}</span>
        </div>
      </>
    );
  })() : none("No titles on record yet.");
  return (
    <div className={`grid ${compact ? "gap-3 px-4 py-3" : `gap-4 px-6 py-4 ${draft ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}`}>
      {fact("Last Champion", champion)}
      {fact("Most Titles", leaders)}
      {draft}
    </div>
  );
}
