/**
 * The player card on a hosted league's desktop pages: a navy header
 * with his facts, one row of tabs under it, and each tab in the League tab's open frame. The rules and hooks
 * are that file's and the tabs' own, and this folder only lays them out.
 */
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fmtAge } from "@shared/baseball/playerAge";
import { bioFacts } from "@shared/baseball/playerBio";
import { VALUE_VIEW_COPY, VALUE_VIEWS } from "@shared/baseball/valueViews";
import { etClock } from "@shared/hosted/cardOverview";
import { salaryLine } from "@shared/hosted/keeperSalaryCap";
import { ordinal } from "@shared/hosted/ordinal";
import { DraftStatusTags } from "@/components/draft/DraftStatusTags";
import { FactLine } from "@/components/player/FactLine";
import { TeamBadge } from "@/components/ui/team-badge";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/errMsg";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { etToday, fmtDay, FOCUS, Loading, LoadError, posList, SmallButton } from "../AppShell";
import { TabBoundary } from "../cardTabs/parts";
import { InjuryStatusEditor } from "../InjuryTypes";
import { invalidateLeague } from "../leagueKeys";
import { InfoPop, LeagueFrameProvider } from "../leagueFrame";
import type { CardActions, CardPlayer } from "../PlayerCard";
import { draftFacts, money, overrideNoteLine, parkOptions, profileFacts, profileTabs, usePark, type ProfileTab } from "../PlayerProfile";
import { useProfileSource } from "../profileSource";
import { useSheetChrome } from "../Sheet";
import { useCardDrop } from "../useCardDrop";
import { isWatched, syncWatchlist, toggleWatch } from "../watchlist";
import { DeskOverview } from "./DeskOverview";
import { Sec } from "./parts";

const DeskStats = lazy(() => import("./DeskStats").then((m) => ({ default: m.DeskStats })));
const DeskGameLog = lazy(() => import("./DeskGameLog").then((m) => ({ default: m.DeskGameLog })));
const DeskSplits = lazy(() => import("./DeskSplits").then((m) => ({ default: m.DeskSplits })));
const DeskRankings = lazy(() => import("./DeskRankings").then((m) => ({ default: m.DeskRankings })));
const DeskValue = lazy(() => import("./DeskValue").then((m) => ({ default: m.DeskValue })));
const DeskKeeper = lazy(() => import("./DeskKeeper").then((m) => ({ default: m.DeskKeeper })));
const DeskContract = lazy(() => import("./DeskContract").then((m) => ({ default: m.DeskContract })));
const DeskMoves = lazy(() => import("./DeskMoves").then((m) => ({ default: m.DeskMoves })));
const DeskNews = lazy(() => import("./DeskNews").then((m) => ({ default: m.DeskNews })));
const DeskNotes = lazy(() => import("./DeskNotes").then((m) => ({ default: m.DeskNotes })));

/** On the navy header: a light outline, white words. */
const HEAD_BUTTON = `inline-flex h-7 items-center justify-center whitespace-nowrap rounded-md border border-[#7F90AE] text-[12px] font-semibold text-white hover:bg-white/10 ${FOCUS}`;
const GOOD = "text-[color:var(--brand-on-navy)]", BAD = "text-[#FFB4A8]";

function Fact({ label, value, extra, extraTone, after }: { label: string; value: string; extra?: string; extraTone?: string; after?: ReactNode }) {
  return <span className="inline-flex flex-wrap items-center gap-x-[5px]">{label} <b className="font-semibold text-white">{value}</b>{extra && <span className={extraTone}>{extra}</span>}{after}</span>;
}

export function DeskCard({ leagueId, myFranchiseId, playerId, name, actions, onClose }: { leagueId: string; myFranchiseId: string | null; playerId: string; name?: string; actions?: CardActions; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const panel = useRef<HTMLDivElement>(null);
  useSheetChrome(onClose, panel);
  const source = useProfileSource();
  const key = source.profileUrl(leagueId, playerId);
  const q = useQuery<any>({ queryKey: [key], staleTime: 60_000 });
  const d = q.data;
  const [tab, setTab] = useState<ProfileTab>("overview");
  const body = useRef<HTMLDivElement>(null);
  const open = (t: ProfileTab) => { setTab(t); body.current?.scrollTo({ top: 0 }); };
  const [watched, setWatched] = useState(() => isWatched(leagueId, playerId));
  useEffect(() => { void syncWatchlist(leagueId).then((ids) => setWatched(ids.has(playerId))); }, [leagueId, playerId]);
  const p: CardPlayer = { id: playerId, name: d?.player?.name ?? name ?? "Player", team: d?.player?.team, club: d?.player?.club, positions: d?.player?.positions ?? [] };
  const f = profileFacts(d, { myFranchiseId, source });
  const { dr, draftedBy, nextLine } = draftFacts(d, myFranchiseId);
  const done = () => { invalidateLeague(qc, leagueId); qc.invalidateQueries({ queryKey: [key] }); };
  const { park, busy } = usePark(leagueId, playerId, p.name, done);
  const cardDrop = useCardDrop({ leagueId, player: p, myRoster: d?.myRoster, onDone: () => { done(); onClose(); } });
  const today = etToday();
  const tonight = (d?.schedule ?? []).find((g: any) => g.date === today) ?? null;
  const tabs = profileTabs(d, source);
  const positions = posList(p.positions).join(", ");
  const watch = () => setWatched(toggleWatch(leagueId, playerId, (e) => { setWatched(isWatched(leagueId, playerId)); toast({ title: "Watch list not saved", description: errMsg(e), variant: "destructive" }); }));
  // His health, his place in tonight's lineup and the game, as one line.
  const game = f.drafting ? (nextLine ? `Next: ${nextLine}` : null)
    : tonight ? `${tonight.home ? "v" : "@"} ${tonight.opp}${tonight.start ? ` ${etClock(tonight.start)} ET` : ""}${tonight.probable ? `, ${tonight.probable}` : ""}` : null;
  const v = d?.values ?? null;

  return (
    <LeagueFrameProvider value="open">
    <div className="fixed inset-0 z-50 flex h-[100dvh] items-center justify-center bg-black/45 p-4 pb-[max(1rem,var(--fr-ad-footer-h,0px))]" onClick={onClose}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={p.name} onClick={(e) => e.stopPropagation()} data-testid="desk-player-card"
        className="flex h-[min(1100px,94vh)] w-full max-w-[1126px] flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl">
        <div className="shrink-0 bg-secondary px-6 pb-3.5 pt-4 text-white">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="m-0 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-display text-[38px] font-normal leading-none">
                {p.name}
                {p.team && <TeamBadge team={p.team} club={p.club} className="!px-1.5 !font-sans !text-[12px] !font-bold !leading-[19px] shadow-[0_0_0_1px_#7F90AE]" />}
                {(dr?.tags?.onIl || dr?.tags?.prospect) && <DraftStatusTags p={dr.tags} />}
              </h2>
              <div className="mt-[5px] text-[13px] text-[#D3DBE8]"><FactLine facts={[positions, ...bioFacts(d?.player?.age ? fmtAge(d.player.age) : null, d?.player?.bio)].filter(Boolean)} />{!d && <span aria-hidden>&nbsp;</span>}</div>
              {d?.override && <div className="mt-1 text-[12px] font-semibold" data-testid="text-player-override-note">{overrideNoteLine(d.override)}</div>}
            </div>
            <div className="shrink-0 text-right">
              <div className="flex justify-end gap-2">
                {HAS_PLAYER_PAGES && <Link href={`/player/${playerId}`} className={`${HEAD_BUTTON} px-3`} data-testid="link-full-player-page">Full Player Page</Link>}
                <button type="button" data-sheet-close onClick={onClose} aria-label="Close" className={`${HEAD_BUTTON} w-7 text-[17px] leading-none`}>×</button>
              </div>
              {d && <div className="mt-2 max-w-[460px] text-[12.5px]" data-testid="desk-card-status"><b className={f.healthy ? GOOD : BAD}>{f.inMinors ? "In the Minors" : f.statusLine}</b>{d.batting != null && ` · Batting ${ordinal(d.batting)}`}{game && ` · ${game}`}</div>}
            </div>
          </div>
          <div className="mt-[9px] flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-[#C3CDDD]" data-testid="desk-card-facts">
            {!d ? <span aria-hidden>&nbsp;</span> : <>
            <Fact label={d?.posRank ? `Rank ${d.posRank.pos}/Ov` : "Rank"} value={d?.posRank ? `${d.posRank.rank}/${v?.rank ?? "-"}` : v?.rank ? String(v.rank) : "-"} />
            <Fact label={VALUE_VIEW_COPY.gross.label} value={v ? money(v.dollars) : "-"} extra={d?.change14 != null ? `${money(d.change14, true)} in 14 d` : undefined} extraTone={d?.change14 < 0 ? BAD : GOOD} />
            {v?.rate != null && <Fact label={VALUE_VIEW_COPY.rate.label} value={money(v.rate)} />}
            {v?.net != null && <Fact label={VALUE_VIEW_COPY.net.label} value={money(v.net)} after={<span className="[&_button]:text-[#C3CDDD]"><InfoPop label="What Gross, Rate and Net mean">{VALUE_VIEWS.map((k) => <span key={k}><b>{VALUE_VIEW_COPY[k].label}</b> {VALUE_VIEW_COPY[k].note}</span>)}</InfoPop></span>} />}
            {!f.drafting && f.rostered && <Fact label={f.rostered.label} value={f.rostered.value} />}
            {f.drafting ? <Fact label="Drafted By" value={draftedBy} /> : <Fact label={f.ownerLabel} value={f.ownerValue} />}
            {d?.salary && <Fact label="Salary" value={salaryLine(d.salary.salary, d.salary.kept).replace(/^Salary /, "")} />}
            <Fact label="Eligible" value={positions || "-"} />
            {!f.drafting && source.leagueMoves && d?.moves?.length > 0 && <Fact label="Last Move" value={fmtDay(d.moves[0].date)} />}
            </>}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-x-3.5 border-b border-border px-6">
          {myFranchiseId && <button type="button" onClick={watch} aria-pressed={watched} aria-label={watched ? "Watching" : "Watch"} title={watched ? "Watching" : "Watch"} className={`w-5 text-center text-[18px] leading-none ${FOCUS} ${watched ? "text-primary" : "text-muted-foreground"}`}>{watched ? "★" : "☆"}</button>}
          {!f.drafting && <span className="flex flex-wrap items-center gap-2 py-1.5 empty:hidden [&_button]:h-7 [&_button]:px-3" data-testid="bar-player-moves">
            {f.free && myFranchiseId && actions?.add && <SmallButton onClick={() => { onClose(); actions.add!(p); }}>Add to My Team</SmallButton>}
            {d?.owner && !f.mine && myFranchiseId && !actions?.trade && actions?.tradeClosed && <span className="text-[12px] text-muted-foreground">{actions.tradeClosed}</span>}
            {d?.owner && !f.mine && myFranchiseId && actions?.trade && <SmallButton onClick={() => { onClose(); actions.trade!(p, d.owner.franchiseId); }}>Propose Trade</SmallButton>}
            {f.mine && !f.holdOnly && <SmallButton variant="outline" disabled={busy} onClick={cardDrop.open}>Drop</SmallButton>}
            {parkOptions(d, f).map((o) => <SmallButton key={o.slot} variant="outline" disabled={busy} onClick={() => park(o.slot)}>{o.label}</SmallButton>)}
            {source.actions?.(d, p)}
          </span>}
          <nav aria-label="Card tabs" className="ml-auto flex flex-wrap gap-x-5">
            {tabs.map((t) => <button key={t.key} type="button" onClick={() => open(t.key)} aria-current={tab === t.key ? "page" : undefined} className={`whitespace-nowrap border-b-2 pb-[10px] pt-3 text-[13px] font-semibold ${FOCUS} ${tab === t.key ? "border-primary text-secondary dark:text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{t.label}</button>)}
          </nav>
        </div>

        <div ref={body} className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-[18px]">
          {q.isLoading && <Loading pad="px-0" />}
          {q.error && <LoadError pad="px-0" error={q.error} retry={() => q.refetch()} />}
          {d && (
            <TabBoundary name={tabs.find((t) => t.key === tab)?.label ?? "Player"} resetKey={`${playerId}-${tab}`}>
              <Suspense fallback={<Loading pad="px-0" />}>
                <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
                  {tab === "overview" && <DeskOverview d={d} leagueId={leagueId} playerId={playerId} sevenYearUrl={source.sevenYearUrl(leagueId, playerId)} today={today} status={f.drafting ? draftedBy : f.ownerValue} ownerText={d.owner ? f.ownerValue : null} rostered={f.rostered} tabs={tabs.map((t) => t.key)} onTab={(t) => open(t as ProfileTab)} />}
                  {tab === "overview" && !!d.viewer?.injuryEditor && <Sec title="Injury Status" right="Commissioner"><div className="px-1 py-3"><InjuryStatusEditor leagueId={leagueId} playerId={playerId} current={f.tag} onSaved={done} /></div></Sec>}
                  {tab === "stats" && <DeskStats d={d} playerId={playerId} />}
                  {tab === "contract" && d.contract && <DeskContract leagueId={leagueId} playerId={playerId} />}
                  {tab === "keeper" && d.keeperOutlook && <DeskKeeper leagueId={leagueId} playerId={playerId} />}
                  {tab === "log" && <DeskGameLog d={d} playerId={playerId} />}
                  {tab === "splits" && <DeskSplits d={d} playerId={playerId} />}
                  {tab === "rankings" && <DeskRankings playerId={playerId} />}
                  {tab === "value" && <DeskValue d={d} careerUrl={source.careerUrl(leagueId, playerId)} frankUrl={source.frankUrl(leagueId, playerId)} trendUrl={source.trendUrl(leagueId, playerId)} />}
                  {tab === "moves" && source.movesUrl && <DeskMoves url={source.movesUrl(leagueId, playerId)} today={today} />}
                  {tab === "news" && <DeskNews playerId={playerId} />}
                  {tab === "notes" && <DeskNotes leagueId={leagueId} playerId={playerId} commissioner={!!d.viewer?.commissioner} />}
                </div>
              </Suspense>
            </TabBoundary>
          )}
        </div>
      </div>
      {cardDrop.sheet}
    </div>
    </LeagueFrameProvider>
  );
}
