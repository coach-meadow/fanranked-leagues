import { siteName } from "../../../../../league-site/identity";
/**
 * A past season's cards. The League tab shows a past season's podium with the season picker in its head, and only that: its See Full Season link opens the season in League History, whose Season Viewer (./LeagueHistoryHub)
 * draws the rest of these cards: the regular-season standings with the bracket and the category totals, the week's
 * matchups with the category strip, and every move. Data comes from the season history the imports keep
 * (hosted_season_history) and the archive; a season played here, or pasted as standings, reads its archive row and
 * its own final matchups. The cards read the season in parts (League History parts, Oct 14 2026:
 * ./historyQueries): the summary, built on the server with the same shared rules (bracket, podium, regular-season
 * lines, seeds), the matchups, and pages of moves.
 */
import { useMemo, useState, type ReactNode } from "react";
import { CHAMPION_RING_COLOR } from "./reigningChampion";
import { bestCategoryValue } from "@shared/hosted/scoringFormats";
import { ChevronRight } from "lucide-react";
import { Avatar, LoadError, Section, Segmented, SeasonBody } from "./AppShell";
import { CardHead, DeskTable, ViewTabs } from "./DesktopShell";
import { CUT_ROW, KeyMark, MY_ROW, useFramePad, useFrameRowPad, useLeagueFrame } from "./leagueFrame";
import { CatBoxes, boxesWidth, ResultDots } from "./CatBoxes";
import { PhoneStandingsList, StandingsLogo } from "./StandingsGrid";
import { catLabel, isPitchCat, orderAllCats } from "./rosterRow";
import { useLeagueScoring } from "./leagueScoring";
import { inputCls } from "./Sheet";
import { useOpenRows, LinesCaret, LinesTable } from "./MatchupLines";
import { PhoneMatchupCard } from "./PhoneMatchupCard";
import { leftSide, categoryTies } from "@shared/hosted/matchupOrder";
import { MovesPager, teamLooks, type MoveFranchise, type MoveModel } from "./MoveCard";
import { MOVES_PER_PAGE, cardIsMine, type MoveCardData, type MovesQuery } from "@shared/hosted/historyMoves";
import { AnalyzeButton, useOpenTradeReport } from "./tradeReportNav";
import type { HistoryStandings, HistoryMatchups, HistoryGame, HistoryStandingRow } from "@shared/hosted/historyShapes";
import type { SeasonSummaryResponse, SummaryLine } from "@shared/hosted/historyParts";
import { pageSlice, type PageSlice } from "@shared/pageSlice";
import { bracketLabelText, bracketNote, winnerUnknownLine, type BracketGame, type BracketJson } from "@shared/hosted/playoffBracket";
import { standingValueText } from "@shared/hosted/archivedSeason";
import { pastDivisionTable } from "@shared/hosted/seasonStandings";
import { currentSeasonLabel, SEASON_SOURCE_NOTE } from "@shared/hosted/seasonView";
import { useSeasonDraft, useSeasonMatchups, useSeasonMoves, useSeasonRosters, useSeasonSummary } from "./historyQueries";
import { PastDraftTable, PastRostersTable } from "./PastSeasonTables";
import { evenStatWidth } from "./leagueStats";
import { SeasonBracket } from "./SeasonFinal";
import type { IntentProps } from "./prefetch";
import { fmtCatValue, historyWeekStage, historyWeekTitle, ordinal } from "./numbers";
import { kThTight } from "@/components/leagues/look/kit";
import { PodiumSkeleton } from "./Skeletons";
import { CommishNotes } from "./CommishDecisions";
import { PLACE_COLUMN, PODIUM_COLUMNS, PODIUM_PHONE_HEAD, placeRows, placeSize, podiumGridPad, podiumNameBox, podiumNameLine, type PodiumPlace } from "./podiumGeometry";
import { FramedPodium, FramedPodiumSkeleton, type PodiumTeam } from "./FramedPodium";
import { OnLattice } from "@/components/DiamondLattice";

// A team with no rank shows nothing beside its record, never "0th".
const rankText = (n: number) => (n ? ordinal(n) : "");
const initialsOf = (name: string) => name.split(" ").map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();

// ── Which season the tab shows ──────────────────────────────────────────────

// useSeasonView lives in ./leagueHooks so the league shells can load this module by tab.
import type { useSeasonView } from "./leagueHooks";
export { useSeasonView, type SeasonChoice } from "./leagueHooks";

/** The picker itself, top right of the tab. Nothing renders while the archive is empty or the season view is undecided. */
export function SeasonPicker({ view, currentSeason, compact = false }: { view: ReturnType<typeof useSeasonView>; currentSeason: number; compact?: boolean }) {
  if (!view.past.length || view.selected == null) return null;
  return (
    <SeasonSelect
      value={String(view.selected)}
      options={[{ value: "current", label: currentSeasonLabel(currentSeason) }, ...view.past.map((s) => ({ value: String(s.season), label: s.label }))]}
      onChange={(v) => view.setSelected(v === "current" ? "current" : Number(v))}
      end={!compact}
    />
  );
}

/** The labelled Season select: the season picker's, and the League History hub's Records control. `options` in order; `value` is the picked option's.
 */
export function SeasonSelect({ value, options, onChange, end = false }: {
  value: string; options: readonly { value: string; label: string }[]; onChange: (value: string) => void;
  /** Right-align the control (the desktop head). */ end?: boolean;
}) {
  // On the navy bar the box is still white: its words take the page's ink, not the bar's.
  const inBar = useLeagueFrame() != null;
  return (
    <label className={`flex items-center gap-2 text-[12px] ${end ? "justify-end" : ""}`}>
      <span className="font-semibold text-muted-foreground">Season</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`h-8 rounded-md border border-border bg-background px-2 text-[13px] font-semibold tabular-nums${inBar ? " text-foreground" : ""}`}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

/** "See full season ›": the podium's link to a past season's Season Viewer, and the Records control's.
 */
export function FullSeasonLink({ onClick, intent }: { onClick: () => void; intent?: IntentProps }) {
  return <button type="button" onClick={onClick} {...intent} className="whitespace-nowrap text-[12px] font-semibold text-primary hover:underline">See Full Season <span aria-hidden>›</span></button>;
}

// ── The two cards ───────────────────────────────────────────────────────────

interface Props { leagueId: string; season: number; myFranchiseId: string | null; flogo: (fid: string) => string | null | undefined; categories: string[]; compact?: boolean; onTeam?: (fid: string) => void }

/** The week's matchups from the archive, the live card's shape: the leader on the left in navy, the category strip
 *  between the scores, the record and rank under each name. With `onWeek` the week is the caller's (the League History
 *  hub keeps it in the link, League History PR 7c): `week` is shown (null, or a week the season lacks, shows the last)
 *  and the stepper asks `onWeek` for the next. Without it the card keeps its own week. */
export function PastMatchups({ leagueId, season, myFranchiseId, flogo, categories, compact = false, week: shownWeek = null, onWeek }: Props & { week?: number | null; onWeek?: (week: number) => void }) {
  const sctx = useLeagueScoring();
  // The record and rank under each name come from the summary; the weeks from the matchups.
  const sq = useSeasonSummary(leagueId, season);
  const mq = useSeasonMatchups(leagueId, season);
  const loading = sq.isLoading || mq.isLoading;
  const m: HistoryMatchups | null = mq.data?.matchups ?? null;
  const st: HistoryStandings | null = sq.data?.standings ?? null;
  const weeks = m?.weeks ?? [];
  const [ownWeek, setOwnWeek] = useState<number | null>(null);
  const week = onWeek ? shownWeek : ownWeek;
  const setWeek = onWeek ?? setOwnWeek;
  const w = weeks.find((x) => x.week === week) ?? weeks[weeks.length - 1] ?? null;
  const idx = w ? weeks.indexOf(w) : -1;
  const pad = compact ? "px-4" : "px-6";
  const rankOf = new Map<string, number>((st?.rows ?? []).map((r) => [r.teamKey, r.rank]));
  const recOf = new Map<string, HistoryStandingRow>((st?.rows ?? []).map((r) => [r.teamKey, r]));
  const cats = orderAllCats((m?.categories?.length ? m.categories : categories).map(String), sctx);
  const useBoxes = m?.format === "h2h_categories" && cats.length > 0;
  // The lines open under a matchup; Expanded opens every matchup's. No Compact / Expanded switch for now; each matchup opens on its own.
  const lines = useOpenRows("compact", myFranchiseId);
  const grid = useBoxes ? `minmax(0,1fr) 36px 56px ${boxesWidth(cats, "desk", sctx)}px 56px 36px minmax(0,1fr) 32px` : "minmax(0,1fr) 36px 56px 20px 56px 36px minmax(0,1fr)";
  const score = (g: HistoryGame, s: "a" | "b") => { const r = g.result; if (r.kind === "bye") return ""; if (r.kind === "h2h_points") return fmtCatValue(s === "a" ? r.a : r.b); return String(s === "a" ? r.wins : r.losses); };
  const side = (t: HistoryGame["a"], right: boolean) => {
    const r = recOf.get(t.teamKey);
    return (
      <div className={`min-w-0 ${right ? "text-right" : "text-left"}`}>
        <div className={`text-[13px] leading-4 [overflow-wrap:anywhere] ${t.franchiseId && t.franchiseId === myFranchiseId ? "font-bold" : "font-medium"} ${right ? "text-secondary" : "text-primary"}`}>{t.name}</div>
        <div className="text-[11px] text-muted-foreground">{r ? `${standingValueText(r, false, fmtCatValue)} · ${rankText(rankOf.get(t.teamKey) ?? 0)}` : t.manager ?? ""}</div>
      </div>
    );
  };
  const num = (g: HistoryGame, s: "a" | "b", left: boolean) => <span className={`font-display ${compact ? "text-[22px]" : "text-[26px]"} leading-none tabular-nums ${left ? "text-secondary" : "text-primary"}`}>{score(g, s)}</span>;
  const weekTitle = w ? historyWeekTitle(w) : "Matchups";
  const stepper = weeks.length > 1 && w ? (
    <span className="inline-flex h-8 items-center rounded-md border border-border"><button type="button" onClick={() => idx > 0 && setWeek(weeks[idx - 1].week)} className="flex h-8 w-7 items-center justify-center" aria-label="Previous week"><ChevronRight className="h-4 w-4 rotate-180" /></button><span className="px-1 text-[12px] font-semibold">Week {w.week}</span><button type="button" onClick={() => idx < weeks.length - 1 && setWeek(weeks[idx + 1].week)} className="flex h-8 w-7 items-center justify-center" aria-label="Next week"><ChevronRight className="h-4 w-4" /></button></span>
  ) : null;
  const head = compact
    ? <><Section label={`${season} ${weekTitle}`} right={stepper} /></>
    : (
      <div className="flex items-center justify-between border-b border-border bg-card px-6 py-2.5">
        <span className="font-display text-[22px] leading-none">{season} Matchups</span>
        <span className="flex items-center gap-3"><span className="text-[11px] text-muted-foreground">{w ? historyWeekStage(w) ?? "Final" : ""}</span>{stepper}</span>
      </div>
    );
  return (
    <>
      {head}
      {loading && <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>Loading {season}.</div>}
      {!loading && !w && <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>No matchups are stored for {season}.</div>}
      <SeasonBody busy={sq.isPlaceholderData || mq.isPlaceholderData}>
      {w?.games.map((g, i) => {
        const mine = !!myFranchiseId && (g.a.franchiseId === myFranchiseId || g.b?.franchiseId === myFranchiseId);
        // The one order rule the live week uses too (shared/hosted/matchupOrder).
        const flip = !!g.b && leftSide(g.result, myFranchiseId, g.a.franchiseId, g.b.franchiseId) === "b";
        const L = flip ? g.b! : g.a, R = flip ? g.a : g.b;
        const ls: "a" | "b" = flip ? "b" : "a", rs: "a" | "b" = flip ? "a" : "b";
        const logo = (t: HistoryGame["a"]) => (t.franchiseId ? flogo(t.franchiseId) : null) ?? null;
        const rowId = `${w.week}-${i}`;
        const canLines = useBoxes && !!R && g.result.kind === "h2h_categories";
        const open = canLines && lines.isOpen(rowId, mine);
        if (compact) {
          // The archived weeks use the live week's phone card, so the
          // off-season and the season read the same.
          const line = (t: HistoryGame["a"]) => { const r = recOf.get(t.teamKey); return r ? `${standingValueText(r, false, fmtCatValue)} · ${rankText(rankOf.get(t.teamKey) ?? 0)}` : t.manager ?? null; };
          return (
            <div key={i} className={`${pad} ${i === 0 ? "pt-3" : "pt-0"} pb-3`}>
              <PhoneMatchupCard
                left={{ name: L.name, line: line(L), logo: logo(L) }}
                right={R ? { name: R.name, line: line(R), logo: logo(R) } : null}
                leftScore={score(g, ls)} rightScore={R ? score(g, rs) : ""}
                status="Final"
                ties={categoryTies(g.result)}
                mine={mine}
                chips={useBoxes && R && g.result.kind === "h2h_categories" ? { result: g.result, categories: cats, flip } : null}
                lines={canLines ? { result: g.result, categories: cats, left: { name: L.name, side: ls }, right: { name: R!.name, side: rs } } : null}
                linesOpen={open}
                onToggleLines={canLines ? () => lines.toggle(rowId, mine) : undefined} />
            </div>
          );
        }
        return (
          <div key={i}>
          <div className={`grid items-center gap-2.5 ${open ? "" : "border-b border-border/70"} ${pad} py-2.5 ${mine ? "bg-primary/[0.08]" : ""}`} style={{ gridTemplateColumns: grid }}>
            {side(L, true)}
            <Avatar text={initialsOf(L.name)} src={logo(L)} size={36} title={L.name} />
            <span className="text-right">{num(g, ls, true)}</span>
            {useBoxes && R ? <span className="flex justify-center"><CatBoxes result={g.result} categories={cats} flip={flip} /></span> : <span className="text-center text-[11px] text-muted-foreground">{R ? "vs" : ""}</span>}
            <span className="text-left">{R ? num(g, rs, false) : null}</span>
            {R ? <Avatar text={initialsOf(R.name)} src={logo(R)} size={36} title={R.name} /> : <span />}
            {R ? side(R, false) : <span className="text-[13px] text-muted-foreground">Bye</span>}
            {useBoxes && (canLines ? <LinesCaret open={open} onClick={() => lines.toggle(rowId, mine)} /> : <span />)}
          </div>
          {open && <div className="border-b border-border/70"><LinesTable result={g.result} categories={cats} left={{ name: L.name, side: ls }} right={{ name: R!.name, side: rs }} /></div>}
          </div>
        );
      })}
      {w && <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>{w.start && w.end ? `${w.start} to ${w.end}. ` : ""}{mq.data?.fromArchive ? `Played on ${siteName()}. Team names as they were at the end of the season.` : "From the league's imported seasons. Team names as they were that year; a team linked to a current franchise carries its logo."}</div>}
      </SeasonBody>
    </>
  );
}

/** Long names step down a size to stay inside two lines. */
const podiumNameSize = (n: string, base: number) => (n.length > 24 ? base - 3 : n.length > 16 ? base - 1.5 : base);
/** Each place's number and badge ring: gold for the champion, a silver ring on
 *  2nd (its muted number already reads as silver), a bronze ring and number on 3rd. The bronze number is large display
 *  text, so it clears 3:1 against the card in light and dark.
 */
const PLACE_LOOK = {
  1: { num: "text-[#c9a227]", ring: `ring-[3px] ${CHAMPION_RING_COLOR}` },
  2: { num: "text-muted-foreground", ring: "ring-[3px] ring-[#b9c2cd]" },
  3: { num: "text-[#b0682e]", ring: "ring-[3px] ring-[#c07a3e]" },
} as const;

/**
 * The off-season podium on the phone League tab: the season header with the
 * picker, then 2nd, 1st and 3rd, each a step smaller than the place above it, the champion raised in the middle with a
 * gold ring and medal, 2nd in a silver ring and 3rd in bronze, over the leagues hero's diamond lattice. Team name (two lines, never cut), manager and regular-season record under each badge (the
 * season's points in a roto or season-points league). The three places are the summary's podium (podiumOf on the
 * server). `onFullSeason` adds a "See full season" link (the League History hub, Oct 14 2026): beside the picker on
 * the desktop, on its own line under the head on the phone.
 */
export function PastPodium({ leagueId, ...rest }: { leagueId: string; season: number; myFranchiseId: string | null; flogo: (fid: string) => string | null | undefined; picker?: ReactNode; /** the desktop League tab: a card head and the larger steps */ desktop?: boolean; onFullSeason?: () => void; fullSeasonIntent?: IntentProps }) {
  const q = useSeasonSummary(leagueId, rest.season);
  return <PodiumView q={q} {...rest} />;
}

/** One season's summary as a part reads it: the data, whether it is still loading, and whether the data on hand is a
 *  previous season's kept on screen while this one loads. */
export interface SummaryRead { data: SeasonSummaryResponse | undefined; isLoading: boolean; isPlaceholderData: boolean }

/** The podium from a summary the caller read. */
export function PodiumView({ q, season, myFranchiseId, flogo, picker, desktop = false, onFullSeason, fullSeasonIntent }: { q: SummaryRead; season: number; myFranchiseId: string | null; flogo: (fid: string) => string | null | undefined; picker?: ReactNode; desktop?: boolean; onFullSeason?: () => void; fullSeasonIntent?: IntentProps }) {
  const pod = useMemo(() => {
    const byKey = new Map((q.data?.standings?.rows ?? []).map((r) => [r.teamKey, r]));
    const at = (k: string | null | undefined) => (k ? byKey.get(k) ?? null : null);
    return { first: at(q.data?.podium.first), second: at(q.data?.podium.second), third: at(q.data?.podium.third) };
  }, [q.data]);
  // The League tab's navy frame draws the podium in one short row.
  const framed = useLeagueFrame() != null && desktop;
  // Oct 14 2026: a roto or season-points season shows each team's points, as its standings do, not a 0-0 record.
  const pointsTable = q.data?.standings?.format === "points";
  const col = (r: HistoryStandingRow | null, place: PodiumPlace) => {
    if (!r) return <div />;
    const z = placeSize(desktop, place);
    const line = podiumNameLine(desktop);
    const me = !!r.franchiseId && r.franchiseId === myFranchiseId;
    return (
      <div className={PLACE_COLUMN} style={{ gridTemplateRows: placeRows(desktop, place) }}>
        <span className={`font-display leading-none ${PLACE_LOOK[place].num}`} style={{ fontSize: z.num }}>{place}</span>
        <span className="relative" style={{ width: z.av, height: z.av }}>
          <span className={`absolute inset-0 rounded-full ${PLACE_LOOK[place].ring}`}><Avatar text={initialsOf(r.name)} src={r.franchiseId ? flogo(r.franchiseId) ?? null : null} size={z.av} title={r.name} /></span>
          {place === 1 && <Medal />}
        </span>
        <span className="flex items-center justify-center px-0.5" style={{ height: podiumNameBox(desktop) }}><span className={`font-bold [overflow-wrap:anywhere] ${me ? "text-primary" : "text-foreground"}`} style={{ fontSize: podiumNameSize(r.name, z.name), lineHeight: `${line}px` }}>{r.name}</span></span>
        <span className="whitespace-nowrap text-[12px] leading-4 text-muted-foreground">{r.manager ?? ""}{me ? " (You)" : ""}</span>
        <span className="whitespace-nowrap text-[12px] font-semibold leading-4 tabular-nums text-foreground/80">{standingValueText(r, pointsTable, (v) => `${fmtCatValue(v)} pts`)}</span>
      </div>
    );
  };
  // Until the season's summary lands, its placeholder holds the podium's place (./Skeletons PodiumSkeleton), on the
  // same lattice. The lattice runs edge to edge under the head; the places sit above it.
  const unknown = q.data?.standings?.winnerUnknown;
  const decisions = <CommishNotes notes={q.data?.notes} className={`${desktop ? "px-6" : "px-4"} py-2`} />;
  const framedTeam = (r: HistoryStandingRow | null): PodiumTeam | null => r && { name: r.name, initials: initialsOf(r.name), logo: r.franchiseId ? flogo(r.franchiseId) ?? null : null, me: !!r.franchiseId && r.franchiseId === myFranchiseId, manager: r.manager ?? null, record: standingValueText(r, pointsTable, (v) => `${fmtCatValue(v)} pts`) };
  const podium = framed && q.isLoading ? <FramedPodiumSkeleton />
    : framed && pod.first ? <SeasonBody busy={q.isPlaceholderData}><FramedPodium teams={[pod.first, pod.second, pod.third].map(framedTeam)} medal={<Medal />} /></SeasonBody>
    : q.isLoading ? <PodiumSkeleton desktop={desktop} /> : unknown && !pod.first ? <div className={`${desktop ? "px-6" : "px-4"} py-4 text-[13px] text-muted-foreground`}>{winnerUnknownLine(season, unknown.finalists)}</div> : pod.first && (
    <OnLattice>
    <SeasonBody busy={q.isPlaceholderData}>
    <div className={`grid items-end ${podiumGridPad(desktop)}`} style={{ gridTemplateColumns: PODIUM_COLUMNS }}>
      {col(pod.second, 2)}{col(pod.first, 1)}{col(pod.third, 3)}
    </div>
    </SeasonBody>
    </OnLattice>
  );
  const fullSeason = onFullSeason ? <FullSeasonLink onClick={onFullSeason} intent={fullSeasonIntent} /> : null;
  if (desktop) return <><CardHead title={`${season} Final`} right={fullSeason ? <span className="flex items-center gap-3">{fullSeason}{picker}</span> : picker} />{podium}{decisions}</>;
  // The phone head holds the title and the picker; the link takes its own line under them, since the three side by
  // side are wider than a phone and would push the picker off the screen.
  return (
    <>
      <div className={PODIUM_PHONE_HEAD}>
        <span className="font-display text-[26px] leading-none">{season} Final</span>
        {picker}
      </div>
      {fullSeason && <div className="flex justify-end px-4">{fullSeason}</div>}
      {podium}
      {decisions}
    </>
  );
}

function Medal() {
  return (
    <svg width="26" height="30" viewBox="0 0 26 30" aria-hidden="true" className="absolute -bottom-1.5 -left-1.5">
      <path d="M7 16 L4 29 L9 26 L13 29 L13 18 Z M19 16 L22 29 L17 26 L13 29 L13 18 Z" fill="#c9a227" />
      <circle cx="13" cy="11" r="10" fill="#e8c547" stroke="#b8921f" strokeWidth="1.5" />
      <circle cx="13" cy="11" r="6" fill="none" stroke="#b8921f" strokeWidth="1.2" />
    </svg>
  );
}

/** One regular-season line of the summary with its standings row. */
type StandingLine = SummaryLine & { row: HistoryStandingRow };

/** The season's final standings and its category totals, the live card's shape. */
export function PastStandings({ leagueId, ...rest }: Props & { page?: boolean }) {
  const q = useSeasonSummary(leagueId, rest.season);
  return <PastStandingsView q={q} {...rest} />;
}

/** The standings from a summary the caller read (the hosted season read, or a synced league's). */
export function PastStandingsView({ q, season, myFranchiseId, flogo, categories, compact = false, onTeam, page = false }: Omit<Props, "leagueId"> & { q: SummaryRead; /** League History's own Standings page on the desktop: one width for every number, where each team finished, a line under the last playoff team, and the bracket drawn as a tree. */ page?: boolean }) {
  const sctx = useLeagueScoring();
  const st: HistoryStandings | null = q.data?.standings ?? null;
  const [view, setView] = useState<string>("season");
  // On the League tab the card reads like the live standings beside it: pictures at full size, places in
  // the display face, and every note behind the "i".
  const framed = useLeagueFrame() != null;
  const listPad = useFrameRowPad(compact ? "px-4" : "px-6");
  const pad = useFramePad(compact ? "px-4" : "px-6");
  const rows: HistoryStandingRow[] = useMemo(() => st?.rows ?? [], [st]);
  // Season-points leagues rank by points; head-to-head points leagues rank by record with points for beside it.
  const points = st?.format === "points";
  const h2hPoints = st?.format === "h2h_points";
  const cats = orderAllCats((st?.categories?.length ? st.categories : categories).map(String), sctx).filter((c) => rows.some((r) => r.stats[c] != null));
  const hasCats = cats.length > 0 && !points;
  // The regular season runs by record; the playoffs are a bracket of their own, with each team's
  // playoff record beside its regular-season line.
  const bracket: BracketJson | null = q.data?.bracket ?? null;
  // The regular season best first, each team with its percentage, games back, moves, weeks and seed (the summary's
  // lines, pastStandingLines and standingSeed on the server), each joined to its standings row.
  const lines: StandingLine[] = useMemo(() => {
    const byKey = new Map(rows.map((r) => [r.teamKey, r]));
    return (q.data?.lines ?? []).flatMap((l) => { const row = byKey.get(l.teamKey); return row ? [{ ...l, row }] : []; });
  }, [q.data, rows]);
  const season_rows = useMemo(() => lines.map((l) => l.row), [lines]);
  // A league opens on last season until its own starts, so a past table reads by division as the live one does.
  const divisionOrder = q.data?.divisionOrder;
  const divs = useMemo(() => pastDivisionTable(lines, st?.format, divisionOrder), [lines, st?.format, divisionOrder]);
  const tabs = [{ key: "season", label: "Regular Season" }, ...(bracket ? [{ key: "playoffs", label: "Playoffs" }] : []), ...(hasCats ? [{ key: "cats", label: "Categories" }] : [])];
  const mine = (r: { franchiseId: string | null }) => !!r.franchiseId && r.franchiseId === myFranchiseId;
  const best = (c: string) => bestCategoryValue(c.toUpperCase(), rows.map((r) => r.stats[c]), sctx);
  const title = `${season} Standings`;
  const teamCell = (r: HistoryStandingRow, size = 40) => {
    if (framed) {
      const face = <span className="flex items-center gap-2.5"><Avatar text={initialsOf(r.name)} src={r.franchiseId ? flogo(r.franchiseId) ?? null : null} size={size} {...(page ? { textSize: 11, muted: !r.franchiseId } : {})} title={r.name} teamId={r.franchiseId ?? undefined} /><span className="leading-tight"><span className={`font-semibold ${r.franchiseId ? "text-primary" : ""}`}>{r.name}</span>{r.manager && <span className="block pt-0.5 text-[12px] font-normal text-muted-foreground">{r.manager}</span>}</span></span>;
      return r.franchiseId && onTeam ? <button type="button" onClick={() => onTeam(r.franchiseId!)} className="text-left">{face}</button> : face;
    }
    const inner = <span className="flex items-center gap-2"><StandingsLogo name={r.name} logo={r.franchiseId ? flogo(r.franchiseId) ?? null : null} size={24} /><span className="block min-w-0"><span className={`block text-[13px] leading-[1.15] ${mine(r) ? "font-bold text-primary" : "font-semibold"}`}>{r.name}{mine(r) && <span className="ml-1.5 text-[11px] font-bold text-primary">You</span>}</span>{r.manager && <span className="block text-[11px] text-muted-foreground">{r.manager}</span>}</span></span>;
    return r.franchiseId && onTeam ? <button type="button" onClick={() => onTeam(r.franchiseId!)} className="text-left">{inner}</button> : inner;
  };
  // Moves (the season's adds, drops, claims and trades) take the Playoffs column; the bracket has its
  // own tab. No FAAB or waiver column: that is the league's budget or claim order today, which says
  // nothing about a finished season; the live standings keep it.
  // A season with no moves stored (played here, or pasted as standings) shows no count rather than a row of zeros.
  const movesCell = (l: StandingLine) => <span className="tabular-nums">{l.moves ?? "-"}</span>;
  // How the season was ranked (a roto or points season by its points, a head-to-head one by record) and where it came
  // from.
  // The summary's h2h (seasonShowsMatchups) already skips the format guessed for archive and pasted lines.
  const byPoints = q.data?.h2h === false;
  const footerLine = `${byPoints ? "Final standings by points." : "Regular season by record."} ${bracket ? `${bracket.teams} teams made the playoffs; ` : ""}${st?.champion ? `champion ${st.champion}` : ""}${st?.runnerUp ? `, runner-up ${st.runnerUp}` : ""}. Moves are the season's adds, drops, claims and trades. ${q.data?.source ? SEASON_SOURCE_NOTE[q.data.source] : q.data?.fromArchive.includes("standings") ? `Played on ${siteName()}.` : "From the league's imported seasons."}`;
  const placeOf = (l: StandingLine) => divs?.place.get(l.row.teamKey) ?? 0;
  const phoneRow = (l: StandingLine, rank: number) => { const r = l.row; return {
    key: r.teamKey, rank, name: r.name, me: mine(r), logo: r.franchiseId ? flogo(r.franchiseId) ?? null : null,
    dots: !points && l.results.length ? <ResultDots seq={l.results} size={8} /> : null,
    band: [...(points ? [] : [l.pct, l.gb]), movesCell(l)],
    value: standingValueText(r, points, fmtCatValue),
    onClick: r.franchiseId && onTeam ? () => onTeam(r.franchiseId!) : undefined,
  }; };
  // The green rule under the last seed, where the playoff teams are the top of the table (League tab, Dec 24 2026).
  const seeded = lines.filter((l) => l.seed != null).length;
  const cut = framed && !divs && seeded > 0 && lines.slice(0, seeded).every((l) => l.seed != null) ? seeded : 0;
  const finals = page ? q.data?.finalPlaces : undefined;
  const finish = (k: string) => { const n = finals?.[k]; return n == null ? "-" : <span className={n <= 3 ? "font-bold text-primary" : ""}>{ordinal(n)}</span>; };
  const statCols: { key: string; label: string; sep?: boolean; text: (l: StandingLine) => string }[] = [
    { key: "rec", label: points ? "Points" : "Record", sep: true, text: (l) => standingValueText(l.row, points, fmtCatValue) }, ...(h2hPoints ? [{ key: "pf", label: "PF", text: (l: StandingLine) => fmtCatValue(l.row.pointsFor) }] : []),
    { key: "pct", label: "Pct", text: (l) => l.pct }, { key: "gb", label: "GB", text: (l) => l.gb }, { key: "seed", label: "Seed", text: () => "" }, { key: "moves", label: "Moves", sep: true, text: () => "" }, ...(finals ? [{ key: "final", label: "Final", text: () => "" }] : []),
  ];
  const statWidth = page ? `${evenStatWidth(statCols.map((c) => c.label), lines.map((l) => statCols.map((c) => c.text(l))), { headPx: 12, pad: 24 })}px` : undefined;
  const deskRow = (l: StandingLine, rank: number) => { const r = l.row; return { key: r.teamKey, className: framed ? `${mine(r) ? MY_ROW : ""} ${rank === cut ? CUT_ROW : ""}` : mine(r) ? "bg-primary/[0.08]" : undefined, cells: { n: framed ? <span className="font-display text-[20px] leading-none text-primary">{rank}</span> : <span className="text-muted-foreground">{rank}</span>, team: teamCell(r, page ? 32 : framed ? 30 : divs ? 32 : 40), final: finish(r.teamKey), rec: <b>{standingValueText(r, points, fmtCatValue)}</b>, pf: <span className="tabular-nums text-muted-foreground">{fmtCatValue(r.pointsFor)}</span>, pct: <span className="tabular-nums">{l.pct}</span>, gb: <span className={`tabular-nums ${page ? "" : "text-muted-foreground"}`}>{l.gb}</span>, seed: <span className={`tabular-nums ${page ? "" : "text-muted-foreground"}`}>{l.seed ?? "-"}</span>, moves: movesCell(l) } }; };
  const body = view === "cats" && hasCats ? (
    <TotalsTable rows={season_rows} cats={cats} best={best} mine={mine} pad={pad} teamCell={(r) => teamCell(r, 24)} even={page} />
  ) : view === "playoffs" && bracket ? (
    page ? <SeasonBracket bracket={bracket} myFranchiseId={myFranchiseId} flogo={flogo} onTeam={onTeam} /> : <PastBracket bracket={bracket} format={st?.format} myFranchiseId={myFranchiseId} compact={compact} />
  ) : view === "season" ? (
    compact ? (
      // The same phone standings as the live season.
      <PhoneStandingsList pad={listPad} band={[...(points ? [] : ["Pct", "GB"]), "Moves"]} valueLabel={points ? "Points" : "Record"}
        {...(divs ? { groups: divs.groups.map((g) => ({ label: g.label, rows: g.lines.map((l) => phoneRow(l, placeOf(l))) })) } : { rows: lines.map((l, i) => phoneRow(l, i + 1)) })}
        note={framed ? undefined : <>{divs ? `${divs.note} ` : ""}{footerLine} Dots under the record are the last five regular-season weeks.<CommishNotes notes={q.data?.notes} /></>} />
    ) : (
      <DeskTable cols={[{ key: "n", label: "#", align: framed ? "l" : "r", width: framed ? "44px" : "40px" }, { key: "team", label: "Team" }, ...statCols.map((c) => ({ key: c.key, label: c.label, align: "r" as const, sep: !!c.sep && !framed, width: statWidth }))]}
        {...(divs ? { sections: divs.groups.map((g) => ({ label: g.label, rows: g.lines.map((l) => deskRow(l, placeOf(l))) })) } : { rows: lines.map((l, i) => deskRow(l, i + 1)) })}
        footer={framed ? undefined : <>{divs && <span className="mb-1 block">{divs.note}</span>}{footerLine}<CommishNotes notes={q.data?.notes} /></>} />
    )
  ) : null;
  const info = view === "cats" ? <span>Season totals in each category; the leader in each column is marked.</span>
    : view === "playoffs" && bracket ? <span>{bracketNote(bracket, st?.format)}</span>
    : <>{divs && <span>{divs.note}</span>}{cut > 0 && <KeyMark className="h-0.5 w-[18px] bg-primary">Playoff Line, {cut} Teams</KeyMark>}<span>{footerLine}</span>{finals && <span>Final is where each team finished, playoffs counted.</span>}{compact && !points && <span>Dots are the last five regular-season weeks.</span>}<CommishNotes notes={q.data?.notes} /></>;
  return (
    <>
      {framed ? (
        <CardHead title={title} info={rows.length > 0 ? info : undefined} right={tabs.length > 1 ? <ViewTabs items={tabs} active={view} onChange={setView} /> : undefined} />
      ) : compact ? (
        <>
          <Section label={title} />
          {tabs.length > 1 && <div className={`${pad} pb-1 pt-2`}><select value={view} onChange={(e) => setView(e.target.value)} className={`${inputCls} h-8 w-auto text-[12px]`}>{tabs.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select></div>}
        </>
      ) : (
        <CardHead title={title} right={<ViewTabs items={tabs} active={view} onChange={setView} />} />
      )}
      {q.isLoading ? <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>Loading {season}.</div> : rows.length === 0 ? <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>No standings are stored for {season}.</div> : <SeasonBody busy={q.isPlaceholderData}>{body}</SeasonBody>}
    </>
  );
}

/** The bracket: a column per round on the desktop (Quarterfinals, Semifinals, Final), the rounds stacked on the
 *  phone. Each game is the two teams with seed, score and the winner marked; a bye and the consolation games sit
 *  under the round they belong to. The bracket is the season summary's (buildBracket on the server); `format` is the
 *  season's stored scoring, which says what the scores are. */
export function PastBracket({ bracket, format, myFranchiseId, compact }: { bracket: BracketJson; format: string | null | undefined; myFranchiseId: string | null; compact: boolean }) {
  const framed = useLeagueFrame() != null;
  const pad = useFramePad(compact ? "px-4" : "px-6");
  const team = (t: BracketGame["a"], tie: boolean) => (
    <div className={`flex items-center gap-2 px-2.5 py-1.5 ${t.won ? "bg-primary/[0.08]" : ""}`}>
      <span className="w-5 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{t.seed ?? ""}</span>
      <span className={`min-w-0 flex-1 text-[13px] leading-[1.15] [overflow-wrap:anywhere] ${t.won ? "font-bold" : ""} ${t.franchiseId && t.franchiseId === myFranchiseId ? "text-primary" : ""}`}>{t.name}</span>
      <span className={`shrink-0 font-display text-[20px] leading-none tabular-nums ${t.won ? "text-primary" : tie ? "" : "text-muted-foreground"}`}>{t.score}</span>
    </div>
  );
  const game = (g: BracketGame, key: string) => (
    <div key={key} className="rounded-md border border-border bg-background">
      {g.label && <div className="border-b border-border/70 px-2.5 py-1 text-[11px] font-bold text-muted-foreground">{bracketLabelText(g.label)}{g.week ? ` · Week ${g.week}` : ""}</div>}
      {team(g.a, g.tie)}
      <div className="border-t border-border/70" />
      {team(g.b, g.tie)}
    </div>
  );
  const round = (r: BracketJson["rounds"][number]) => (
    <div key={r.label} className={compact ? "" : "min-w-[220px] flex-1"}>
      <div className="mb-1.5 text-[12px] font-bold text-muted-foreground">{r.label}<span className="ml-1.5 font-semibold">{r.weeks.length > 1 ? `Weeks ${r.weeks[0]} to ${r.weeks[r.weeks.length - 1]}` : `Week ${r.weeks[0]}`}</span></div>
      <div className="flex flex-col gap-2">
        {r.games.map((g, i) => game(g, `${r.label}-${i}`))}
        {r.byes.map((b) => <div key={b.teamKey} className="rounded-md border border-dashed border-border px-2.5 py-1.5 text-[12px] text-muted-foreground"><span className="mr-2 tabular-nums">{b.seed ?? ""}</span>{b.name}<span className="ml-1.5">Bye</span></div>)}
        {r.games.length === 0 && r.byes.length === 0 && <div className="text-[12px] text-muted-foreground">No bracket games this round.</div>}
      </div>
      {r.consolation.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-[11px] font-semibold text-muted-foreground">Consolation ({r.consolation.length})</summary>
          <div className="mt-1.5 flex flex-col gap-2">{r.consolation.map((g, i) => game(g, `${r.label}-c${i}`))}</div>
        </details>
      )}
    </div>
  );
  const champ = bracket.champion ? bracket.rounds[bracket.rounds.length - 1]?.games.flatMap((g) => [g.a, g.b]).find((t) => t.teamKey === bracket.champion) : null;
  return (
    <div className={`${pad} py-3`}>
      {champ && <div className="mb-3 text-[13px]"><span className="font-display text-[18px] leading-none">{champ.name}</span><span className="ml-2 text-muted-foreground">won the title{bracket.runnerUp ? ` over ${bracket.rounds[bracket.rounds.length - 1]?.games.flatMap((g) => [g.a, g.b]).find((t) => t.teamKey === bracket.runnerUp)?.name ?? "the runner-up"}` : ""}.</span></div>}
      <div className={compact ? "flex flex-col gap-4" : "flex gap-4 overflow-x-auto"}>{bracket.rounds.map(round)}</div>
      {!framed && <div className="pt-3 text-[11px] text-muted-foreground">{bracketNote(bracket, format)}</div>}
    </div>
  );
}

const TD = "border-b border-border/70 px-2 py-2 text-[13px]";

function TotalsTable({ rows, cats, best, mine, pad, teamCell, even = false }: { /** One width for every category. */ even?: boolean; rows: HistoryStandingRow[]; cats: string[]; best: (c: string) => number | null; mine: (r: HistoryStandingRow) => boolean; pad: string; teamCell: (r: HistoryStandingRow) => ReactNode }) {
  const sctx = useLeagueScoring();
  const framed = useLeagueFrame() != null;
  const hit = cats.filter((c) => !isPitchCat(c, sctx)), pit = cats.filter((c) => isPitchCat(c, sctx));
  const width = even ? evenStatWidth(cats.map((c) => catLabel(c, sctx)), rows.map((r) => cats.map((c) => fmtCatValue(r.stats[c], c))), { pad: 16, min: 40 }) : undefined;
  const th = width ? { style: { width, minWidth: width } } : {};
  const cell = (r: HistoryStandingRow, c: string) => { const v = r.stats[c]; const top = v != null && v === best(c); return <td key={c} className={`${TD} whitespace-nowrap text-right tabular-nums ${top ? "font-bold text-primary" : ""}`}>{fmtCatValue(v, c)}</td>; };
  return (
    <div className="overflow-x-auto">
      <table className={`min-w-full border-collapse${even ? " [&_td:last-child]:pr-5 [&_tr:last-child>th:last-child]:pr-5" : ""}`}>
        <thead>
          {(hit.length > 0 && pit.length > 0) && <tr><th className={`${kThTight} ${pad.replace("px-", "pl-")}`} /><th className={`${kThTight} text-left`} colSpan={hit.length}>Hitting</th><th className={`${kThTight} text-left`} colSpan={pit.length}>Pitching</th></tr>}
          <tr><th className={`${kThTight} ${pad.replace("px-", "pl-")} text-left`}>Team</th>{[...hit, ...pit].map((c) => <th key={c} {...th} className={`${kThTight} text-right`}>{catLabel(c, sctx)}</th>)}</tr>
        </thead>
        <tbody>{rows.map((r) => <tr key={r.teamKey} className={mine(r) ? "bg-primary/[0.08]" : ""}><td className={`${TD} ${pad.replace("px-", "pl-")} whitespace-nowrap`}>{teamCell(r)}</td>{[...hit, ...pit].map((c) => cell(r, c))}</tr>)}</tbody>
      </table>
      {!framed && <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>Season totals in each category; the leader in each column is marked.</div>}
    </div>
  );
}

// ── The season's moves ──────────────────────────────────────────────────────

/** A past season's move cards as the ledger draws them: whose they are, and Analyze on a trade that went through when
 *  the shell opens reports. The cards and whose they are come from shared/hosted/historyMoves; only the report button
 *  is drawn here. */
function useMoveModels(cards: readonly MoveCardData[] | undefined, myFranchiseId: string | null): MoveModel[] {
  // Trade history: every imported trade that went through opens its report.
  const canReport = !!useOpenTradeReport();
  return useMemo(() => (cards ?? []).map((c) => ({ ...c, mine: cardIsMine(c, myFranchiseId), actions: canReport && c.tradeId ? <AnalyzeButton tradeId={c.tradeId} /> : undefined })), [cards, myFranchiseId, canReport]);
}

const FIRST_MOVES_PAGE: MovesQuery = { filter: "all", team: null, page: 1 };
const NO_MOVES_PAGE: PageSlice = pageSlice(0, 1, MOVES_PER_PAGE);

/** Every move of an archived season, 25 a page, by type and by team, a page read at a time. The filter, team and page
 *  start over when the season changes. While the next page (or season) loads, the last one stays on screen dimmed and
 *  marked busy, as the other past-season cards do (SeasonBody). */
export function PastMovesPage({ leagueId, season, myFranchiseId, franchises = [], compact = false }: { leagueId: string; season: number; myFranchiseId: string | null; franchises?: MoveFranchise[]; compact?: boolean }) {
  const [state, setState] = useState<{ season: number; q: MovesQuery }>({ season, q: FIRST_MOVES_PAGE });
  const mq = state.season === season ? state.q : FIRST_MOVES_PAGE;
  const set = (patch: Partial<MovesQuery>) => setState({ season, q: { ...mq, ...patch } });
  const q = useSeasonMoves(leagueId, season, mq);
  const look = useMemo(() => teamLooks(franchises), [franchises]);
  const items = useMoveModels(q.data?.items, myFranchiseId);
  return (
    <MovesPager items={items} teams={q.data?.teams ?? []} page={q.data?.page ?? NO_MOVES_PAGE} stored={q.data?.stored ?? 0} filter={mq.filter} team={mq.team}
      onFilter={(filter) => set({ filter, page: 1 })} onTeam={(team) => set({ team, page: 1 })} onPage={(page) => set({ page })}
      look={look} compact={compact} loading={q.isLoading} busy={q.isPlaceholderData} empty={`No moves are stored for ${season}.`} note={`From the league's imported seasons.`} />
  );
}

// ── The season's draft and closing rosters ──────────────────────────────────

/** The viewer's own rows in the draft and the roster select: bold, in the primary color. */
const mineRule = (myFranchiseId: string | null) => (fid: string | null | undefined) => (fid && fid === myFranchiseId ? "font-bold text-primary" : "");

type ShowPicks = "all" | "mine";
const PICK_FILTERS: { key: ShowPicks; label: string }[] = [{ key: "all", label: "All Picks" }, { key: "mine", label: "My Picks" }];

interface PartProps { leagueId: string; season: number; myFranchiseId: string | null; compact?: boolean }

/** A past season's draft, every pick in order (League History PR 7b, Oct 14 2026). A viewer with a pick that season can
 *  show their picks alone; the choice starts over when the season changes. */
export function PastDraft({ leagueId, season, myFranchiseId, compact = false, onOpen }: PartProps & { /** Opens this draft in the hub's Drafts view. */ onOpen?: () => void }) {
  const q = useSeasonDraft(leagueId, season);
  const [state, setState] = useState<{ season: number; show: ShowPicks }>({ season, show: "all" });
  const show = state.season === season ? state.show : "all";
  const pick = (k: ShowPicks) => setState({ season, show: k });
  const pad = compact ? "px-4" : "px-6";
  const draft = q.data?.draft ?? null;
  const hasMine = !!myFranchiseId && !!draft?.picks.some((p) => p.franchiseId === myFranchiseId);
  const title = `${season} Draft`;
  const open = onOpen && draft?.picks.length ? <button type="button" onClick={onOpen} className="text-[13px] font-semibold text-primary hover:underline">Open in Drafts</button> : undefined;
  const head = compact
    ? <><Section label={title} right={open} />{hasMine && <Segmented className="mx-4 mt-2" items={PICK_FILTERS} value={show} onChange={pick} />}</>
    : <CardHead title={title} right={hasMine || open ? <span className="flex items-center gap-3">{hasMine && <ViewTabs items={PICK_FILTERS} active={show} onChange={pick} />}{open}</span> : undefined} />;
  return (
    <>
      {head}
      {q.isLoading ? <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>Loading {season}.</div>
        : q.isError ? <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />
        : !draft?.picks.length ? <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>No draft is stored for {season}.</div>
        : (
          <SeasonBody busy={q.isPlaceholderData}>
            <div className={`${pad} py-3`}><PastDraftTable data={draft} mine={mineRule(myFranchiseId)} onlyFranchiseId={show === "mine" ? myFranchiseId : null} /></div>
          </SeasonBody>
        )}
    </>
  );
}

/** A past season's closing rosters, one team at a time, opening on the viewer's (League History PR 7b, Oct 14 2026). */
export function PastRosters({ leagueId, season, myFranchiseId, compact = false }: PartProps) {
  const q = useSeasonRosters(leagueId, season);
  const pad = compact ? "px-4" : "px-6";
  const rosters = q.data?.rosters ?? null;
  const title = `${season} Closing Rosters`;
  return (
    <>
      {compact ? <Section label={title} /> : <CardHead title={title} />}
      {q.isLoading ? <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>Loading {season}.</div>
        : q.isError ? <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />
        : !rosters?.teams.length ? <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>No closing rosters are stored for {season}.</div>
        : (
          <SeasonBody busy={q.isPlaceholderData}>
            <div className={`${pad} py-3`}><PastRostersTable data={rosters} mine={mineRule(myFranchiseId)} myFranchiseId={myFranchiseId} /></div>
          </SeasonBody>
        )}
    </>
  );
}
