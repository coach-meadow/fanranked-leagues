/**
 * The League History hub's Teams view (League History PR 9c): All-Time Standings, one row per manager over every
 * season in the books, and the managers
 * who left under Former Managers; and the Franchise Card, one manager's totals, title
 * banners, Season by Season, this season's trophies, Head to Head against every rival and its Trade Balance. The server
 * builds every number and sentence (GET /history/teams and /history/teams/:key; shared/hosted/franchiseHistory.ts
 * sorts, pins and words them); this file only draws them. The card replaces the orphaned TrophyCase sheet: its share
 * card, its This Season list and its past seasons (now Season by Season) live here. No Sheet: the card is inline.
 *
 * A current manager's name opens their Team tab; the info button beside it shows the team names they
 * played under by year (hover with a mouse, tap on a phone); a separate History chevron opens the Franchise Card. The
 * viewer's row is the pale green one, and on the phone it is pinned first. No ad slot.
 */
import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Section, EmptyState, LoadError, SmallButton } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { CardRowsSkeleton } from "./Skeletons";
import { StandingsLogo } from "./StandingsGrid";
import { ShareCardButton } from "./InviteSheet";
import { fmtPts, ordinal, RECORD_LEGEND } from "./numbers";
import { buildingQuery } from "./buildingQuery";
import { useHistoryTeam, useHistoryTeams } from "./historyQueries";
import { historyTeamKey, tradeHistoryKey, trophiesKey, trophyCardPath, useIntent, type IntentProps } from "./prefetch";
import { errStatus } from "@/lib/errMsg";
import { KTable, PanelFoot, Th, TeamTd, Td, Tr } from "@/components/leagues/look/kit";
import {
  DEFAULT_FRANCHISE_SORT, SEASON_AWARD_CHIP, currentTitleNote, franchiseCoverageText, franchiseNote, franchiseSortDir, franchiseSpanText,
  headToHeadNote, meetingText, pinFranchise, seasonFinishText, sortFranchises, teamNameRuns, wltText,
  type FranchiseCardResponse, type FranchiseRow, type FranchiseSeasonLine, type FranchiseSort, type FranchiseSortKey, type RivalLine, type TeamsListResponse,
} from "@shared/hosted/franchiseHistory";
import { SEASON_SOURCE_LABEL } from "@shared/hosted/seasonView";
import { DEFAULT_VALUE_MODE, tradeBalanceText, tradeHistoryView, type HistoryTradeRow } from "@shared/hosted/tradeHistoryWalk";
import type { PairMeeting } from "@shared/hosted/recordBook";

type Flogo = (fid: string) => string | null | undefined;

const COLUMNS: { key: FranchiseSortKey; label: string }[] = [
  { key: "seasons", label: "Seasons" }, { key: "record", label: "Record" }, { key: "pct", label: "Win Pct" }, { key: "titles", label: "Titles" },
  { key: "runnerUp", label: "Runner-Up" }, { key: "playoffs", label: "Playoffs" }, { key: "best", label: "Best Finish" }, { key: "avg", label: "Average Finish" },
];

/** Solid (not see-through) primary tint for the row whose card is open beside the list, so a frozen team cell still
 *  hides what scrolls under it. */
const SELECTED_BG = "!bg-[color-mix(in_srgb,hsl(var(--primary))_8%,hsl(var(--background)))]";

/** The cell for one column of a row: counts as they are, "-" where nothing is known. */
function cellText(r: FranchiseRow, key: FranchiseSortKey): string {
  switch (key) {
    case "record": return wltText(r.record);
    case "pct": return r.pct;
    case "playoffs": return r.playoffSeasons ? String(r.playoffs) : "-";
    case "best": return r.best != null ? ordinal(r.best) : "-";
    case "avg": return r.avg != null ? r.avg.toFixed(1) : "-";
    case "manager": return r.name;
    default: return String(r[key]);
  }
}

/**
 * The info button beside a manager's name: the team names they played under by year (teamNameRuns). A mouse opens it
 * on hover and a click keeps it open; a tap or a key press toggles it. Its own component at module level, so a refetch never remounts it.
 */
function TeamNamesInfo({ row }: { row: Pick<FranchiseRow, "name" | "franchiseId" | "teamName" | "teamNames"> }) {
  const [open, setOpen] = useState(false);
  const leave = useRef<number | null>(null);
  const mouse = useRef(false);
  const runs = teamNameRuns(row);
  if (!runs.length) return null;
  const hold = () => { if (leave.current != null) { window.clearTimeout(leave.current); leave.current = null; } };
  const hover = (e: PointerEvent, on: boolean) => {
    if (e.pointerType !== "mouse") return;
    hold();
    if (on) setOpen(true);
    else leave.current = window.setTimeout(() => setOpen(false), 150);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Team names for ${row.name}`} onPointerEnter={(e) => hover(e, true)} onPointerLeave={(e) => hover(e, false)}
          onPointerDown={(e) => { mouse.current = e.pointerType === "mouse"; }}
          // Hovering already opened it: a mouse click keeps it open rather than toggling it shut.
          onClick={(e) => { if (mouse.current && open) e.preventDefault(); mouse.current = false; }}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
          <Info className="h-3.5 w-3.5" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto min-w-[200px] max-w-[min(320px,calc(100vw-32px))] p-3" onPointerEnter={(e) => hover(e, true)} onPointerLeave={(e) => hover(e, false)}
        onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="text-[13px] font-semibold">Team Names</div>
        <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
          {runs.map((r) => (
            <div key={`${r.seasons}:${r.name}`} className="contents">
              <dt className="whitespace-nowrap tabular-nums text-muted-foreground">{r.seasons}</dt>
              <dd className="min-w-0 [overflow-wrap:anywhere]">{r.name}</dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

interface TableOpts {
  myFranchiseId: string | null; flogo: Flogo; sticky: boolean; minWidth: number | undefined; selectedKey: string | null;
  sort: FranchiseSort; onSort: (key: FranchiseSortKey) => void; former: boolean;
  onTeam?: (fid: string) => void;
  /** The History chevron that opens a manager's Franchise Card, with the prefetch it starts; none without a card. */
  card: { open: (key: string) => void; intent: (key: string) => IntentProps } | null;
}

/** One standings table: the current managers, or the managers who left (plain names, with the seasons they played). */
function standingsTable(rows: readonly FranchiseRow[], o: TableOpts) {
  const head = (key: FranchiseSortKey) => ({ sorted: o.sort.key === key ? o.sort.dir : null, onSort: () => o.onSort(key) });
  return (
    <KTable minWidth={o.minWidth}>
      <thead>
        <tr>
          <Th align="l" sticky={o.sticky} {...head("manager")}>Manager</Th>
          {COLUMNS.map((c) => <Th key={c.key} {...head(c.key)}>{c.label}</Th>)}
          {o.card && <Th><span className="sr-only">History</span></Th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const mine = r.franchiseId != null && r.franchiseId === o.myFranchiseId;
          const selected = r.key === o.selectedKey;
          const logo = r.franchiseId ? o.flogo(r.franchiseId) ?? null : null;
          const name = r.franchiseId && o.onTeam && !o.former
            ? <button type="button" onClick={() => o.onTeam?.(r.franchiseId!)} className="whitespace-nowrap text-left hover:underline">{r.name}</button>
            : <span className="whitespace-nowrap">{r.name}</span>;
          return (
            <Tr key={r.key} mine={mine} className={selected ? SELECTED_BG : undefined}>
              <TeamTd sticky={o.sticky} mine={mine}>
                <span className="flex items-center gap-2 py-1">
                  <StandingsLogo name={r.name} logo={logo} size={24} />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1">{name}<TeamNamesInfo row={r} /></span>
                    {o.former && <span className="block text-[11px] font-normal text-muted-foreground">{franchiseSpanText(r)}</span>}
                  </span>
                </span>
              </TeamTd>
              {COLUMNS.map((c) => <Td key={c.key} sorted={o.sort.key === c.key}>{cellText(r, c.key)}</Td>)}
              {o.card && (
                <Td className="w-10">
                  <button type="button" aria-label={`History for ${r.name}`} aria-current={selected || undefined} {...o.card.intent(r.key)} onClick={() => o.card?.open(r.key)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
                    <ChevronRight className="h-4 w-4" aria-hidden />
                  </button>
                </Td>
              )}
            </Tr>
          );
        })}
      </tbody>
    </KTable>
  );
}

/**
 * All-Time Standings: every current manager, sortable by each column (the sort is the viewer's own, not in the
 * link), the viewer's row first on the phone, then Former Managers, then what the totals count. `narrow` is the desktop
 * list beside an open card (the team column stays put); `foot` closes the card (the hub's way to the Record Book).
 */
export function AllTimeStandings({ leagueId, myFranchiseId, flogo, compact = false, narrow = false, selectedKey = null, onTeam, onCard, foot }: {
  leagueId: string; myFranchiseId: string | null; flogo: Flogo;
  compact?: boolean; /** beside an open card on desktop */ narrow?: boolean; selectedKey?: string | null;
  onTeam?: (fid: string) => void; onCard: (key: string) => void; foot?: ReactNode;
}) {
  const q = useHistoryTeams(leagueId);
  const intent = useIntent();
  return <AllTimeStandingsView q={q} myFranchiseId={myFranchiseId} flogo={flogo} compact={compact} narrow={narrow} selectedKey={selectedKey} onTeam={onTeam}
    card={{ open: onCard, intent: (k) => intent(historyTeamKey(leagueId, k)) }} foot={foot} />;
}

/** All-Time Standings from a list the caller read. `card` adds the History chevron that opens a manager's Franchise Card; null leaves the column out.
 */
export function AllTimeStandingsView({ q, myFranchiseId, flogo, compact = false, narrow = false, selectedKey = null, onTeam, card, foot }: {
  q: { data: TeamsListResponse | undefined; isLoading: boolean; error: unknown; refetch: () => unknown };
  myFranchiseId: string | null; flogo: Flogo;
  compact?: boolean; narrow?: boolean; selectedKey?: string | null;
  onTeam?: (fid: string) => void; card: TableOpts["card"]; foot?: ReactNode;
}) {
  const [sort, setSort] = useState<FranchiseSort>(DEFAULT_FRANCHISE_SORT);
  const pad = compact ? "px-4" : "px-6";
  const wrap = (title: string, body: ReactNode) => (compact ? <><Section label={title} />{body}</> : <Card><CardHead title={title} />{body}</Card>);
  const d = q.data;
  if (q.isLoading) return wrap("All-Time Standings", <CardRowsSkeleton pad={pad} rows={6} label="Loading the league's teams" />);
  if (!d) return wrap("All-Time Standings", <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />);
  if (!d.on || !d.coverage.seasons) return wrap("All-Time Standings", <><EmptyState title="No Seasons Yet" line="Teams fill in once a season is in the books." />{foot}</>);

  const sticky = compact || narrow;
  const opts: TableOpts = {
    myFranchiseId, flogo, sticky, minWidth: sticky ? 720 : undefined, selectedKey, sort, former: false, onTeam, card,
    onSort: (key) => setSort((s) => ({ key, dir: s.key === key ? (s.dir === "asc" ? "desc" : "asc") : franchiseSortDir(key) })),
  };
  const sorted = sortFranchises(d.teams, sort);
  const teams = compact ? pinFranchise(sorted, myFranchiseId) : sorted;
  const former = sortFranchises(d.former, sort);
  const coverage = franchiseCoverageText(d.coverage);
  const legend = <PanelFoot>{coverage && <span>{coverage}</span>}<span>{RECORD_LEGEND}</span></PanelFoot>;
  const formerTable = former.length > 0 ? standingsTable(former, { ...opts, former: true }) : null;
  if (compact) {
    return (
      <>
        <Section label="All-Time Standings" />
        {standingsTable(teams, opts)}
        {formerTable && <><Section label="Former Managers" />{formerTable}</>}
        {legend}
        {foot}
      </>
    );
  }
  return (
    <Card>
      <CardHead title="All-Time Standings" />
      {standingsTable(teams, opts)}
      {formerTable && <><CardHead title="Former Managers" />{formerTable}</>}
      {legend}
      {foot}
    </Card>
  );
}

// ── The Franchise Card ──────────────────────────────────────────────────────

/** The trophy read's fields the card shows (GET /fun/trophies, server trophyCase): this season's awards and weekly
 *  high scores. */
interface TrophyRead { season: number; current: { key: string; label: string }[]; weekly: { week: number; label: string; score: number | null }[] }
/** The trade history read's fields the card's Trade Balance reads (GET /trade-history). */
interface TradeRead { building?: boolean; trades: HistoryTradeRow[] }

/** A small grey tag, the hub's chip; "Champion" in the primary color. Never uppercase or spaced out. */
const chip = (text: string, key?: string) => (
  <span key={key ?? text} className={`whitespace-nowrap rounded px-1.5 text-[11px] font-semibold ${text === "Champion" ? "bg-primary/10 text-primary" : "bg-muted"}`}>{text}</span>
);

/** A season's chips: its result, then its awards. */
const seasonChips = (l: FranchiseSeasonLine) => [l.result ? chip(l.result, "result") : null, ...l.awards.map((a) => chip(SEASON_AWARD_CHIP[a], a))].filter(Boolean);

/** One rival's meetings, newest first, each opening that season's Matchups (a meeting with no season is plain text). */
export function meetingList(rival: Pick<RivalLine, "meetings">, onMeeting: (season: number, week: number) => void) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 py-2">
      {rival.meetings.map((m: PairMeeting, i) => (m.season != null
        ? <button key={i} type="button" onClick={() => onMeeting(m.season!, m.week)} className="text-left text-[12px] font-semibold text-primary hover:underline">{meetingText(m)}</button>
        : <span key={i} className="text-[12px] text-muted-foreground">{meetingText(m)}</span>))}
    </div>
  );
}

const TOTALS: FranchiseSortKey[] = ["seasons", "titles", "runnerUp", "playoffs", "record", "pct", "best", "avg"];

/** The card's totals: a number in Bebas over its Title Case label. */
function totals(t: FranchiseRow) {
  // The table's cells, in the card's order: one way to word each count.
  const label = (k: FranchiseSortKey) => COLUMNS.find((c) => c.key === k)!.label;
  const cells: [string, string][] = TOTALS.map((k) => [label(k), cellText(t, k)]);
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-x-4 gap-y-3">
      {cells.map(([label, value]) => (
        <div key={label}>
          <div className="font-display text-[28px] leading-none tabular-nums">{value}</div>
          <div className="mt-1 text-[11px] font-semibold text-muted-foreground">{label}</div>
        </div>
      ))}
    </div>
  );
}

interface CardOpts {
  leagueId: string; compact: boolean; flogo: Flogo; myFranchiseId: string | null; intent: (key: string) => IntentProps; openRival: string | null;
  onTeam?: (fid: string) => void; onRival: (key: string) => void; onSeason: (season: number) => void; onMeeting: (season: number, week: number) => void;
  onToggleRival: (key: string) => void;
}

/** Season by Season: the desktop table, or the phone's stacked rows; each year that opens in the Season Viewer is a
 *  button, beside the team the manager ran that season. */
function seasonBySeason(c: FranchiseCardResponse, o: CardOpts) {
  const year = (l: FranchiseSeasonLine) => (l.opens
    ? <button type="button" onClick={() => o.onSeason(l.season)} className="font-display text-[22px] leading-none tabular-nums text-primary hover:underline">{l.season}</button>
    : <span className="font-display text-[22px] leading-none tabular-nums">{l.season}</span>);
  const teamThen = (l: FranchiseSeasonLine) => <span className="whitespace-nowrap font-semibold">{l.name}</span>;
  const record = (l: FranchiseSeasonLine) => (l.record ? wltText(l.record) : l.line ?? "-");
  if (!c.seasons.length) return <div className="px-4 py-3 text-[13px] text-muted-foreground">No seasons in the books yet.</div>;
  if (o.compact) {
    return (
      <div>
        {c.seasons.map((l) => (
          <div key={l.season} className="border-b border-border/70 px-4 py-2.5">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              {year(l)}
              <span className="text-[13px] tabular-nums">{seasonFinishText(l)}</span>
              <span className="text-[13px] tabular-nums text-muted-foreground">{record(l)}</span>
            </div>
            <div className="mt-0.5 text-[12px]">{teamThen(l)}</div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">{seasonChips(l)}{l.source && chip(SEASON_SOURCE_LABEL[l.source], "source")}</div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <KTable minWidth={640}>
      <thead><tr>
        <Th align="l">Season</Th><Th align="l">Team</Th><Th>Finish</Th><Th>Record</Th><Th align="l">Result</Th><Th align="l">Awards</Th><Th align="l">Source</Th>
      </tr></thead>
      <tbody>
        {c.seasons.map((l) => (
          <Tr key={l.season}>
            <Td align="l">{year(l)}</Td>
            <Td align="l" wrap>{teamThen(l)}</Td>
            <Td>{seasonFinishText(l)}</Td>
            <Td>{record(l)}</Td>
            <Td align="l">{l.result ? chip(l.result) : "-"}</Td>
            <Td align="l" wrap><span className="flex flex-wrap gap-1.5">{l.awards.map((a) => chip(SEASON_AWARD_CHIP[a], a))}</span></Td>
            <Td align="l">{l.source ? chip(SEASON_SOURCE_LABEL[l.source]) : "-"}</Td>
          </Tr>
        ))}
      </tbody>
    </KTable>
  );
}

/** Head to Head: every rival, best record first. A current rival's name opens the Team tab; the
 *  chevron opens the rival's card; Games opens the meetings in place.
 */
function headToHead(c: FranchiseCardResponse, o: CardOpts) {
  if (!c.rivals.length) return <div className={`${o.compact ? "px-4" : "px-6"} py-3 text-[13px] text-muted-foreground`}>No stored games against another team yet.</div>;
  const note = headToHeadNote(c.noGames);
  return (
    <>
      <KTable minWidth={o.compact ? 560 : undefined}>
        <thead><tr>
          <Th align="l" sticky={o.compact}>Rival</Th><Th>Record</Th><Th>Win Pct</Th><Th>Playoffs</Th><Th align="l">Last Meeting</Th><Th>Games</Th>
          <Th><span className="sr-only">History</span></Th>
        </tr></thead>
        <tbody>
          {c.rivals.flatMap((r) => {
            const open = o.openRival === r.key;
            const name = r.franchiseId && o.onTeam
              ? <button type="button" onClick={() => o.onTeam?.(r.franchiseId!)} className="whitespace-nowrap text-left hover:underline">{r.name}</button>
              : <span className="whitespace-nowrap">{r.name}</span>;
            const rows = [
              <Tr key={r.key} mine={r.franchiseId != null && r.franchiseId === o.myFranchiseId}>
                <TeamTd sticky={o.compact} mine={r.franchiseId != null && r.franchiseId === o.myFranchiseId}>{name}</TeamTd>
                <Td>{wltText(r.record)}</Td>
                <Td>{r.pct}</Td>
                <Td>{wltText(r.playoff)}</Td>
                <Td align="l">{r.last ? meetingText(r.last) : "-"}</Td>
                <Td>
                  <button type="button" aria-expanded={open} aria-label={`Every meeting with ${r.name}`} onClick={() => o.onToggleRival(r.key)} className="inline-flex items-center gap-1 font-semibold text-primary">
                    {r.meetings.length}<ChevronDown className={`h-3.5 w-3.5 ${open ? "rotate-180" : ""}`} aria-hidden />
                  </button>
                </Td>
                <Td className="w-10">
                  {r.card && (
                    <button type="button" aria-label={`History for ${r.name}`} {...o.intent(historyTeamKey(o.leagueId, r.key))} onClick={() => o.onRival(r.key)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
                      <ChevronRight className="h-4 w-4" aria-hidden />
                    </button>
                  )}
                </Td>
              </Tr>,
            ];
            if (open) rows.push(<tr key={`${r.key}:meetings`} className="border-b border-border/70"><td colSpan={7} className="px-4 md:px-5">{meetingList(r, o.onMeeting)}</td></tr>);
            return rows;
          })}
        </tbody>
      </KTable>
      <PanelFoot>{note && <span>{note}</span>}<span>{RECORD_LEGEND}</span></PanelFoot>
    </>
  );
}

/** This Season: the trophy case's awards and weekly high scores so far (past seasons read in Season by Season). */
function thisSeason(t: TrophyRead | undefined, pad: string) {
  if (!t) return null;
  if (!t.current.length && !t.weekly.length) return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>Nothing yet. Awards land as the season goes.</div>;
  return (
    <div>
      {t.current.map((x) => <div key={x.key} className={`border-b border-border/60 ${pad} py-1.5 text-[13px]`}>{x.label}</div>)}
      {t.weekly.map((w) => <div key={w.week} className={`flex items-baseline justify-between gap-3 border-b border-border/60 ${pad} py-1.5 text-[13px]`}><span>{w.label}</span>{w.score != null && <span className="text-[11px] tabular-nums text-muted-foreground">{fmtPts(w.score)}</span>}</div>)}
    </div>
  );
}

/**
 * One manager's card: on the phone it replaces the list (a back control returns to it); on desktop it sits beside
 * the list (Close clears it). A current manager's name opens the Team tab; a year opens the Season Viewer; a meeting opens that
 * season's Matchups; a rival's chevron opens the rival's card; See them in Trades opens Trades filtered to the team.
 * Trophies, Share and Trade Balance show for a current manager only (the trophy case and the trade history key by
 * franchise id).
 */
export function FranchiseCard({ leagueId, teamKey, myFranchiseId, flogo, compact = false, onTeam, onBack, onRival, onSeason, onMeeting, onTrades }: {
  leagueId: string; teamKey: string; myFranchiseId: string | null; flogo: Flogo; compact?: boolean;
  onTeam?: (fid: string) => void; onBack: () => void; onRival: (key: string) => void;
  onSeason: (season: number) => void; onMeeting: (season: number, week: number) => void; onTrades: (fid: string) => void;
}) {
  const q = useHistoryTeam(leagueId, teamKey);
  const fid = q.data?.team.franchiseId ?? null;
  const trophies = useQuery<TrophyRead>({ queryKey: [trophiesKey(leagueId, fid ?? "")], enabled: fid != null, staleTime: 300_000 });
  const trades = useQuery<TradeRead>({ queryKey: [tradeHistoryKey(leagueId)], enabled: fid != null, ...buildingQuery });
  const [openRival, setOpenRival] = useState<string | null>(null);
  const intent = useIntent();
  const pad = compact ? "px-4" : "px-6";
  const back = compact
    ? <button type="button" onClick={onBack} className="text-[13px] font-semibold text-primary">‹ All Managers</button>
    : <SmallButton variant="outline" size="xs" onClick={onBack}>Close</SmallButton>;
  const shell = (body: ReactNode) => (compact ? <div className="pb-6"><div className="px-4 pt-3">{back}</div>{body}</div> : <Card><div className="flex justify-end px-6 pt-4">{back}</div>{body}</Card>);

  if (errStatus(q.error) === 404) return shell(<EmptyState title="Team Not Found" line="This team is not in the league's history." />);
  if (q.isLoading) return shell(<CardRowsSkeleton pad={pad} rows={6} label="Loading the team's history" />);
  const c = q.data;
  if (!c) return shell(<LoadError pad={pad} error={q.error} retry={() => q.refetch()} />);

  const t = c.team;
  const logo = fid ? flogo(fid) ?? null : null;
  const note = franchiseNote(t);
  const titleNote = fid && trophies.data?.current.some((x) => x.key === "champion") ? currentTitleNote(trophies.data.season) : null;
  const balance = fid && trades.data && !trades.data.building ? tradeHistoryView(trades.data.trades, { mode: DEFAULT_VALUE_MODE, season: "all", noPicks: false }).balances.find((b) => b.owner === fid) : undefined;
  const opts: CardOpts = {
    leagueId, compact, flogo, myFranchiseId, intent, openRival, onTeam, onRival, onSeason, onMeeting,
    onToggleRival: (k) => setOpenRival((cur) => (cur === k ? null : k)),
  };

  const header = (
    <div className={`${pad} pb-4 pt-3`}>
      <div className="flex items-center gap-3">
        <StandingsLogo name={t.name} logo={logo} size={40} />
        <h2 className={`min-w-0 font-display leading-none [overflow-wrap:anywhere] ${compact ? "text-[26px]" : "text-[32px]"}`}>
          {fid && onTeam ? <button type="button" onClick={() => onTeam(fid)} className="text-left hover:underline">{t.name}</button> : t.name}
        </h2>
        <TeamNamesInfo row={t} />
      </div>
      <div className="mt-2 space-y-0.5 text-[13px] text-muted-foreground">
        <p>{franchiseSpanText(t)}</p>
        {note && <p>{note}</p>}
        {titleNote && <p>{titleNote}</p>}
      </div>
      <div className="mt-4">{totals(t)}</div>
      {c.titleSeasons.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {c.titleSeasons.map((y) => (
            <div key={y} className="rounded border border-primary/40 bg-primary/5 px-3 py-2">
              <div className="font-display text-[22px] leading-none tabular-nums">{y}</div>
              <div className="mt-0.5 text-[11px] font-semibold">Champion</div>
            </div>
          ))}
        </div>
      )}
      {fid && (
        <div className="mt-4">
          <ShareCardButton leagueId={leagueId} path={trophyCardPath(leagueId, fid)} label="Share the Card" />
        </div>
      )}
    </div>
  );
  const tradeLine = balance && fid ? (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${pad} py-3`}>
      <span className="text-[13px]">{tradeBalanceText(balance)}</span>
      <SmallButton variant="outline" size="xs" onClick={() => onTrades(fid)}>See Them in Trades</SmallButton>
    </div>
  ) : null;

  if (compact) {
    return (
      <div className="pb-6">
        <div className="px-4 pt-3">{back}</div>
        {header}
        <Section label="Season by Season" />
        {seasonBySeason(c, opts)}
        {fid && <><Section label="Trophies" /><div className="px-4 pb-1 pt-2 text-[13px] font-semibold">This Season</div>{thisSeason(trophies.data, pad)}</>}
        <Section label="Head to Head" />
        {headToHead(c, opts)}
        {tradeLine && <><Section label="Trade Balance" />{tradeLine}</>}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <Card><div className="flex justify-end px-6 pt-4">{back}</div>{header}</Card>
      <Card><CardHead title="Season by Season" />{seasonBySeason(c, opts)}</Card>
      <Card><CardHead title="Head to Head" />{headToHead(c, opts)}</Card>
      {fid && <Card><CardHead title="Trophies" /><div className="px-6 pb-1 pt-3 text-[13px] font-semibold">This Season</div>{thisSeason(trophies.data, pad)}</Card>}
      {tradeLine && <Card><CardHead title="Trade Balance" />{tradeLine}</Card>}
    </div>
  );
}
