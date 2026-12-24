/**
 * The desktop League tab's League History card: every finished season's champion, runner-up and third with the viewer's own finish, or the viewer's
 * finishes on a line, and the newest finished draft with the way to its results. A member with no team
 * here, or whose team has no finish on record, sees the table alone. The head's Open goes to the League History hub.
 * It takes the place of the old Record Book, Awards and Season History modules (shared/hosted/leaguePage
 * RETIRED_MODULE_IDS). It reads the season list the League tab already reads for its season picker (useHistorySeasons).
 * Its mount never reads again a list the server refused or that failed (retryOnMount: false), so a visitor's card does
 * not drop back to its loading rows each time the League tab draws it, and a failed list waits for the card's retry; a
 * list it holds refreshes like any other read. No ad slot.
 */
import { useState, type ReactNode } from "react";
import { IMPORT_DOORS } from "@/lib/siteImportParts";
import { LoadError } from "./AppShell";
import { CardHead, DeskTable, type Col } from "./DesktopShell";
import { FinishChart } from "./FinishChart";
import { CardRowsSkeleton } from "./Skeletons";
import { SettingsLink } from "./SetupChecklist";
import { historyMember, useDraftHistory, useHistorySeasons, HISTORY_VISITOR_LINE } from "./historyQueries";
import { Segmented, useFramePad, useLeagueFrame } from "./leagueFrame";
import { TeamMark } from "./leagueTeamParts";
import { openHistory } from "./useHistoryRoute";
import { draftTitle } from "@shared/hosted/draftHistory";
import { championRows, finishSeries } from "@shared/hosted/historyParts";
import { ordinal } from "@shared/hosted/ordinal";
import { NO_SEASONS_LINE } from "@shared/hosted/seasonView";
import { IMPORT_PAST_SEASONS_HREF } from "@shared/hosted/whatsNew";

/** Seasons the table lists before Show All. */
const SEASONS_SHOWN = 6;
const VIEWS = [{ key: "champions" as const, label: "Champions" }, { key: "finishes" as const, label: "Your Finishes" }];

export interface LeagueHistoryCardProps {
  leagueId: string;
  /** The league's current teams: a champion links to the Team tab, with its picture, only while the team is here. */
  teams: readonly { id: string; logoUrl?: string | null }[];
  myFranchiseId: string | null;
  /** The commissioner's empty card links to Import Past Seasons. */
  isCommissioner: boolean;
  /** A team's name opens that team's page. */
  onTeam?: (fid: string) => void;
  /** The head's Open link. */
  right?: ReactNode;
}

export function LeagueHistoryCard({ leagueId, teams, myFranchiseId, isCommissioner, onTeam, right }: LeagueHistoryCardProps) {
  const list = useHistorySeasons(leagueId, { retryOnMount: false });
  const latest = useDraftHistory(leagueId, { enabled: !!list.data }).data?.drafts[0] ?? null;
  const [view, setView] = useState<"champions" | "finishes">("champions");
  const [all, setAll] = useState(false);
  const pad = useFramePad();
  const narrow = useLeagueFrame() === "open";
  const card = (body: ReactNode, toggle?: ReactNode) => <><CardHead title="League History" right={<>{toggle}{right}</>} />{body}</>;
  if (list.isLoading) return card(<CardRowsSkeleton pad={pad} rows={4} label="Loading the league's history" />);
  const line = (text: ReactNode) => <p className={`${pad} py-3 text-[13px] text-muted-foreground`}>{text}</p>;
  // The season list is members-only: a visitor to a public league has the trade history alone, where the head's Open
  // lands them (hubViewsFor), and never reads an error here.
  if (!historyMember(list.error)) return card(line(HISTORY_VISITOR_LINE));
  const d = list.data;
  if (!d) return card(<LoadError pad={pad} error={list.error} retry={() => list.refetch()} />);
  const link = (label: string, onClick: () => void) => <button type="button" onClick={onClick} className="font-semibold text-primary hover:underline">{label}</button>;
  const rows = d.on ? championRows(d, teams.map((t) => t.id)) : [];
  const mine = myFranchiseId && d.on ? finishSeries(d) : null;
  const more = view === "champions" || !mine ? rows.length > SEASONS_SHOWN : false;
  const foot = (more || latest) && (
    <div className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1 ${pad} py-2.5 text-[12px]`}>
      {more && link(all ? "Show Fewer" : `Show All ${rows.length} Seasons`, () => setAll(!all))}
      {latest && <span><span className="text-muted-foreground">Latest Draft</span> <b className="font-semibold">{draftTitle(latest)}</b> <span className="ml-1.5">{link("Draft Results", () => openHistory({ view: "drafts", draft: latest.id }))}</span></span>}
    </div>
  );
  if (rows.length === 0) {
    return card(<>{line(<>{NO_SEASONS_LINE}{isCommissioner && IMPORT_DOORS.length > 0 ? <> Earlier seasons from the old host come in through <SettingsLink href={IMPORT_PAST_SEASONS_HREF}>Import Past Seasons</SettingsLink>.</> : null}</>)}{foot}</>);
  }
  const toggle = mine && <Segmented items={VIEWS} active={view} onChange={setView} />;
  if (mine && view === "finishes") return card(<><div className={`${pad} py-3.5`}><FinishChart points={mine.points} last={mine.last} narrow={narrow} /></div>{foot}</>, toggle);
  const none = <span className="text-muted-foreground">-</span>;
  const wrap = (name: string | null) => (name ? <span className="inline-block whitespace-normal leading-tight">{name}</span> : none);
  const cols: Col[] = [{ key: "season", label: "Season" }, { key: "champion", label: "Champion" }, { key: "second", label: "Runner-Up" }, { key: "third", label: "Third" }, ...(mine ? [{ key: "you", label: "You", align: "r" as const }] : [])];
  return card(<>
    <DeskTable titleCaseHeads cols={cols} rows={(all ? rows : rows.slice(0, SEASONS_SHOWN)).map((r) => ({
      key: String(r.season),
      cells: {
        season: <b className="font-semibold tabular-nums">{r.season}</b>,
        // A team still here has its picture and opens; one that left keeps the name it won under.
        champion: r.champion ? <span title={r.champion.sub || undefined}>{r.champion.franchiseId ? <TeamMark id={r.champion.franchiseId} name={r.champion.name} logo={teams.find((t) => t.id === r.champion?.franchiseId)?.logoUrl} size={22} onTeam={onTeam} /> : wrap(r.champion.name)}</span> : none,
        second: wrap(r.runnerUp), third: wrap(r.third),
        you: r.myFinish != null ? ordinal(r.myFinish) : none,
      },
    }))} />
    {foot}
  </>, toggle);
}
