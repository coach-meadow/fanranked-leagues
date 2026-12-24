/**
 * The League History hub's Teams view on the phone (League History PR 9c; the desktop's is ./teamsDesk and
 * ./franchiseDesk): All-Time Standings, one row per manager over every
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
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Section, EmptyState, LoadError, SmallButton } from "./AppShell";
import { CardRowsSkeleton } from "./Skeletons";
import { StandingsLogo } from "./StandingsGrid";
import { ShareCardButton } from "./InviteSheet";
import { fmtPts, RECORD_LEGEND } from "./numbers";
import { COLUMNS, TeamNamesInfo, TOTALS, cellText, type TradeRead, type TrophyRead } from "./franchiseParts";
import { buildingQuery } from "./buildingQuery";
import { useHistoryTeam, useHistoryTeams } from "./historyQueries";
import { historyTeamKey, tradeHistoryKey, trophiesKey, trophyCardPath, useIntent, type IntentProps } from "./prefetch";
import { errStatus } from "@/lib/errMsg";
import { KTable, PanelFoot, Th, TeamTd, Td, Tr } from "@/components/leagues/look/kit";
import {
  DEFAULT_FRANCHISE_SORT, SEASON_AWARD_CHIP, currentTitleNote, franchiseCoverageText, franchiseNote, franchiseSortDir, franchiseSpanText,
  headToHeadNote, meetingText, pinFranchise, seasonFinishText, sortFranchises, wltText,
  type FranchiseCardResponse, type FranchiseRow, type FranchiseSeasonLine, type FranchiseSort, type FranchiseSortKey, type RivalLine,
} from "@shared/hosted/franchiseHistory";
import { SEASON_SOURCE_LABEL } from "@shared/hosted/seasonView";
import { DEFAULT_VALUE_MODE, tradeBalanceText, tradeHistoryView } from "@shared/hosted/tradeHistoryWalk";
import type { PairMeeting } from "@shared/hosted/recordBook";

type Flogo = (fid: string) => string | null | undefined;

interface TableOpts {
  myFranchiseId: string | null; flogo: Flogo;
  sort: FranchiseSort; onSort: (key: FranchiseSortKey) => void; former: boolean;
  onTeam?: (fid: string) => void;
  /** The History chevron that opens a manager's Franchise Card, with the prefetch it starts. */
  card: { open: (key: string) => void; intent: (key: string) => IntentProps };
}

/** One standings table: the current managers, or the managers who left (plain names, with the seasons they played). */
function standingsTable(rows: readonly FranchiseRow[], o: TableOpts) {
  const head = (key: FranchiseSortKey) => ({ sorted: o.sort.key === key ? o.sort.dir : null, onSort: () => o.onSort(key) });
  return (
    <KTable minWidth={720}>
      <thead>
        <tr>
          <Th align="l" sticky {...head("manager")}>Manager</Th>
          {COLUMNS.map((c) => <Th key={c.key} {...head(c.key)}>{c.label}</Th>)}
          <Th><span className="sr-only">History</span></Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const mine = r.franchiseId != null && r.franchiseId === o.myFranchiseId;
          const logo = r.franchiseId ? o.flogo(r.franchiseId) ?? null : null;
          const name = r.franchiseId && o.onTeam && !o.former
            ? <button type="button" onClick={() => o.onTeam?.(r.franchiseId!)} className="whitespace-nowrap text-left hover:underline">{r.name}</button>
            : <span className="whitespace-nowrap">{r.name}</span>;
          return (
            <Tr key={r.key} mine={mine}>
              <TeamTd sticky mine={mine}>
                <span className="flex items-center gap-2 py-1">
                  <StandingsLogo name={r.name} logo={logo} size={24} />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1">{name}<TeamNamesInfo row={r} /></span>
                    {o.former && <span className="block text-[11px] font-normal text-muted-foreground">{franchiseSpanText(r)}</span>}
                  </span>
                </span>
              </TeamTd>
              {COLUMNS.map((c) => <Td key={c.key} sorted={o.sort.key === c.key}>{cellText(r, c.key)}</Td>)}
              <Td className="w-10">
                <button type="button" aria-label={`History for ${r.name}`} {...o.card.intent(r.key)} onClick={() => o.card.open(r.key)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </button>
              </Td>
            </Tr>
          );
        })}
      </tbody>
    </KTable>
  );
}

/**
 * All-Time Standings on the phone (./teamsDesk draws the desktop's): every current manager, sortable by each column (the
 * sort is the viewer's own, not in the link), the viewer's row first, then Former Managers, then what the totals count.
 * `foot` closes it (the hub's way to the Record Book).
 */
export function AllTimeStandings({ leagueId, myFranchiseId, flogo, onTeam, onCard, foot }: {
  leagueId: string; myFranchiseId: string | null; flogo: Flogo; onTeam?: (fid: string) => void; onCard: (key: string) => void; foot?: ReactNode;
}) {
  const q = useHistoryTeams(leagueId);
  const intent = useIntent();
  const [sort, setSort] = useState<FranchiseSort>(DEFAULT_FRANCHISE_SORT);
  const wrap = (body: ReactNode) => <><Section label="All-Time Standings" />{body}</>;
  const d = q.data;
  if (q.isLoading) return wrap(<CardRowsSkeleton pad="px-4" rows={6} label="Loading the league's teams" />);
  if (!d) return wrap(<LoadError pad="px-4" error={q.error} retry={() => q.refetch()} />);
  if (!d.on || !d.coverage.seasons) return wrap(<><EmptyState title="No Seasons Yet" line="Teams fill in once a season is in the books." />{foot}</>);

  const opts: TableOpts = {
    myFranchiseId, flogo, sort, former: false, onTeam,
    card: { open: onCard, intent: (k) => intent(historyTeamKey(leagueId, k)) },
    onSort: (key) => setSort((s) => ({ key, dir: s.key === key ? (s.dir === "asc" ? "desc" : "asc") : franchiseSortDir(key) })),
  };
  const former = sortFranchises(d.former, sort);
  const coverage = franchiseCoverageText(d.coverage);
  return wrap(
    <>
      {standingsTable(pinFranchise(sortFranchises(d.teams, sort), myFranchiseId), opts)}
      {former.length > 0 && <><Section label="Former Managers" />{standingsTable(former, { ...opts, former: true })}</>}
      <PanelFoot>{coverage && <span>{coverage}</span>}<span>{RECORD_LEGEND}</span></PanelFoot>
      {foot}
    </>,
  );
}

// ── The Franchise Card ──────────────────────────────────────────────────────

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
  leagueId: string; flogo: Flogo; myFranchiseId: string | null; intent: (key: string) => IntentProps; openRival: string | null;
  onTeam?: (fid: string) => void; onRival: (key: string) => void; onSeason: (season: number) => void; onMeeting: (season: number, week: number) => void;
  onToggleRival: (key: string) => void;
}

/** Season by Season, in stacked rows; each year that opens in the Season Viewer is a
 *  button, beside the team the manager ran that season. */
function seasonBySeason(c: FranchiseCardResponse, o: CardOpts) {
  const year = (l: FranchiseSeasonLine) => (l.opens
    ? <button type="button" onClick={() => o.onSeason(l.season)} className="font-display text-[22px] leading-none tabular-nums text-primary hover:underline">{l.season}</button>
    : <span className="font-display text-[22px] leading-none tabular-nums">{l.season}</span>);
  const teamThen = (l: FranchiseSeasonLine) => <span className="whitespace-nowrap font-semibold">{l.name}</span>;
  const record = (l: FranchiseSeasonLine) => (l.record ? wltText(l.record) : l.line ?? "-");
  if (!c.seasons.length) return <div className="px-4 py-3 text-[13px] text-muted-foreground">No seasons in the books yet.</div>;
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

/** Head to Head: every rival, best record first. A current rival's name opens the Team tab; the
 *  chevron opens the rival's card; Games opens the meetings in place.
 */
function headToHead(c: FranchiseCardResponse, o: CardOpts) {
  if (!c.rivals.length) return <div className="px-4 py-3 text-[13px] text-muted-foreground">No stored games against another team yet.</div>;
  const note = headToHeadNote(c.noGames);
  return (
    <>
      <KTable minWidth={560}>
        <thead><tr>
          <Th align="l" sticky>Rival</Th><Th>Record</Th><Th>Win Pct</Th><Th>Playoffs</Th><Th align="l">Last Meeting</Th><Th>Games</Th>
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
                <TeamTd sticky mine={r.franchiseId != null && r.franchiseId === o.myFranchiseId}>{name}</TeamTd>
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
function thisSeason(t: TrophyRead | undefined) {
  if (!t) return null;
  if (!t.current.length && !t.weekly.length) return <div className="px-4 py-3 text-[13px] text-muted-foreground">Nothing yet. Awards land as the season goes.</div>;
  return (
    <div>
      {t.current.map((x) => <div key={x.key} className="border-b border-border/60 px-4 py-1.5 text-[13px]">{x.label}</div>)}
      {t.weekly.map((w) => <div key={w.week} className="flex items-baseline justify-between gap-3 border-b border-border/60 px-4 py-1.5 text-[13px]"><span>{w.label}</span>{w.score != null && <span className="text-[11px] tabular-nums text-muted-foreground">{fmtPts(w.score)}</span>}</div>)}
    </div>
  );
}

/**
 * One manager's card on the phone (./franchiseDesk draws the desktop's): it replaces the list, and a back control
 * returns to it. A current manager's name opens the Team tab; a year opens the Season Viewer; a meeting opens that
 * season's Matchups; a rival's chevron opens the rival's card; See them in Trades opens Trades filtered to the team.
 * Trophies, Share and Trade Balance show for a current manager only (the trophy case and the trade history key by
 * franchise id).
 */
export function FranchiseCard({ leagueId, teamKey, myFranchiseId, flogo, onTeam, onBack, onRival, onSeason, onMeeting, onTrades }: {
  leagueId: string; teamKey: string; myFranchiseId: string | null; flogo: Flogo;
  onTeam?: (fid: string) => void; onBack: () => void; onRival: (key: string) => void;
  onSeason: (season: number) => void; onMeeting: (season: number, week: number) => void; onTrades: (fid: string) => void;
}) {
  const q = useHistoryTeam(leagueId, teamKey);
  const fid = q.data?.team.franchiseId ?? null;
  const trophies = useQuery<TrophyRead>({ queryKey: [trophiesKey(leagueId, fid ?? "")], enabled: fid != null, staleTime: 300_000 });
  const trades = useQuery<TradeRead>({ queryKey: [tradeHistoryKey(leagueId)], enabled: fid != null, ...buildingQuery });
  const [openRival, setOpenRival] = useState<string | null>(null);
  const intent = useIntent();
  const pad = "px-4";
  const back = <button type="button" onClick={onBack} className="text-[13px] font-semibold text-primary">‹ All Managers</button>;
  const shell = (body: ReactNode) => <div className="pb-6"><div className="px-4 pt-3">{back}</div>{body}</div>;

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
    leagueId, flogo, myFranchiseId, intent, openRival, onTeam, onRival, onSeason, onMeeting,
    onToggleRival: (k) => setOpenRival((cur) => (cur === k ? null : k)),
  };

  const header = (
    <div className="px-4 pb-4 pt-3">
      <div className="flex items-center gap-3">
        <StandingsLogo name={t.name} logo={logo} size={40} />
        <h2 className="min-w-0 font-display text-[26px] leading-none [overflow-wrap:anywhere]">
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
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <span className="text-[13px]">{tradeBalanceText(balance)}</span>
      <SmallButton variant="outline" size="xs" onClick={() => onTrades(fid)}>See Them in Trades</SmallButton>
    </div>
  ) : null;

  return (
    <div className="pb-6">
      <div className="px-4 pt-3">{back}</div>
      {header}
      <Section label="Season by Season" />
      {seasonBySeason(c, opts)}
      {fid && <><Section label="Trophies" /><div className="px-4 pb-1 pt-2 text-[13px] font-semibold">This Season</div>{thisSeason(trophies.data)}</>}
      <Section label="Head to Head" />
      {headToHead(c, opts)}
      {tradeLine && <><Section label="Trade Balance" />{tradeLine}</>}
    </div>
  );
}
