/**
 * The phone's "More About the League" list: a row for each screen the League tab
 * opens, with an icon and one fact from that screen. The facts are read when the list comes near the screen, with the
 * screens' own query keys, so a tap opens a screen that is already loaded.
 */
import type { ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, ArrowLeftRight, BarChart3, CalendarRange, Check, ChevronRight, CircleDollarSign, ClipboardList, Flame, ListOrdered, Newspaper, ReceiptText, TrendingUp, Trophy, Users, WalletCards } from "lucide-react";
import { useNearViewport } from "@/components/player/InView";
import { standingsStarted } from "@shared/hosted/standings";
import { duesOwingCount } from "@shared/hosted/duesCollection";
import { boardsWithPicks, type SeasonBoard } from "@shared/hosted/pickBoard";
import { rankTrendRows } from "@shared/hosted/rankTrend";
import { FOCUS, fmtMoney } from "../AppShell";
import { Card, CardHead } from "../DesktopShell";
import { useHistorySeasons, historyMember } from "../historyQueries";
import type { LeagueListRow } from "../leagueScreens";
import type { IntentProps } from "../prefetch";
import { luckText } from "../ScheduleCompare";
import { useLineupGrades } from "../LineupGrade";
import { useTeamActivity } from "../useTeamActivity";
import { moreFacts } from "./moreFacts";

const ICONS: Record<string, ComponentType<{ className?: string }>> = {
  standings: BarChart3, trades: ArrowLeftRight, waivers: CircleDollarSign, hot: Flame, news: Newspaper, activity: Activity, power: TrendingUp, grades: Check,
  schedule: CalendarRange, picks: ListOrdered, history: Trophy, cap: WalletCards, dues: ReceiptText, draft: ClipboardList, members: Users,
};

/** The reads behind the facts, none of them asked for until `on`. */
function useMoreFacts({ d, on, keys }: { /** useDynasty's read. */ d: any; on: boolean; keys: Set<string> }) {
  const leagueId: string = d.ctx.leagueId;
  const me: string | null = d.ctx.myFranchiseId ?? null;
  const base = `/api/hosted/leagues/${leagueId}`;
  const teams: { id: string; name: string; userId?: string | null }[] = d.ctx.franchises;
  const read = (key: string, url: string) => ({ queryKey: [`${base}/${url}`], staleTime: 5 * 60_000, enabled: on && keys.has(key) });
  const block = useQuery<any>(read("trades", "trade-block")).data;
  const waivers = useQuery<any>(read("waivers", "waivers")).data;
  const hot = useQuery<any>(read("hot", "fun/hot")).data;
  const news = useQuery<any>(read("news", `fun/news?mine=${me ? 1 : 0}`)).data;
  const trend = useQuery<any>(read("activity", "fun/trend")).data;
  const power = useQuery<any>(read("power", "power")).data;
  const schedule = useQuery<any>(read("schedule", "schedule-compare")).data;
  const picks = useQuery<any>(read("picks", "picks/values")).data;
  const dues = useQuery<any>(read("dues", "dues")).data;
  const cap = useQuery<any>(read("cap", `cap-sheet?season=${d.ctx.seasonYear}`)).data;
  const activity = useTeamActivity(leagueId);
  const at = me && standingsStarted(d.rows) ? d.rows.findIndex((r: any) => r.franchiseId === me) + 1 : 0;
  const myCap = cap?.sheets?.find((s: any) => s.franchiseId === me);
  const myLuck = schedule?.applicable && schedule.weeks?.length ? schedule.summary?.find((s: any) => s.franchiseId === me)?.luck : null;
  return {
    place: at || null, teams: teams.length, claimed: (d.ctx.owners as { userId: string | null }[]).filter((o) => o.userId).length,
    waiver: me ? { label: activity.waiverLabel, text: activity.waiverText(me) } : null, nextRunAt: waivers?.waivers?.nextRunAt ?? null,
    onBlock: block ? Object.values<any>(block.blocks ?? {}).reduce((n, b) => n + (b.players?.length ?? 0), 0) : null,
    hot: hot?.free?.[0]?.name ?? null,
    injuries: (news?.items ?? []).filter((n: any) => n.kind === "il").length,
    moved: trend?.dates?.length ? rankTrendRows(teams, trend.series ?? {}).filter((r) => !!r.delta).length : null,
    power: power?.teams?.find((t: any) => t.franchiseId === me)?.projected ?? null,
    luck: myLuck != null ? luckText(myLuck) : null,
    picks: me ? (boardsWithPicks((picks?.boards ?? []) as SeasonBoard[])[0]?.cells.filter((c) => c.ownerId === me && !c.used).length ?? null) : null,
    capRoom: myCap ? fmtMoney(myCap.room, cap.capUnit ?? "$") : null,
    dues: dues?.rows?.length ? { paid: dues.paid, owing: duesOwingCount(dues) } : null,
  };
}

/** The viewer's Lineup Grade, read only where the league grades lineups. */
function useGrade(leagueId: string, franchiseId: string | null, on: boolean) {
  const { data } = useLineupGrades(leagueId, franchiseId, on);
  const mine = data?.applies ? data.rows?.find((r: any) => r.franchiseId === franchiseId) : null;
  return mine?.efficiency != null ? { rank: mine.rank ?? null, share: `${Math.round(mine.efficiency)}%` } : null;
}

export function PhoneMoreList({ d, rows, onScreen, onHistory, historyIntent }: { d: any; rows: LeagueListRow[]; onScreen: (key: Extract<LeagueListRow, { kind: "screen" }>["key"]) => void; onHistory: () => void; historyIntent: IntentProps }) {
  const [ref, near] = useNearViewport<HTMLDivElement>();
  const keys = new Set(rows.map((r) => (r.kind === "screen" ? r.key : r.kind)) as string[]);
  const reads = useMoreFacts({ d, on: near, keys });
  const grade = useGrade(d.ctx.leagueId, d.ctx.myFranchiseId ?? null, near && keys.has("grades"));
  const seasons = useHistorySeasons(d.ctx.leagueId, { retryOnMount: false });
  const facts = moreFacts({ ...reads, grade, seasons: historyMember(seasons.error) ? seasons.data?.seasons.length ?? null : null });
  return (
    <div ref={ref}>
      <Card>
        <CardHead title="More About the League" />
        {rows.map((row) => {
          const key = row.kind === "screen" ? row.key : row.kind;
          const Icon = ICONS[key] ?? ClipboardList;
          return (
            <button key={key} type="button" {...(row.kind === "history" ? historyIntent : {})} onClick={() => (row.kind === "screen" ? onScreen(row.key) : onHistory())}
              className={`flex min-h-[46px] w-full items-center gap-3 border-b border-border/70 py-2 text-left text-[14px] ${FOCUS}`} data-testid={`more-${key}`}>
              <Icon aria-hidden className="h-[18px] w-[18px] shrink-0 text-secondary dark:text-foreground" />
              <span className="flex-1 font-semibold">{row.label}</span>
              {facts[key] && <span className="text-right text-[12.5px] tabular-nums text-muted-foreground">{facts[key]}</span>}
              <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
            </button>
          );
        })}
      </Card>
    </div>
  );
}
