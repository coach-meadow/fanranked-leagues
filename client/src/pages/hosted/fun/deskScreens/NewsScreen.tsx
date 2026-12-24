/**
 * News and Injuries, the full screen on a computer: one table of the week's moves, sorted into the
 * injured list, activations and everything else by the tabs. A rehab assignment says so in place of "Roster Move".
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { TeamBadge } from "@/components/ui/team-badge";
import { newsClub, newsHeadline, newsPositions } from "../../phone/screens/h4words";
import { FOCUS, LoadError, Loading } from "../AppShell";
import { Card, CardHead, DeskTable } from "../DesktopShell";
import { FrameTabs, MY_ROW, Segmented } from "../leagueFrame";
import { NEWS_SOURCE_NOTE, newsStatus, oneLineEach } from "../NewsFeed";
import { PlayerName } from "../PlayerCard";

type Kind = "all" | "il" | "activated" | "moves";
const KINDS: { key: Kind; label: string }[] = [{ key: "all", label: "All" }, { key: "il", label: "To IL" }, { key: "activated", label: "Activated" }, { key: "moves", label: "Moves" }];
const SCOPES: { key: "mine" | "league"; label: string }[] = [{ key: "mine", label: "My Players" }, { key: "league", label: "Whole League" }];
const SHOWN = 24;
/** Slimmer rows than the site's tables: the screen is a long list. */
const SLIM = "[&_td]:!py-1.5";

/** Which tab an item sits under. */
export const newsTab = (kind: string): Kind => (kind === "il" || kind === "injury" ? "il" : kind === "activated" ? "activated" : "moves");

const COLS = [{ key: "date", label: "Date", width: "82px" }, { key: "player", label: "Player" }, { key: "status", label: "Status" }, { key: "what", label: "What Happened" }, { key: "team", label: "Team" }];

export function NewsScreen({ leagueId, hasTeam, myTeam, back, onTeam }: { leagueId: string; hasTeam: boolean; /** The viewer's team as the news read names it. */ myTeam: string | null; back: ReactNode; /** Opens a team by the name the news read gives it. */ onTeam: (name: string) => void }) {
  const [scope, setScope] = useState<"mine" | "league">(hasTeam ? "mine" : "league");
  const [kind, setKind] = useState<Kind>("all");
  const [all, setAll] = useState(false);
  const { data, isLoading, error, refetch } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/news?mine=${scope === "mine" ? 1 : 0}`], staleTime: 5 * 60_000 });
  const items: any[] = oneLineEach((data?.items ?? []) as any[]).filter((n) => kind === "all" || newsTab(n.kind) === kind);
  const none = kind === "all" ? "news" : kind === "il" ? "injured list moves" : kind === "activated" ? "activations" : "other moves";
  return (
    <Card>
      <CardHead title="News and Injuries" info={NEWS_SOURCE_NOTE} right={<>{hasTeam && <Segmented items={SCOPES} active={scope} onChange={(k) => { setScope(k); setAll(false); }} label="Whose news" />}{back}</>} />
      <FrameTabs items={KINDS} active={kind} onChange={(k) => { setKind(k); setAll(false); }} label="Kind of news" />
      {isLoading ? <Loading pad="px-5" /> : error ? <LoadError pad="px-5" error={error} retry={() => refetch()} /> : items.length === 0
        ? <div className="px-5 py-3.5 text-[13px] text-muted-foreground">No {none} on {scope === "mine" ? "your players" : "this league's players"} in the last seven days.</div>
        : <div className={SLIM}><DeskTable cols={COLS} rows={(all ? items : items.slice(0, SHOWN)).map((n) => {
          const { text, tone } = newsHeadline(n);
          const club = newsClub(n), pos = newsPositions(n), name = n.playerName ?? "Player";
          return { key: n.id, className: n.franchise && n.franchise === myTeam ? MY_ROW : undefined, cells: {
            date: <span className="tabular-nums">{fmtIsoMonthDay(n.date)}</span>,
            player: <span className="flex items-center gap-1.5">{n.playerId ? <PlayerName id={n.playerId} name={name} noTouchTarget className="whitespace-nowrap font-semibold text-primary hover:underline" /> : <span className="font-semibold">{name}</span>}{pos && <span className="text-[12px] font-normal text-muted-foreground">{pos}</span>}{club && <TeamBadge team={club} />}</span>,
            status: <span className={`font-bold ${tone === "bad" ? "text-[#B42318] dark:text-red-400" : tone === "ok" ? "text-primary" : "text-secondary dark:text-foreground"}`}>{newsStatus(n)}</span>,
            // The status already says Activated; the line keeps which list he came off.
            what: <span className="whitespace-normal font-normal">{n.kind === "activated" ? text.replace(/^Activated\s+/, "") : text}</span>,
            team: n.franchise ? <button type="button" data-no-touch-target onClick={() => onTeam(n.franchise)} className={`whitespace-normal text-left hover:underline ${FOCUS}`}>{n.franchise}</button> : <span className="text-muted-foreground">Free Agent</span>,
          } };
        })} /></div>}
      {items.length > SHOWN && <div className="px-5 py-2.5"><button type="button" onClick={() => setAll(!all)} className={`text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>{all ? "Show Fewer" : `Show All ${items.length}`}</button></div>}
    </Card>
  );
}
