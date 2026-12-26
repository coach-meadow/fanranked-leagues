/**
 * The player profile: A photo header tinted with his club's color, tonight's batting slot
 * beside the club, a facts strip (rank at his position and overall, value and its 14-day
 * change, rostered share, owner, salary, eligibility), round actions with the one move that
 * fits who owns him, and pill tabs: Overview (news, the week ahead, moves, ranges, recent
 * games), Stats, Game Log and Splits (the player page's own tables with the league's categories marked, Dec 11 2026:
 * cardTabs/), Rankings (every board, cardTabs/RankingsTab.tsx), Value (past seasons, Frank's next seven and the
 * in-season rolling value, cardTabs/ValueTab.tsx), Moves, News and Notes. Full
 * screen on the phone, a wide dialog on desktop.
 *
 * Draft mode: the draft room opens this same card. While the league's draft holds roster moves
 * (the server's `draft.inProgress`) the card hides Add, Drop, Trade and Park, reads "Drafted By" from the
 * draft's picks, shows the IL and Prospect tags and his next postseason game, and, when the room passes
 * `draft`, offers Queue and Draft. The room passes the handlers; the card makes no draft calls itself.
 */
import { fmtAge } from "@shared/baseball/playerAge";
import { bioFacts } from "@shared/baseball/playerBio";
import { FactLine } from "@/components/player/FactLine";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, Check, ChevronDown, ExternalLink, Star, X } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { TeamBadge } from "@/components/ui/team-badge";
import { clubTintBackground } from "./PlayerArt";
import { derivedStat, scoringContext, type ScoringContext } from "@shared/hosted/scoringFormats";
import { invalidateLeague } from "./leagueKeys";
import { useSheetChrome } from "./Sheet";
import { posList, SmallButton, Loading, LoadError, fmtStat, fmtDay, fmtTime, fmtIp, etToday } from "./AppShell";
import { fmtDollarTenths } from "./numbers";
import { careerYearLabels, gutterLabelLines, labelAnchor, nearestPoint, spacedTicks, tierBands, tierOf, trendDomain, trendOpensOn, trendPoints, trendYear, trendYearOptions, TREND_MODES, type TrendRow, type TierKey, type TrendMode, type TrendTiers } from "./valueTrendChart";
import { catLabel, isPitchCat } from "./rosterRow";
import { useCardDrop } from "./useCardDrop";
import { isWatched, toggleWatch, syncWatchlist } from "./watchlist";
import type { CardActions, CardPlayer } from "./PlayerCard";
import { injuryTagTitle } from "./InjuryTagBadge";
import { InjuryStatusEditor } from "./InjuryTypes";
import { DraftStatusTags } from "@/components/draft/DraftStatusTags";
import { isIlSlot } from "@shared/hosted/rosterSlots";
import { VALUE_VIEW_COPY } from "@shared/baseball/valueViews";
import { ValueViewInfo } from "@/components/player/ValueViewInfo";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { healthyMlbStatus } from "@shared/hosted/injuryTags";
import { salaryLine } from "@shared/hosted/keeperSalaryCap";
import { useProfileSource } from "./profileSource";
import { CardOverview } from "./cardOverview/CardOverview";
import { CardChip, TabBoundary } from "./cardTabs/parts";
import { CardGameLogTab, CardSplitsTab, CardStatsTab } from "./cardTabs";
import { NewsTab } from "./cardTabs/NewsTab";
import { MovesTab } from "./cardTabs/MovesTab";
import { NotesTab } from "./cardTabs/NotesTab";
import { PickHimButtons } from "./PickHimButtons";

/** Dollars to the tenth: "$12.7", "-$3.1", and "+$1.2" when signed (so zero reads "+$0.0"). */
export const money = (v: number, signed = false) => (signed ? `${v < 0 ? "-" : "+"}$${Math.abs(v).toFixed(1)}` : fmtDollarTenths(v));

/** What the draft room hands the card: queue state and the two actions. `canDraft` is true only on the viewer's clock. */
export type DraftCardMode = {
  queued: boolean;
  onQueue: (p: CardPlayer, on: boolean) => void;
  canDraft: boolean;
  onDraft?: (p: CardPlayer) => void;
  busy?: boolean;
};
const ROUND_WORDS: Record<string, string> = { WC: "Wild Card", DS: "Division Series", LCS: "League Championship Series", WS: "World Series" };
const pickLabel = (round: number, slot: number) => `${round}.${String(slot).padStart(2, "0")}`;

type Tab = "overview" | "stats" | "keeper" | "contract" | "log" | "splits" | "rankings" | "value" | "moves" | "news" | "notes";
/** The tab set, left to right from the decision to the detail: Rankings is new, Value
 *  merges Value Trend and Frank's seven-year window, and Schedule is gone (Next 7 Days sits in the Overview).
 */
const TABS: { key: Tab; label: string }[] = [
  { key: "overview", label: "Overview" }, { key: "stats", label: "Stats" }, { key: "log", label: "Game Log" }, { key: "splits", label: "Splits" },
  { key: "rankings", label: "Rankings" }, { key: "value", label: "Value" }, { key: "moves", label: "Moves" }, { key: "news", label: "News" }, { key: "notes", label: "Notes" },
];
/** Keeper and Dynasty Values: after Stats, for a rostered player in a league that keeps players (the server's keeperOutlook). */
const KEEPER_TAB: { key: Tab; label: string } = { key: "keeper", label: "Keeper Outlook" };
/** Contract leagues: his contract, salary and Frank's value by season, and his contract history. */
const CONTRACT_TAB: { key: Tab; label: string } = { key: "contract", label: "Contract" };
const tabsFor = (keeper: boolean, contract = false) => [...TABS.slice(0, 2), ...(contract ? [CONTRACT_TAB] : []), ...(keeper ? [KEEPER_TAB] : []), ...TABS.slice(2)];
/** Tabs drawn wholly from the player page's reads: his career game log and splits, every board, the news. */
const PLAYER_PAGE_TABS: Tab[] = ["log", "splits", "rankings", "news"];
/** The card's tabs for this read and source: Contract and Keeper Outlook where the read has them, Notes and Moves where the source does, and the player page's own where the site has player pages. */
export function profileTabs(d: any, source: { notes?: unknown; movesUrl?: unknown }): { key: Tab; label: string }[] {
  return tabsFor(!!d?.keeperOutlook, !!d?.contract).filter((t) => (t.key !== "notes" || source.notes) && (t.key !== "moves" || source.movesUrl) && (HAS_PLAYER_PAGES || !PLAYER_PAGE_TABS.includes(t.key)));
}
export type ProfileTab = Tab;
/** The commissioner's eligibility override under his name: "Set to play 2B by the commissioner. Earned SS, 3B." */
export const overrideNoteLine = (o: { note: string; earned: string[] }): string => `${o.note}. Earned ${o.earned.join(", ") || "none"}.`;
const ContractCardPanel = lazy(() => import("./ContractBooks").then((m) => ({ default: m.ContractCardPanel })));
// The tab loads its chart on first open, not with the profile.
const KeeperOutlookPanel = lazy(() => import("./KeeperOutlook").then((m) => ({ default: m.KeeperOutlookPanel })));
// The Rankings and Value tabs load on first open, each in its own boundary (cardTabs/parts.tsx TabBoundary).
const RankingsTab = lazy(() => import("./cardTabs/RankingsTab").then((m) => ({ default: m.RankingsTab })));
const ValueTab = lazy(() => import("./cardTabs/ValueTab").then((m) => ({ default: m.ValueTab })));

/** Columns of the range and game log tables: a hitter's set or a pitcher's, plus any league category outside it. */
export function columns(pitcher: boolean, cats: string[], sctx: ScoringContext): { key: string; label: string; from: "box" | "stat" }[] {
  const base: { key: string; label: string; from: "box" | "stat" }[] = pitcher
    ? [{ key: "IP", label: "IP", from: "box" }, { key: "W", label: "W", from: "box" }, { key: "L", label: "L", from: "box" }, { key: "QS", label: "QS", from: "box" }, { key: "SV", label: "SV", from: "box" }, { key: "HLD", label: "HLD", from: "box" }, { key: "K_P", label: "K", from: "box" }, { key: "BB_P", label: "BB", from: "box" }, { key: "ERA", label: "ERA", from: "stat" }, { key: "WHIP", label: "WHIP", from: "stat" }, { key: "K9", label: "K/9", from: "stat" }]
    : [{ key: "HAB", label: "H/AB", from: "box" }, { key: "R", label: "R", from: "box" }, { key: "2B", label: "2B", from: "box" }, { key: "HR", label: "HR", from: "box" }, { key: "RBI", label: "RBI", from: "box" }, { key: "BB", label: "BB", from: "box" }, { key: "K_B", label: "SO", from: "box" }, { key: "SB", label: "SB", from: "box" }, { key: "AVG", label: "AVG", from: "stat" }, { key: "OBP", label: "OBP", from: "stat" }, { key: "SLG", label: "SLG", from: "stat" }];
  const have = new Set(base.map((c) => c.key));
  // A hitter's table takes the league's hitting categories it lacks, a pitcher's the pitching ones.
  for (const c of cats) { const k = c.toUpperCase(); if (isPitchCat(k, sctx) !== pitcher) continue; if (!have.has(k) && k !== "H" && k !== "AB" && k !== "K") base.push({ key: k, label: catLabel(k, sctx), from: "stat" }); }
  return base;
}
const n1 = (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? "-" : d ? v.toFixed(d) : String(Math.round(v)));
export function cell(col: { key: string; from: "box" | "stat" }, row: { box: Record<string, number>; stats: Record<string, number | null> }, perGame = false): string {
  if (col.key === "HAB") return row.box.AB == null && row.box.H == null ? "-" : perGame ? `${n1(row.box.H, 2)}/${n1(row.box.AB, 1)}` : `${n1(row.box.H)}/${n1(row.box.AB)}`;
  if (col.key === "IP") return row.box.OUTS == null ? "-" : perGame ? n1(row.box.OUTS / 3, 1) : fmtIp(derivedStat("IP", row.box as any));
  if (col.from === "box") { const v = row.box[col.key]; return v == null ? "-" : perGame ? n1(v, 2) : n1(v); }
  const v = row.stats[col.key];
  return v == null ? "-" : fmtStat(col.key, v);
}

/**
 * The card's facts about who holds him and how he is, from the profile read: his owner (or owners) in words, whether he
 * is the viewer's, free to add, or held where moves are closed; his status line and whether it reads healthy; the
 * rostered fact; draft mode. Today's card and the hosted phone's card (pages/hosted/phone/screens/player) both read it.
 */
export type ParkSlot = "il" | "il60" | "minors";

/** The card's park moves for his owner: the IL, the 60-day IL and the minors, each where the read allows it and he is
 *  not already there (both cards draw these; the caller still hides them while drafting). */
export function parkOptions(d: any, f: { mine: boolean; holdOnly: boolean }): { slot: ParkSlot; label: string }[] {
  if (!f.mine || f.holdOnly || !d?.owner) return [];
  const offIl = !isIlSlot(d.owner.slot);
  return [
    ...(d?.il?.ilOk && offIl ? [{ slot: "il" as const, label: "Park on the IL" }] : []),
    ...(d?.il?.il60Ok && offIl ? [{ slot: "il60" as const, label: "Park on the 60-Day IL" }] : []),
    ...(d?.il?.minorsOk && !["minors", "MiLB"].includes(d.owner.slot) ? [{ slot: "minors" as const, label: "Park in the Minors" }] : []),
  ];
}

/** Parks him (PUT roster/park) with the card's toasts; `done` refreshes the reads. `busy` is true while it runs. */
export function usePark(leagueId: string, playerId: string, name: string, done: () => void) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const park = async (slot: ParkSlot) => {
    setBusy(true);
    try { await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/roster/park`, { playerId, slot }); toast({ title: slot === "il" ? `${name} parked on the IL` : slot === "il60" ? `${name} parked on the 60-day IL` : `${name} parked in the minors` }); done(); }
    catch (e) { toast({ title: "Not moved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return { park, busy };
}

export function profileFacts(d: any, o: { myFranchiseId: string | null; source: ReturnType<typeof useProfileSource>; draftMode?: DraftCardMode }) {
  const { myFranchiseId, source } = o;
  const mine = !!d?.owner && d.owner.franchiseId === myFranchiseId;
  // Copies of each player: a player on another team can still be added while a copy is free.
  const free = !!d && (d.canAdd ?? !d.owner);
  // WAIV-5: a best ball league (the server's movesClosed) has no Drop or Park either.
  const holdOnly = !!d?.movesClosed;
  const owners: any[] = d?.owners ?? (d?.owner ? [d.owner] : []);
  const ownerLabel = (d?.copies ?? 1) > 1 ? "Rostered By" : "Owner";
  const ownerText = (ow: any, you: boolean): string => source.ownerName?.(ow) ?? `${ow.franchiseName}${you ? " (you)" : ""}`;
  const ownerValue = owners.length > 1 ? owners.map((ow: any) => ownerText(ow, ow.franchiseId === myFranchiseId)).join(", ") : d?.owner ? ownerText(d.owner, mine) : "Free Agent";
  // The rostered fact: the source's (a synced league's host percent, or none), else FanRanked's share.
  const rostered = source.rostered ? source.rostered(d) : { label: "Rostered", value: d?.rosteredPct != null ? `${d.rosteredPct}%` : "-" };
  // A commissioner's custom status leads: Suspended through Oct 3.
  const tag = d?.il?.injuryTag ?? null;
  const statusLine: string = tag ? injuryTagTitle(tag) : d?.il?.onIl ? `On the IL${d.il.ilDesc ? `, ${d.il.ilDesc}` : ""}` : d?.player?.injuryStatus ? `${d.player.injuryStatus}${d.player.injuryBodyPart ? `, ${d.player.injuryBodyPart}` : ""}` : "Active";
  // The MLB feed reports "Active" as a status; that is health, not an injury.
  const healthy = !tag && !d?.il?.onIl && healthyMlbStatus(d?.player?.injuryStatus);
  const inMinors = healthy && !!d?.draft?.tags?.prospect;
  // Draft mode: the room asked for it, or the league's draft still holds roster moves.
  const drafting = !!o.draftMode || !!d?.draft?.inProgress;
  return { mine, free, holdOnly, owners, ownerLabel, ownerValue, rostered, tag, statusLine, healthy, inMinors, drafting };
}

/** The card's draft facts: who drafted him, whether he is the viewer's or every copy is gone, and his next postseason game. */
export function draftFacts(d: any, myFranchiseId: string | null) {
  const dr = d?.draft ?? null;
  const picks: any[] = dr?.picks ?? [];
  const draftedBy = picks.length ? picks.map((pk) => `${pk.franchiseName}${pk.franchiseId === myFranchiseId ? " (you)" : ""}, ${pickLabel(pk.round, pk.slotInRound)}`).join("; ") : "Available";
  const takenByMe = picks.some((pk) => pk.franchiseId === myFranchiseId);
  const takenOut = picks.length > 0 && (d?.copies ?? 1) <= picks.length;
  // A minor leaguer does not play his club's October games, so his card names none.
  const ng = dr?.tags?.prospect ? null : dr?.nextGame ?? null;
  const nextLine = ng ? `${ROUND_WORDS[ng.round ?? ""] ? `${ROUND_WORDS[ng.round]} · ` : ""}${fmtDay(ng.date)} ${ng.home ? "v" : "@"} ${ng.opp}${ng.start ? ` ${fmtTime(ng.start)}` : ""}${ng.probable ? ` · ${ng.probable}` : ""}` : null;
  return { dr, picks, draftedBy, takenByMe, takenOut, nextLine };
}

export function PlayerProfile({ leagueId, myFranchiseId, playerId, name, actions, draft: draftMode, onClose }: { leagueId: string; myFranchiseId: string | null; playerId: string; name?: string; actions?: CardActions; draft?: DraftCardMode; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const panel = useRef<HTMLDivElement>(null);
  useSheetChrome(onClose, panel);
  // Where the card reads and what it offers: a hosted league's own, unless a synced league's look sets its source.
  const source = useProfileSource();
  const key = source.profileUrl(leagueId, playerId);
  const q = useQuery<any>({ queryKey: [key], staleTime: 60_000 });
  const d = q.data;
  const [tab, setTab] = useState<Tab>("overview");
  const [watched, setWatched] = useState(() => isWatched(leagueId, playerId));
  useEffect(() => { void syncWatchlist(leagueId).then((ids) => setWatched(ids.has(playerId))); }, [leagueId, playerId]);
  const p: CardPlayer = { id: playerId, name: d?.player?.name ?? name ?? "Player", team: d?.player?.team, club: d?.player?.club, positions: d?.player?.positions ?? [] };
  const { mine, free, holdOnly, ownerLabel, ownerValue, rostered, tag, statusLine, healthy, inMinors, drafting } = profileFacts(d, { myFranchiseId, source, draftMode });
  const pitcher: boolean = !!d?.player?.pitcher;
  const cats: string[] = d?.cats ?? [];
  const scoring = d?.scoring;
  const cols = useMemo(() => columns(pitcher, cats, scoringContext(scoring ?? {})), [pitcher, cats.join(","), scoring]);
  const done = () => { invalidateLeague(qc, leagueId); qc.invalidateQueries({ queryKey: [key] }); };
  const { park, busy } = usePark(leagueId, playerId, p.name, done);
  const cardDrop = useCardDrop({ leagueId, player: p, myRoster: d?.myRoster, onDone: () => { done(); onClose(); } });
  const today = etToday();
  const tonight = (d?.schedule ?? []).find((g: any) => g.date === today) ?? null;
  const commissioner = !!d?.viewer?.commissioner;
  const { dr, picks, draftedBy, takenByMe, takenOut, nextLine } = draftFacts(d, myFranchiseId);
  // The other two reads of his season beside Gross (shared/baseball/valueViews.ts), and the (i) that explains all three.
  const valueFacts = d?.values ? (
    <>
      {d.values.rate != null && <Fact label={VALUE_VIEW_COPY.rate.label} value={money(d.values.rate)} />}
      {d.values.net != null && <Fact label={VALUE_VIEW_COPY.net.label} value={money(d.values.net)} />}
      <ValueViewInfo testId="info-profile-values" className="-ml-2 h-5 w-5" />
    </>
  ) : null;
  const ownerFact = drafting ? <Fact label="Drafted By" value={draftedBy} /> : <Fact label={ownerLabel} value={ownerValue} />;
  const tabs = profileTabs(d, source);
  // The watch star sits beside the close button on a phone and in the actions row on a wider card. The full player page
  // is the top right of the card on both: an icon beside the close button on a phone, the icon and
  // its name beside it on a wider card.
  const watchButton = (cls: string) => <button type="button" onClick={() => setWatched(toggleWatch(leagueId, playerId, (e) => { setWatched(isWatched(leagueId, playerId)); toast({ title: "Watch list not saved", description: errMsg(e), variant: "destructive" }); }))} aria-label={watched ? "Watching" : "Watch"} title={watched ? "Watching" : "Watch"} className={`flex items-center justify-center rounded-full ${cls} ${watched ? "bg-primary text-primary-foreground" : "bg-muted text-secondary"}`}><Star className="h-4 w-4" fill={watched ? "currentColor" : "none"} /></button>;
  const pageLink = HAS_PLAYER_PAGES && <Link href={`/player/${playerId}`} title="Full Player Page" data-testid="link-full-player-page" className="flex h-9 w-9 shrink-0 items-center justify-center gap-1.5 rounded-full bg-muted text-secondary sm:absolute sm:right-14 sm:top-3 sm:w-auto sm:px-3.5 sm:text-[13px] sm:font-semibold"><ExternalLink className="h-4 w-4" aria-hidden="true" /><span className="max-sm:sr-only">Full Player Page</span></Link>;

  return (
    // A bottom sheet with the page showing behind it, not a full-screen takeover; a short
    // header (name, club, status, one row of facts) so most of the sheet is the scrolling body; the close button
    // sits in the name row instead of floating over it.
    // Oct 1 2026: on the phone the card stands on top of the sticky footer ad (RaptiveFooterInset), like the tab bar.
    <div className="fixed inset-0 z-50 flex h-[100dvh] items-end justify-center bg-black/45 pb-[var(--fr-ad-footer-h,0px)] sm:items-center sm:p-4" onClick={onClose}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={p.name} onClick={(e) => e.stopPropagation()}
        className="flex h-[calc(90dvh_-_var(--fr-ad-footer-h,0px))] w-full flex-col overflow-hidden rounded-t-2xl bg-card sm:h-[min(900px,94vh)] sm:max-w-[1180px] sm:rounded-xl sm:border sm:border-border">
        {/* Header: club tint, tonight's batting slot, the facts strip. No portrait or initials art. */}
        <div className="relative shrink-0 border-b border-border" style={{ background: clubTintBackground(p.team) }}>
          <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-border sm:hidden" aria-hidden="true" />
          <div className="flex items-start gap-2 px-4 pt-2 sm:items-end sm:gap-5 sm:pl-6 sm:pr-56 sm:pt-4">
            <div className="flex min-w-0 flex-1 flex-col gap-1 pb-2 sm:gap-1.5 sm:pb-3">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 sm:gap-x-3 sm:gap-y-1">
                <span className="font-display text-[24px] leading-none text-secondary sm:text-[40px]">{p.name}</span>
                {p.team && <TeamBadge team={p.team} club={p.club} />}
                <span className="text-[12.5px] text-muted-foreground sm:text-[14px]"><FactLine facts={[posList(p.positions).join(", "), ...bioFacts(d?.player?.age ? fmtAge(d.player.age) : null, d?.player?.bio)].filter(Boolean)} /></span>
                {d?.override && <span className="text-[12px] font-semibold" data-testid="text-player-override-note">{overrideNoteLine(d.override)}</span>}
                {(dr?.tags?.onIl || dr?.tags?.prospect) && <DraftStatusTags p={dr.tags} />}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] sm:text-[13px]">
                {d?.batting != null && <span title={`Batting ${d.batting} tonight`} className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">{d.batting}</span>}
                <span className={`inline-flex items-center gap-1.5 font-semibold ${healthy ? "text-primary" : "text-destructive"}`}><span className={`h-1.5 w-1.5 rounded-full ${healthy ? "bg-primary" : "bg-destructive"}`} />{inMinors ? "In the minors" : statusLine}</span>
                {drafting && nextLine ? <span className="text-muted-foreground">· Next: {nextLine}</span>
                  : tonight && <span className="text-muted-foreground">· {tonight.home ? "v" : "@"} {tonight.opp}{tonight.start ? ` ${fmtTime(tonight.start)}` : ""}{tonight.probable ? ` · ${tonight.probable}` : ""}</span>}
              </div>
              <div className="hidden flex-wrap gap-x-5 gap-y-1 rounded-md border border-border bg-background/80 px-3 py-2 text-[12.5px] sm:flex">
                <Fact label={d?.posRank ? `Rank ${d.posRank.pos}/Ov` : "Rank"} value={d?.posRank ? `${d.posRank.rank}/${d?.values?.rank ?? "-"}` : d?.values?.rank ? String(d.values.rank) : "-"} />
                <Fact label={VALUE_VIEW_COPY.gross.label} value={d?.values ? money(d.values.dollars) : "-"} extra={d?.change14 != null ? `${money(d.change14, true)} in 14 d` : undefined} extraTone={d?.change14 != null && d.change14 < 0 ? "text-destructive" : "text-primary"} />
                {valueFacts}
                {!drafting && rostered && <Fact label={rostered.label} value={rostered.value} />}
                {ownerFact}
                {d?.salary && <Fact label="Salary" value={salaryLine(d.salary.salary, d.salary.kept).replace(/^Salary /, "")} />}
                <Fact label="Eligible" value={posList(p.positions).join(", ") || "-"} />
                {!drafting && source.leagueMoves && d?.moves?.length > 0 && <Fact label="Last Move" value={`${fmtDay(d.moves[0].date)}`} />}
              </div>
            </div>
            {myFranchiseId && watchButton("h-9 w-9 shrink-0 sm:hidden")}
            {pageLink}
            <button type="button" data-sheet-close onClick={onClose} aria-label="Close" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border bg-card sm:absolute sm:right-3 sm:top-3"><X className="h-4 w-4" /></button>
          </div>
          {/* Phone: the facts wrap onto a second line, so none of them is off the side of the screen. */}
          <div className="flex flex-wrap gap-x-3.5 gap-y-0.5 px-4 pb-2.5 text-[12px] sm:hidden [&>*]:max-w-full [&>*]:shrink">
            <Fact label={d?.posRank ? `Rank ${d.posRank.pos}/Ov` : "Rank"} value={d?.posRank ? `${d.posRank.rank}/${d?.values?.rank ?? "-"}` : d?.values?.rank ? String(d.values.rank) : "-"} />
            <Fact label={VALUE_VIEW_COPY.gross.label} value={d?.values ? money(d.values.dollars) : "-"} extra={d?.change14 != null ? `${money(d.change14, true)}` : undefined} extraTone={d?.change14 != null && d.change14 < 0 ? "text-destructive" : "text-primary"} />
            {valueFacts}
            {!drafting && rostered && <Fact label={rostered.label} value={rostered.value} />}
            {ownerFact}
            {d?.salary && <Fact label="Salary" value={salaryLine(d.salary.salary, d.salary.kept).replace(/^Salary /, "")} />}
            <Fact label="Eligible" value={posList(p.positions).join(", ") || "-"} />
          </div>
        </div>

        {/* Actions: watch and the one move that fits who owns him. On a phone this row
            dissolves: watch is up beside the close button, and the moves are a bar at the foot of the
            sheet, where a lone green move (Add, Propose Trade, Draft) runs the full width, Drop and the park buttons keep
            their size, and no move at all leaves no bar.
            */}
        <div className="max-sm:contents sm:flex sm:shrink-0 sm:flex-wrap sm:items-center sm:gap-2 sm:overflow-x-auto sm:whitespace-nowrap sm:border-b sm:border-border sm:px-6 sm:py-2.5 sm:[&>*]:shrink-0" style={{ scrollbarWidth: "none" }}>
          {myFranchiseId && watchButton("h-10 w-10 max-sm:hidden")}
          <div className="sm:contents max-sm:order-last max-sm:flex max-sm:shrink-0 max-sm:items-center max-sm:gap-2 max-sm:overflow-x-auto max-sm:whitespace-nowrap max-sm:border-t max-sm:border-border max-sm:bg-card max-sm:px-4 max-sm:pb-[max(0.875rem,env(safe-area-inset-bottom))] max-sm:pt-2.5 max-sm:empty:hidden [&>*]:shrink-0 max-sm:[&>.bg-primary:only-child]:flex-1 max-sm:[&>.bg-primary:only-child]:justify-center" style={{ scrollbarWidth: "none" }} data-testid="bar-player-moves">
          {draftMode && myFranchiseId && !takenByMe && !takenOut && <>
            {draftMode.canDraft && draftMode.onDraft && <button type="button" disabled={draftMode.busy} onClick={() => draftMode.onDraft!(p)} className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-5 text-[13.5px] font-bold text-primary-foreground disabled:opacity-60">Draft {p.name}</button>}
            <SmallButton variant={draftMode.queued ? "outline" : draftMode.canDraft ? "outline" : "primary"} disabled={draftMode.busy} onClick={() => draftMode.onQueue(p, !draftMode.queued)}>{draftMode.queued ? "Remove From Queue" : "Add to Queue"}</SmallButton>
          </>}
          {draftMode && picks.length > 0 && <span className="text-[13px] text-muted-foreground">{takenByMe ? "On your team" : `Drafted by ${picks[0].franchiseName}`}</span>}
          {!drafting && free && myFranchiseId && actions?.add && <button type="button" onClick={() => { onClose(); actions.add!(p); }} className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-5 text-[13.5px] font-bold text-primary-foreground">Add to My Team</button>}
          {!drafting && d?.owner && !mine && myFranchiseId && !actions?.trade && actions?.tradeClosed && <span className="text-[12px] text-muted-foreground">{actions.tradeClosed}</span>}
          {!drafting && d?.owner && !mine && myFranchiseId && actions?.trade && <button type="button" onClick={() => { onClose(); actions.trade!(p, d.owner.franchiseId); }} className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-5 text-[13.5px] font-bold text-primary-foreground"><ArrowLeftRight className="h-4 w-4" />Propose Trade</button>}
          {!drafting && mine && !holdOnly && <SmallButton variant="outline" disabled={busy} onClick={cardDrop.open}>Drop</SmallButton>}
          {!drafting && parkOptions(d, { mine, holdOnly }).map((o) => <SmallButton key={o.slot} variant="outline" disabled={busy} onClick={() => park(o.slot)}>{o.label}</SmallButton>)}
          {!drafting && myFranchiseId && actions?.save && <SmallButton variant={actions.isSaved?.(playerId) ? "primary" : "outline"} onClick={() => { const on = !actions.isSaved?.(playerId); actions.save!(p, on); onClose(); }}>{actions.isSaved?.(playerId) ? "Saved" : "Save for Later"}</SmallButton>}
          {!drafting && myFranchiseId && actions?.pick && <PickHimButtons p={p} onPick={(slot, alternate) => { onClose(); actions.pick!(p, slot, alternate); }} />}
          {source.actions?.(d, p)}
          </div>
          <div className="ml-auto hidden gap-1 rounded-full bg-muted p-1 lg:flex">{tabs.map((t) => <Pill key={t.key} active={tab === t.key} onClick={() => setTab(t.key)}>{t.label}</Pill>)}</div>
        </div>
        <BandTabs tabs={tabs} tab={tab} onPick={setTab} />
        <div className="hidden shrink-0 gap-1 overflow-x-auto px-4 py-2 sm:flex lg:hidden" style={{ scrollbarWidth: "none" }}>
          <div className="flex gap-1 rounded-full bg-muted p-1">{tabs.map((t) => <Pill key={t.key} active={tab === t.key} onClick={() => setTab(t.key)}>{t.label}</Pill>)}</div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto bg-background px-4 py-4 sm:px-6">
          {q.isLoading && <Loading pad="px-0" />}
          {q.error && <LoadError pad="px-0" error={q.error} retry={() => q.refetch()} />}
          {/* The Overview: its own module, in its own error boundary; the commissioner's form last. */}
          {d && tab === "overview" && (
            <CardOverview d={d} leagueId={leagueId} playerId={playerId} sevenYearUrl={source.sevenYearUrl(leagueId, playerId)} today={today} status={drafting ? draftedBy : ownerValue} ownerText={d.owner ? ownerValue : null} rostered={rostered} tabs={tabs.map((t) => t.key)} onTab={(t) => setTab(t as Tab)}
              footer={!!d?.viewer?.injuryEditor && <Section title="Injury Status" note="Commissioner"><Card><InjuryStatusEditor leagueId={leagueId} playerId={playerId} current={tag} onSaved={done} /></Card></Section>} />
          )}
          {d && tab === "stats" && <CardStatsTab d={d} playerId={playerId} />}
          {d && tab === "keeper" && d.keeperOutlook && <Section title="Keeper Outlook"><Suspense fallback={<Loading pad="px-0" />}><KeeperOutlookPanel leagueId={leagueId} playerId={playerId} /></Suspense></Section>}
          {d && tab === "contract" && d.contract && <Section title="Contract"><Suspense fallback={<Loading pad="px-0" />}><ContractCardPanel leagueId={leagueId} playerId={playerId} /></Suspense></Section>}
          {d && tab === "log" && <CardGameLogTab d={d} playerId={playerId} />}
          {d && <ProfileMoreTab tab={tab} d={d} cols={cols} source={source} leagueId={leagueId} playerId={playerId} commissioner={commissioner} />}
          {/* Everything we hold on him, its own read loaded with the tab. */}
          {d && tab === "news" && <NewsTab playerId={playerId} />}
        </div>
      </div>
      {cardDrop.sheet}
    </div>
  );
}

/**
 * The card's tabs on a phone: the app's Hitters / Pitchers band, navy with the title
 * face and a lime bar under the open tab. Four tabs fit across; the rest open from More, and the More slot takes the
 * open tab's name, so the band always says where you are.
 */
const BAND_FIRST: Tab[] = ["overview", "stats", "log", "splits"];
function BandTabs({ tabs, tab, onPick }: { tabs: { key: Tab; label: string }[]; tab: Tab; onPick: (t: Tab) => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const first = tabs.filter((t) => BAND_FIRST.includes(t.key));
  const rest = tabs.filter((t) => !BAND_FIRST.includes(t.key));
  const current = rest.find((t) => t.key === tab);
  const pick = (t: Tab) => { setOpen(false); onPick(t); };
  const item = "relative flex h-11 flex-auto items-center justify-center whitespace-nowrap px-1 font-display text-[18px] leading-none tracking-[0.03em]";
  const bar = <span className="absolute inset-x-[24%] bottom-0 h-[3px] bg-[color:var(--brand-line)]" aria-hidden="true" />;
  return (
    <div ref={wrap} className="relative z-10 shrink-0 bg-secondary sm:hidden" data-testid="tabs-player-band">
      <div className="flex">
        {first.map((t) => <button key={t.key} type="button" onClick={() => pick(t.key)} aria-current={tab === t.key ? "page" : undefined} className={`${item} ${tab === t.key ? "text-white" : "text-[#AEBCD0]"}`}>{t.label}{tab === t.key && bar}</button>)}
        {rest.length > 0 && <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} aria-current={current ? "page" : undefined} className={`${item} gap-1 ${current ? "text-white" : "text-[#AEBCD0]"}`}>{current ? current.label : "More"}<ChevronDown className="h-3.5 w-3.5 shrink-0" />{current && bar}</button>}
      </div>
      {open && (
        <div role="menu" aria-label="More tabs" className="absolute right-2 top-full mt-1 w-56 overflow-hidden rounded-xl border border-border bg-card py-1 shadow-xl">
          {rest.map((t) => <button key={t.key} type="button" role="menuitem" onClick={() => pick(t.key)} className={`flex h-11 w-full items-center justify-between px-4 text-left text-[14px] font-semibold ${tab === t.key ? "text-primary" : "text-secondary"}`}>{t.label}{tab === t.key && <Check className="h-4 w-4" />}</button>)}
        </div>
      )}
    </div>
  );
}

function Fact({ label, value, extra, extraTone = "" }: { label: string; value: string; extra?: string; extraTone?: string }) {
  return <span className="min-w-0 shrink-0 text-muted-foreground">{label} <b className="text-foreground">{value}</b>{extra && <b className={`ml-1 ${extraTone}`}>{extra}</b>}</span>;
}
function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" onClick={onClick} className={`h-8 whitespace-nowrap rounded-full px-3.5 text-[12.5px] font-semibold ${active ? "bg-secondary text-secondary-foreground" : "text-secondary"}`}>{children}</button>;
}
/** The card's later tabs (Splits, Rankings, Value, Moves, Notes): one body for both cards; nothing for another tab. */
export function ProfileMoreTab({ tab, d, cols, source, leagueId, playerId, commissioner }: { tab: Tab; d: any; cols: { key: string; label: string; from: "box" | "stat" }[]; source: { careerUrl: (l: string, p: string) => string; trendUrl: (l: string, p: string) => string; frankUrl: (l: string, p: string) => string; movesUrl: ((l: string, p: string) => string) | null }; leagueId: string; playerId: string; commissioner: boolean }) {
  return (
    <>
      {tab === "splits" && <CardSplitsTab d={d} playerId={playerId} />}
      {tab === "rankings" && <TabBoundary name="Rankings" resetKey={playerId}><Suspense fallback={<Loading pad="px-0" />}><RankingsTab playerId={playerId} /></Suspense></TabBoundary>}
      {tab === "value" && <TabBoundary name="Value" resetKey={playerId}><Suspense fallback={<Loading pad="px-0" />}><ValueTab d={d} careerUrl={source.careerUrl(leagueId, playerId)} frankUrl={source.frankUrl(leagueId, playerId)}
        inSeason={<TrendPanel inSeason trend={d.trend ?? { season: [], rolling: [] }} moves={d.moves ?? []} seasonValue={d.values?.dollars ?? null} seasonRank={d.values?.rank ?? null} careerPath={source.careerUrl(leagueId, playerId)} trendPath={source.trendUrl(leagueId, playerId)} cols={cols} />} /></Suspense></TabBoundary>}
      {/* Every season the league holds, its own read: a table a season, newest first. */}
      {tab === "moves" && source.movesUrl && <MovesTab url={source.movesUrl(leagueId, playerId)} />}
      {tab === "notes" && <NotesTab leagueId={leagueId} playerId={playerId} commissioner={commissioner} />}
    </>
  );
}

function Section({ title, note, children }: { title: string; note?: React.ReactNode; children: React.ReactNode }) {
  return <div className="flex flex-col gap-1.5"><div className="flex items-baseline justify-between gap-3"><span className="font-display text-[22px] leading-none">{title}</span>{note && <span className="text-right text-[11px] text-muted-foreground">{note}</span>}</div>{children}</div>;
}
function Card({ children }: { children: React.ReactNode }) { return <div className="rounded-[10px] border border-border bg-card px-3.5 py-3">{children}</div>; }

/** The range table: first column sticky, the rest scroll sideways on a narrow screen; the season row shaded, the projection in green. */
function RangeTable({ rows, cols, compact = false, first = "Range" }: { rows: any[]; cols: { key: string; label: string; from: "box" | "stat" }[]; compact?: boolean; /** What the first column holds: a range, or a season in the Career view. */ first?: string }) {
  const show = compact ? cols.filter((c) => ["HAB", "R", "HR", "RBI", "SB", "AVG", "OBP", "IP", "W", "QS", "K_P", "ERA", "WHIP"].includes(c.key)) : cols;
  return (
    <div className="overflow-x-auto rounded-[10px] border border-border bg-card">
      <table className="w-full text-[12.5px] tabular-nums">
        <thead><tr className="bg-muted text-[10.5px] font-bold text-secondary"><th className="sticky left-0 bg-muted px-3 py-2 text-left text-muted-foreground">{first}</th><th className="px-2 py-2 text-right">G</th>{show.map((c) => <th key={c.key} className="px-2 py-2 text-right">{c.label}</th>)}<th className="px-2 py-2 text-right">Value</th><th className="px-2 py-2 text-right">Rk</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={`border-t border-border/60 ${r.key === "season" ? "bg-primary/5 font-semibold" : ""} ${r.projected ? "text-primary" : ""} ${r.perGame ? "text-muted-foreground" : ""}`}>
              <td className={`sticky left-0 whitespace-nowrap px-3 py-1.5 text-left font-semibold ${r.key === "season" ? "bg-[#eef4ea]" : "bg-card"}`}>{r.label}</td>
              <td className="px-2 py-1.5 text-right">{r.g == null ? "" : r.g}</td>
              {show.map((c) => <td key={c.key} className="px-2 py-1.5 text-right">{r.g === 0 && r.key === "today" ? "-" : cell(c, r, !!r.perGame)}</td>)}
              <td className="px-2 py-1.5 text-right font-bold text-primary">{r.value != null ? money(r.value) : "-"}</td>
              <td className="px-2 py-1.5 text-right text-muted-foreground">{r.rank ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The value chart: the rolling 14 or 30 game value, or the
 * nightly season value, drawn over the league's own tiers (star, starter, bench, below replacement, cut where its
 * roster slots fall). The tier names sit in a gutter beside the plot so the line never runs through them, only the
 * high and the low carry a number, and a finger or the mouse on the plot reads any one day. On a wide card his
 * rank at each point runs on a track underneath. Dots mark league moves. The drawing math is valueTrendChart.ts.
 *
 * Career: the same chart with one point
 * a season, what each MLB season earned in this league's settings, and the seasons as a table under it. It is read
 * when the view is opened (GET .../career). The panel opens on it when the in-season views have nothing to draw,
 * which is every league whose season has not started.
 */
export const TIER_COLORS: Record<TierKey, string> = { star: "#498a28", starter: "#8fb35e", bench: "#b4bec9", below: "#e0a0a0" };
const TIER_FILLS: Record<TierKey, string> = { star: "#e3efdc", starter: "#eef4ea", bench: "#eceff3", below: "#fbecec" };
export const TIER_NAME: Record<TierKey, string> = { star: "Star", starter: "Starter", bench: "Bench", below: "Below Replacement" };
/** The name beside the plot, where "Below Replacement" has no room. */
const TIER_GUTTER_NAME: Record<TierKey, string> = { ...TIER_NAME, below: "Below" };
const CHART_SURFACE = "hsl(var(--card))", CHART_MUTED = "hsl(var(--muted-foreground))", CHART_INK = "hsl(var(--foreground))", CHART_LINE = "hsl(var(--secondary))";

function TrendKey({ mark, children }: { mark: React.ReactNode; children: React.ReactNode }) {
  return <span className="inline-flex items-center gap-1.5 whitespace-nowrap">{mark}<span>{children}</span></span>;
}
function TrendStat({ label, value, note }: { label: string; value: React.ReactNode; note?: string }) {
  return <div><div className="text-[10.5px] text-muted-foreground">{label}</div><div className="mt-px text-[16px] font-bold leading-tight text-foreground">{value}</div>{note && <div className="text-[10.5px] text-muted-foreground">{note}</div>}</div>;
}

type SeasonTrend = { season: number; seasons: number[]; rolling: TrendRow[]; tiers: TrendTiers | null };
/** The in-season box's frame: the box itself is the panel, so the chart sits in it bare. */
function InSeasonBox({ children }: { children: React.ReactNode }) { return <div>{children}</div>; }
/** The in-season box before the league's season has games: when it starts, and the season the picker holds before it. */
function startsLine(year: number, options: readonly number[]): string {
  const older = options.find((y) => y < year);
  return `Starts with the ${year} season.${older != null ? ` Pick ${older} above to see ${older === year - 1 ? "last year's" : `his ${older} season`}.` : ""}`;
}
interface TrendProps {
  careerPath: string; trendPath: string; moves: any[]; seasonValue: number | null; seasonRank: number | null; inSeason?: boolean;
  trend: { year?: number | null; season: { date: string; dollars: number; rank: number }[]; rolling: TrendRow[]; tiers?: TrendTiers | null };
}
/** What the value chart draws, for either look of it: the view and season picked, the points, the league's tiers, the
 *  first, best and worst of them, and every line of words. The chart itself is the caller's. */
export function useValueTrend({ trend, seasonValue: leagueSeasonValue, careerPath, trendPath, inSeason = false }: Omit<TrendProps, "moves" | "seasonRank">) {
  const modes = inSeason ? TREND_MODES.filter(([k]) => k !== "career") : TREND_MODES;
  const [mode, setMode] = useState<TrendMode>(() => { const m = trendOpensOn(trend.rolling, trend.season.length); return inSeason && m === "career" ? "30" : m; });
  const [picked, setPicked] = useState<number | null>(null);
  const career = mode === "career";
  const careerQ = useQuery<{ seasons: any[]; tiers: TrendTiers | null }>({ queryKey: [careerPath], enabled: career, staleTime: 10 * 60_000 });
  const careerRows: any[] = careerQ.data?.seasons ?? [];
  // Any season he played. The card carries the league's own season; this read lists his seasons and
  // brings his newest one, and another year is its own read once it is picked.
  const leagueYear = trend.year ?? null;
  const newestQ = useQuery<SeasonTrend>({ queryKey: [trendPath], staleTime: 10 * 60_000 });
  const year = trendYear(picked, leagueYear, (inSeason && leagueYear != null) || trend.rolling.length > 0 || trend.season.length >= 2, newestQ.data?.season ?? null);
  const own = year === leagueYear;
  const yearQ = useQuery<SeasonTrend>({ queryKey: [`${trendPath}?season=${year}`], enabled: !own && !career && year != null && newestQ.data?.season !== year, staleTime: 10 * 60_000 });
  const fetched = own ? null : newestQ.data?.season === year ? newestQ.data : yearQ.data ?? null;
  const rolling = own ? trend.rolling : fetched?.rolling ?? [];
  const yearLoading = !own && !fetched && (newestQ.isLoading || yearQ.isLoading);
  const yearFailed = !own && !fetched && !yearLoading && (newestQ.isError || yearQ.isError);
  const yearOptions = trendYearOptions(newestQ.data?.seasons ?? [], leagueYear, year);
  // The league's own season reads its nightly values while it has them; any other is his line on its full-season pace.
  const nightly = own && trend.season.length >= 2;
  const seasonValue = own ? leagueSeasonValue : null;
  const tiers = (career ? careerQ.data?.tiers ?? trend.tiers : own ? trend.tiers : fetched?.tiers) ?? null;
  // A Career point's "date" is its season: the year under the point and in the readout.
  const pts = (career
    ? careerRows.map((s) => ({ date: String(s.season), v: s.value as number | null, r: (s.rank ?? null) as number | null }))
    : mode === "season" && nightly
    ? trend.season.map((s) => ({ date: s.date, v: s.dollars, r: s.rank as number | null }))
    : trendPoints(rolling, mode)
  ).filter((p) => p.v != null) as { date: string; v: number; r: number | null }[];
  const last = pts[pts.length - 1];
  const best = pts.reduce((a, b) => (b.r != null && (a.r == null || b.r < a.r) ? b : a), pts[0]);
  const worst = pts.reduce((a, b) => (b.r != null && (a.r == null || b.r > a.r) ? b : a), pts[0]);
  const nowTier = tierOf(last?.r ?? null, tiers);
  const through = last ? `through ${fmtDay(last.date)}${own ? "" : `, ${year}`}` : "";
  const what = last ? (career ? `What his ${last.date} season earned in this league's settings` : mode === "season" ? (nightly ? `Season value, taken nightly, ${through}` : `His season to date on a full-season pace, ${through}`) : `Last ${mode} games as a full season, ${through}`) : "";
  const empty = career ? (careerQ.isLoading ? "Loading his seasons." : careerQ.isError ? "His seasons did not load." : careerRows.length ? "" : "No MLB seasons yet.")
    : yearLoading ? `Loading his ${year} season.` : yearFailed ? `His ${year} season did not load.`
    : !own ? `Not enough games in ${year} for this view.`
    : trend.rolling.length === 0 && !nightly && year != null ? (inSeason ? startsLine(year, yearOptions) : `No ${year} games yet.`)
    : mode === "season" ? "Nightly values start once the league has a few days of snapshots." : "Not enough games yet for a rolling window.";
  return { modes, mode, setMode, career, careerRows, own, year, yearOptions, setPicked, nightly, rolling, seasonValue, tiers, pts, last, best, worst, nowTier, what, empty };
}

/**
 * `inSeason`: the rolling 7, 15 and 30 games and the season to date
 * only, in a box of its own, Career left to the tab's bars; it opens on the league's own season, and while that season
 * has no games it says when it starts and which season the picker holds.
 */
function TrendPanel({ trend, moves, seasonValue: leagueSeasonValue, seasonRank, careerPath, trendPath, cols, inSeason = false }: TrendProps & { cols: { key: string; label: string; from: "box" | "stat" }[] }) {
  const { modes, mode, setMode, career, careerRows, own, year, yearOptions, setPicked, nightly, rolling, seasonValue, tiers, pts, last, best, worst, nowTier, what, empty } = useValueTrend({ trend, seasonValue: leagueSeasonValue, careerPath, trendPath, inSeason });
  const [touched, setTouched] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver((entries) => { const w = Math.round(entries[0]?.contentRect.width ?? 640); if (w > 0) setW(w); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const phone = W < 480;
  const H = phone ? 236 : 276, padL = 38, padT = 20, padB = 22;
  const gutter = tiers ? (phone ? 62 : 84) : 8;
  const trackH = phone ? 0 : 34;
  const plotB = H - padB - trackH, x0 = padL, x1 = W - gutter;
  const when = (d: string) => (career ? d : fmtDay(d));
  const { lo, hi } = trendDomain(pts.map((p) => p.v), tiers, career ? null : seasonValue);
  const x = (i: number) => x0 + (pts.length > 1 ? (i / (pts.length - 1)) * (x1 - x0) : 0);
  const y = (v: number) => padT + (1 - (v - lo) / (hi - lo || 1)) * (plotB - padT);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const high = pts.reduce((a, b) => (b.v > a.v ? b : a), pts[0]);
  const low = pts.reduce((a, b) => (b.v < a.v ? b : a), pts[0]);
  // The high's number sits above its point and the low's below; a flat line has neither.
  const extremes = high && low && high !== low ? [{ p: high, dy: -9 }, { p: low, dy: 15 }] : [];
  const marks = career || !own ? [] : moves.map((m) => ({ m, i: pts.findIndex((p) => p.date >= m.date) })).filter((k) => k.i >= 0);
  const months = career ? [] : pts.length ? Array.from(new Set(pts.map((p) => p.date.slice(0, 7)))).map((ym) => ({ ym, i: pts.findIndex((p) => p.date.startsWith(ym)) })) : [];
  const bands = tierBands(tiers, lo, hi);
  const ticks = spacedTicks(tiers ? [tiers.star.dollars, tiers.starter.dollars, tiers.bench.dollars] : [Math.round(lo), Math.round((lo + hi) / 2), Math.round(hi)], y);
  const nSamples = Math.min(pts.length, 8);
  const samples: number[] = pts.length ? Array.from({ length: nSamples }, (_v, k) => Math.round((k / Math.max(1, nSamples - 1)) * (pts.length - 1))) : [];
  const lineName = career ? "Season Value" : mode === "season" ? (nightly ? "Player Value" : "Season to Date Pace") : `Last ${mode} Games`;
  const pick = (next: TrendMode) => { setMode(next); setTouched(null); };
  const pickYear = (next: number) => { setPicked(next); setTouched(null); };
  // Under a Career point: its year, as much of it as the room between two points allows.
  const years = career ? careerYearLabels(pts.map((p) => p.date), pts.length > 1 ? (x1 - x0) / (pts.length - 1) : x1 - x0) : [];
  const onPoint = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width > 0) setTouched(nearestPoint(((e.clientX - r.left) / r.width) * W, x0, x1, pts.length));
  };
  const tp = touched != null && pts.length >= 2 ? pts[touched] : undefined;
  const tipW = 144, tipH = 64;
  const tipLeft = tp && touched != null ? Math.min(Math.max(x(touched) - tipW / 2, x0), Math.max(x0, x1 - tipW)) : 0;
  const tipTop = tp ? (y(tp.v) + 14 + tipH > plotB ? Math.max(0, y(tp.v) - 14 - tipH) : y(tp.v) + 14) : 0;
  const halo = { paintOrder: "stroke" as const, stroke: CHART_SURFACE, strokeWidth: 3, strokeLinejoin: "round" as const };
  const Frame = inSeason ? InSeasonBox : Card;
  return (
    <div className={inSeason ? "flex flex-col gap-2.5 rounded-xl border border-border bg-card p-3.5" : "flex flex-col gap-3"} data-testid={inSeason ? "card-in-season-value" : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          {inSeason ? <span className="text-[12px] font-bold text-secondary dark:text-foreground">In Season: Rolling Value</span> : <span className="font-display text-[22px] leading-none">Value Trend</span>}
          {!career && yearOptions.length > 0 && year != null && (
            <select value={year} onChange={(e) => pickYear(Number(e.target.value))} aria-label="Season" data-testid="trend-year"
              className="h-8 rounded-md border border-border bg-background px-2 text-[13px] font-semibold tabular-nums text-foreground">
              {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          )}
        </div>
        {/* A phone has no room for five in a row: the three windows, then Season to Date and Career under them. */}
        {inSeason ? <div className="flex flex-wrap gap-2">{modes.map(([k, l]) => <CardChip key={k} on={mode === k} onClick={() => pick(k)}>{l}</CardChip>)}</div>
          : <div className="flex gap-1 rounded-full bg-muted p-1 max-sm:grid max-sm:w-full max-sm:grid-cols-6 max-sm:rounded-2xl max-sm:[&>button]:col-span-2 max-sm:[&>button:nth-child(n+4)]:col-span-3 max-sm:[&>button]:px-1">{modes.map(([k, l]) => <Pill key={k} active={mode === k} onClick={() => pick(k)}>{l}</Pill>)}</div>}
      </div>
      <Frame>
        <div ref={box} className="w-full" />
        {last && (
          <div className="mb-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-display text-[34px] leading-none">{money(last.v)}</span>
              {tiers && last.r != null && <span className="inline-flex items-center gap-1.5 rounded-full py-[3px] pl-2 pr-2.5 text-[12px] font-semibold text-[#132339]" style={{ background: TIER_FILLS[nowTier] }}><span className="h-2 w-2 rounded-[2px]" style={{ background: TIER_COLORS[nowTier] }} />{TIER_NAME[nowTier]}</span>}
            </div>
            <div className="mt-1 text-[12px] text-muted-foreground">{what}</div>
          </div>
        )}
        {pts.length < 2 ? (empty ? <div className={inSeason ? "flex min-h-[70px] items-center justify-center rounded-[10px] bg-muted px-3 text-center text-[12.5px] text-muted-foreground" : "py-6 text-center text-[13px] text-muted-foreground"} data-testid="trend-empty">{empty}</div> : null) : (
          <div className="relative">
            <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" style={{ touchAction: "pan-y" }} role="img" aria-label={career ? "Value by season on the league's tiers" : "Value over the season on the league's tiers"} onPointerDown={onPoint} onPointerMove={onPoint} onPointerLeave={(e) => { if (e.pointerType === "mouse") setTouched(null); }}>
              {bands.map((b) => <rect key={b.key} x={x0} y={y(b.top)} width={x1 - x0} height={Math.max(0, y(b.bottom) - y(b.top))} fill={TIER_FILLS[b.key]} />)}
              {tiers && ticks.map((t) => <line key={`c${t}`} x1={x0} x2={x1} y1={y(t)} y2={y(t)} stroke={CHART_SURFACE} strokeWidth="1.5" />)}
              {ticks.map((t) => <text key={t} x={x0 - 6} y={y(t) + 3.5} textAnchor="end" fontSize="10" fill={CHART_MUTED} style={{ fontVariantNumeric: "tabular-nums" }}>{money(t)}</text>)}
              {bands.map((b) => {
                const h = y(b.bottom) - y(b.top), lines = gutterLabelLines(h);
                if (!lines) return null;
                const mid = (y(b.top) + y(b.bottom)) / 2, gx = x1 + 8, ty = lines === 2 ? mid - 2 : mid + 3.5;
                return (
                  <g key={`g${b.key}`}>
                    <rect x={gx} y={ty - 7.5} width="3" height={lines === 2 ? 20 : 9} rx="1.5" fill={TIER_COLORS[b.key]} />
                    <text x={gx + 7} y={ty} fontSize="10.5" fontWeight="600" fill={CHART_INK}>{TIER_GUTTER_NAME[b.key]}</text>
                    {lines === 2 && <text x={gx + 7} y={ty + 11.5} fontSize="9.5" fill={CHART_MUTED}>{b.cutoff}</text>}
                  </g>
                );
              })}
              {months.map((mo) => (mo.i > 0 ? <line key={`m${mo.ym}`} x1={x(mo.i)} x2={x(mo.i)} y1={padT} y2={plotB} stroke={CHART_INK} strokeWidth="1" opacity="0.07" /> : null))}
              {seasonValue != null && mode !== "season" && !career && <line x1={x0} x2={x1} y1={y(seasonValue)} y2={y(seasonValue)} stroke={CHART_MUTED} strokeWidth="1.25" strokeDasharray="2 4" strokeLinecap="round" />}
              <path d={path} fill="none" stroke={CHART_LINE} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
              {marks.map(({ m, i }, k) => <circle key={k} cx={x(i)} cy={y(pts[i].v)} r="4.5" fill={m.kind === "trade" ? "hsl(var(--primary))" : m.kind === "release" ? "#d9a441" : CHART_LINE} stroke={CHART_SURFACE} strokeWidth="2"><title>{`${fmtDay(m.date)}: ${m.text}`}</title></circle>)}
              {extremes.map(({ p, dy }) => {
                const i = pts.indexOf(p), anchor = labelAnchor(x(i), x0, x1);
                return (
                  <g key={`e${dy}`}>
                    <circle cx={x(i)} cy={y(p.v)} r="3.5" fill={CHART_LINE} stroke={CHART_SURFACE} strokeWidth="2" />
                    <text x={x(i) + (anchor === "start" ? -2 : anchor === "end" ? 2 : 0)} y={y(p.v) + dy} textAnchor={anchor} fontSize="10.5" fontWeight="700" fill={CHART_INK} style={{ ...halo, fontVariantNumeric: "tabular-nums" }}>{money(p.v)}</text>
                  </g>
                );
              })}
              {last && <circle cx={x(pts.length - 1)} cy={y(last.v)} r="5" fill="hsl(var(--primary))" stroke={CHART_SURFACE} strokeWidth="2" />}
              {tp && touched != null && (
                <g>
                  <line x1={x(touched)} x2={x(touched)} y1={padT} y2={plotB} stroke={CHART_LINE} strokeWidth="1" opacity="0.55" />
                  <circle cx={x(touched)} cy={y(tp.v)} r="5" fill={CHART_LINE} stroke={CHART_SURFACE} strokeWidth="2" />
                </g>
              )}
              {!phone && (
                <g>
                  <line x1={x0} x2={x1} y1={plotB + 6} y2={plotB + 6} stroke="hsl(var(--border))" />
                  <text x={x0 - 6} y={plotB + 20} textAnchor="end" fontSize="10" fill={CHART_MUTED}>Rank</text>
                  {samples.map((i, k) => { const p = pts[i]; const tier = tierOf(p.r, tiers); const segW = (x1 - x0) / samples.length; return (
                    <g key={k}><text x={x0 + k * segW + 2} y={plotB + 20} fontSize="10" fontWeight={k === samples.length - 1 ? "700" : "400"} fill={k === samples.length - 1 ? CHART_INK : CHART_MUTED}>{p.r ?? ""}</text><rect x={x0 + k * segW + 2} y={plotB + 25} width={Math.max(6, segW - 6)} height="6" rx="3" fill={TIER_COLORS[tier]} /></g>
                  ); })}
                </g>
              )}
              {months.map((mo) => (x1 - x(mo.i) > 76 ? <text key={mo.ym} x={x(mo.i)} y={H - 5} textAnchor={mo.i > 0 ? "middle" : "start"} fontSize="10" fill={CHART_MUTED}>{new Date(mo.ym + "-15T12:00:00Z").toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })}</text> : null))}
              {career && pts.map((p, i) => (years[i] ? <text key={p.date} x={x(i)} y={H - 5} textAnchor={i === 0 ? "start" : i === pts.length - 1 ? "end" : "middle"} fontSize="10" fontWeight={i === pts.length - 1 ? "600" : "400"} fill={i === pts.length - 1 ? CHART_INK : CHART_MUTED} style={{ fontVariantNumeric: "tabular-nums" }}>{years[i]}</text> : null))}
              {last && !career && <text x={x1} y={H - 5} textAnchor="end" fontSize="10" fontWeight="600" fill={CHART_INK}>{fmtDay(last.date)}</text>}
            </svg>
            {tp && (
              <div className="pointer-events-none absolute rounded-lg bg-secondary px-2.5 py-1.5 text-[11px] leading-snug text-secondary-foreground shadow-lg" style={{ left: tipLeft, top: tipTop, width: tipW }}>
                <div className="opacity-75">{career ? careerRows.find((s) => String(s.season) === tp.date)?.label ?? tp.date : fmtDay(tp.date)}</div>
                <div className="text-[15px] font-bold">{money(tp.v)}</div>
                {tp.r != null && <div className="flex items-center gap-1.5">{tiers && <span className="h-[7px] w-[7px] shrink-0 rounded-[2px]" style={{ background: TIER_COLORS[tierOf(tp.r, tiers)] }} />}<span>{tiers ? `${TIER_NAME[tierOf(tp.r, tiers)]}, rank ${tp.r}` : `Rank ${tp.r}`}</span></div>}
              </div>
            )}
          </div>
        )}
        {pts.length >= 2 && (
          <div className="mt-2 flex flex-wrap gap-x-3.5 gap-y-1 text-[11px] text-muted-foreground">
            <TrendKey mark={<svg width="16" height="8" aria-hidden="true"><line x1="1" x2="15" y1="4" y2="4" stroke={CHART_LINE} strokeWidth="2" strokeLinecap="round" /></svg>}>{lineName}</TrendKey>
            <TrendKey mark={<svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="4" fill="hsl(var(--primary))" /></svg>}>Latest</TrendKey>
            {seasonValue != null && mode !== "season" && !career && <TrendKey mark={<svg width="16" height="8" aria-hidden="true"><line x1="1" x2="15" y1="4" y2="4" stroke={CHART_MUTED} strokeWidth="1.25" strokeDasharray="2 4" strokeLinecap="round" /></svg>}>Season Value, {money(seasonValue)}</TrendKey>}
            {marks.length > 0 && <TrendKey mark={<svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="3.5" fill={CHART_LINE} stroke={CHART_SURFACE} strokeWidth="1" /></svg>}>League Move</TrendKey>}
          </div>
        )}
        {pts.length >= 2 && (
          <div className="mt-2.5 grid grid-cols-4 gap-1.5 border-t border-border pt-2.5">
            <TrendStat label={career ? `${last.date} Rank` : own ? "Rank Now" : "Last Rank"} value={last.r ?? "-"} />
            <TrendStat label="Best" value={best.r ?? "-"} note={best.r != null ? when(best.date) : undefined} />
            <TrendStat label="Worst" value={worst.r ?? "-"} note={worst.r != null ? when(worst.date) : undefined} />
            {career ? <TrendStat label="Seasons" value={careerRows.length} /> : own ? <TrendStat label="Season" value={seasonRank ?? "-"} /> : <TrendStat label="Games" value={rolling.length} />}
          </div>
        )}
        {(pts.length >= 2 || !inSeason) && <div className="mt-2 text-[11.5px] leading-snug text-muted-foreground">{tiers ? "Tiers are cut where this league's roster slots fall. " : ""}{pts.length < 2 ? "" : phone ? `Touch the chart to read any ${career ? "season" : "day"}.` : `Hover over the chart to read any ${career ? "season" : "day"}. The track underneath is his rank at each point.`}</div>}
      </Frame>
      {career && careerRows.length > 0 && <div data-testid="trend-career-table"><RangeTable rows={careerRows} cols={cols} first="Season" /></div>}
    </div>
  );
}
