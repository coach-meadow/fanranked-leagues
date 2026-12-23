/**
 * The league draft room's recap on Draft Complete (draft room overhaul, Nov 1 2026, board "Desktop: Draft Complete +
 * Recap"), for full-season league rooms: the navy hero band with the faint lattice (the meta line, "That's a Wrap",
 * the Draft Grade, Projected Finish and Best Value tiles, the category line) and the white share card beside it, then
 * League Grades and Your Draft in the site's table kit (the navy header band of the room's player table and the
 * /projections board). A phone stacks the same parts: the hero, the share card, the League and Board buttons, the tables.
 *
 * Display only: the parts and every number come from leagueRecapView.ts, fed by the server's draft grades, Frank's
 * projected standings (useRecapProjection, scored the league's way through liveRoomScoring) and the room's presence.
 * A part with no source is left out. Tables carry no colored position chips and no tinted grades.
 */
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Download, Link2, Share2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { getPlayerUrl } from "@/lib/player-utils";
import { DiamondLattice } from "@/components/DiamondLattice";
import { usePresence } from "@/components/draft/InTheRoomCard";
import { BandTh, Dash, KTable, Panel, PanelFoot, PanelHead, PanelNote, PlayerLine, PlayerTd, Tag, Td, TeamTd, Tr, LoadingRows, LoadFail } from "@/components/leagues/look/kit";
import { useRecapProjection } from "@/lib/mockDraft/useRecapProjection";
import { liveRoomScoring } from "@/lib/mockDraft/liveDraftState";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { draftRoomPathFor } from "@shared/hosted/funRules";
import type { DraftState } from "@shared/mockDraft/types";
import { leagueRecapView, type LeagueRecapInput, type RecapGrades, type RecapMineRow, type RecapPlayer, type RecapTile } from "./leagueRecapView";

export interface LeagueRecapProps {
  draftId: string;
  /** The room's finished board. */
  state: DraftState;
  draft: LeagueRecapInput["draft"];
  /** `scoring` is the league's settings.scoring, for Frank's projected finish. */
  league: LeagueRecapInput["league"] & { scoring?: unknown };
  myFranchiseId: string | null;
  phone: boolean;
  /** The league page, for Go to the League (phone; the desktop app bar carries it). */
  leagueHref: string | null;
  /** View Full Board (phone; the desktop app bar carries it): the room's Draft Board view. */
  onViewBoard: () => void;
}

/** Your Draft shows this many picks until See All. */
const FIRST_ROWS = 10;
/** The scorecard's grade green on navy (the mock recap's hero, MockDraftRecap). */
const GRADE_ON_NAVY = "text-[#9fd98a]";
/** The hero's buttons: white (Share Recap) and the outline pair (Copy Link, Download Image). */
const HERO_BTN = "inline-flex h-[38px] items-center gap-2 whitespace-nowrap rounded-lg px-4 text-[14px] focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-secondary disabled:opacity-60";
const HERO_BTN_WHITE = `${HERO_BTN} bg-white font-bold text-secondary hover:bg-white/90`;
const HERO_BTN_GHOST = `${HERO_BTN} border border-white/35 bg-transparent font-semibold text-white hover:bg-white/10`;
/** Go to the League, green: the desktop app bar's (LiveMockDraft) and, on a phone, under the hero. */
export const LEAGUE_BTN = "inline-flex h-[38px] items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-primary px-[18px] text-[14px] font-bold text-primary-foreground hover:bg-primary/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1";
/** View Full Board on a phone, beside it. */
const BOARD_BTN = "inline-flex h-[38px] items-center justify-center whitespace-nowrap rounded-lg border border-border bg-background px-4 text-[14px] font-semibold hover:bg-card focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary focus-visible:ring-offset-1";

/** Not a real player: a passed or forfeited pick, a pick asset. Those names are not links. */
const NOT_A_PLAYER = /^(pass|forfeit|pick|ffc):/;
function playerName(p: RecapPlayer): ReactNode {
  if (!HAS_PLAYER_PAGES || NOT_A_PLAYER.test(p.playerId)) return p.name;
  return <Link href={getPlayerUrl({ id: p.playerId, name: p.name, sport: "baseball" })} className="hover:underline">{p.name}</Link>;
}

function HeroTile({ tile, accent, testId }: { tile: RecapTile; accent?: boolean; testId: string }) {
  return (
    <div className="min-w-[150px] rounded-xl bg-white/[0.08] px-[18px] py-3.5 max-sm:min-w-0" data-testid={testId}>
      <div className="text-[12px] font-semibold text-white/75">{tile.label}</div>
      <div className={cn("font-display text-[40px] leading-none sm:text-[48px]", accent && GRADE_ON_NAVY)}>{tile.value}</div>
      <div className="text-[12px] text-white/75">{tile.note}</div>
    </div>
  );
}

type ShareStatus = "idle" | "copied" | "building" | "failed";

export function LeagueRecap({ draftId, state, draft, league, myFranchiseId, phone, leagueHref, onViewBoard }: LeagueRecapProps) {
  const grades = useQuery<RecapGrades>({ queryKey: [`/api/hosted/drafts/${draftId}/grades`], staleTime: 5 * 60_000 });
  const teams = usePresence(draftId, true);
  // Frank's projected standings, scored the league's way; a league the mock cannot score gets none (no tile, no column).
  const scoring = useMemo(() => liveRoomScoring(league.scoring), [league.scoring]);
  const projState = useMemo(() => (scoring ? { ...state, config: { ...state.config, scoring: scoring.scoring ?? undefined } } : state), [state, scoring]);
  const { projection } = useRecapProjection(projState, !!scoring && myFranchiseId != null);
  const view = useMemo(() => leagueRecapView({
    state, draft, league, myFranchiseId, grades: grades.data ?? null, managers: teams, projection,
  }), [state, draft, league, myFranchiseId, grades.data, teams, projection]);

  const [allPicks, setAllPicks] = useState(false);
  const [status, setStatus] = useState<ShareStatus>("idle");
  const cardRef = useRef<HTMLDivElement | null>(null);
  const flash = (s: ShareStatus) => { setStatus(s); setTimeout(() => setStatus((now) => (now === s ? "idle" : now)), 2500); };
  const roomUrl = () => `${window.location.origin}${draftRoomPathFor({ kind: league.kind }, draftId)}`;
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(roomUrl()); flash("copied"); } catch { flash("failed"); }
  };
  // Share Recap: the device's share sheet where there is one (phones), else the line and the link on the clipboard.
  const shareRecap = async () => {
    const url = roomUrl();
    const text = view.share?.text ?? league.name;
    if (typeof navigator.share === "function") {
      try { await navigator.share({ title: league.name, text, url }); } catch { /* the sheet was closed */ }
      return;
    }
    try { await navigator.clipboard.writeText(`${text} ${url}`); flash("copied"); } catch { flash("failed"); }
  };
  // Download Image: the share card as a PNG, drawn from the card on the page (html-to-image, as the player share card).
  const download = async () => {
    const node = cardRef.current;
    if (!node) return;
    setStatus("building");
    try {
      await document.fonts?.ready;
      const { toPng } = await import("html-to-image");
      const a = document.createElement("a");
      a.href = await toPng(node, { pixelRatio: 2 });
      a.download = `fanranked-draft-recap-${draftId.slice(0, 8)}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setStatus("idle");
    } catch {
      flash("failed");
    }
  };

  const tiles = (
    <div className={cn("gap-3.5", phone ? "grid grid-cols-2" : "flex flex-wrap")} data-testid="recap-tiles">
      {view.gradeTile && <HeroTile tile={view.gradeTile} accent testId="tile-grade" />}
      {view.finishTile && <HeroTile tile={view.finishTile} testId="tile-finish" />}
      {view.bestValue && (
        <div className={cn("min-w-[240px] flex-1 rounded-xl bg-white/[0.08] px-[18px] py-3.5", phone && "col-span-2 min-w-0")} data-testid="tile-best-value">
          <div className="text-[12px] font-semibold text-white/75">{view.bestValue.label}</div>
          <div className="mt-1 text-[18px] font-bold">{view.bestValue.title}</div>
          <div className="mt-1 text-[13px] leading-[1.45] text-white/85">{view.bestValue.line}</div>
        </div>
      )}
    </div>
  );

  const shareCard = view.share && (
    <div className="flex min-w-0 flex-col gap-3" data-testid="recap-share">
      <div className="text-[12px] font-semibold text-white/75">Share Card</div>
      <div ref={cardRef} className="flex w-full max-w-[520px] flex-col gap-4 rounded-[14px] bg-white px-[22px] py-5 text-secondary" data-testid="share-card">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="font-display text-[22px] leading-none">Fan<span className="text-primary">Ranked</span></span>
          <span className="text-[12px] font-semibold text-slate-500">{view.share.league}</span>
        </div>
        <div className="flex items-center gap-[18px]">
          {view.share.grade && <span className="font-display text-[72px] leading-none text-primary sm:text-[84px]">{view.share.grade}</span>}
          <div className="min-w-0">
            <div className="break-words font-display text-[26px] leading-none sm:text-[30px]">{view.share.team}</div>
            {view.share.finish && <div className="mt-1 text-[13px] text-slate-500">{view.share.finish}</div>}
          </div>
        </div>
        {view.share.picks.length > 0 && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {view.share.picks.map((p) => (
              <div key={p.pick} className="rounded-lg bg-slate-100 p-2">
                <div className="text-[11px] font-semibold text-slate-500">{p.pick}</div>
                <div className="break-words text-[13px] font-bold leading-tight">{p.name}</div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <button type="button" onClick={() => { void shareRecap(); }} className={HERO_BTN_WHITE} data-testid="button-share-recap"><Share2 className="h-4 w-4" aria-hidden />Share Recap</button>
        <button type="button" onClick={() => { void copyLink(); }} className={HERO_BTN_GHOST} data-testid="button-copy-link"><Link2 className="h-4 w-4" aria-hidden />{status === "copied" ? "Link Copied" : "Copy Link"}</button>
        <button type="button" onClick={() => { void download(); }} disabled={status === "building"} className={HERO_BTN_GHOST} data-testid="button-download-image"><Download className="h-4 w-4" aria-hidden />{status === "building" ? "Building Image" : "Download Image"}</button>
        {status === "failed" && <span className="text-[12px] text-white/85" role="status">That did not work. Try again.</span>}
      </div>
    </div>
  );

  const hero = (
    <section aria-label="Your recap" className="relative bg-secondary text-white [box-shadow:0_0_0_100vmax_hsl(var(--secondary))] [clip-path:inset(0_-100vmax)]" data-testid="recap-hero">
      <DiamondLattice onNavy bleed />
      <div className={cn("relative grid gap-6 py-6 min-[1200px]:grid-cols-[minmax(0,1fr)_minmax(0,520px)] min-[1200px]:gap-10 sm:py-7")}>
        <div className="flex min-w-0 flex-col gap-[18px]">
          <div>
            <div className="text-[13px] font-semibold text-white/75" data-testid="recap-meta">{view.meta}</div>
            <h2 className="mt-1 break-words font-display text-[34px] font-normal leading-none sm:text-[56px]" data-testid="recap-headline">{view.headline}</h2>
          </div>
          {(view.gradeTile || view.finishTile || view.bestValue) && tiles}
          {view.categories && (
            <div className="text-[14px] text-white/85" data-testid="recap-categories">
              {view.categories.strong && <>Strongest Categories: <strong className="font-bold text-white">{view.categories.strong}</strong></>}
              {view.categories.strong && view.categories.watch && " · "}
              {view.categories.watch && <>Watch: <strong className="font-bold text-white">{view.categories.watch}</strong></>}
            </div>
          )}
        </div>
        {shareCard}
      </div>
    </section>
  );

  const g = view.grades;
  const gradesPanel = (
    <Panel className="border-secondary/80" data-testid="recap-grades">
      <PanelHead title="League Grades" />
      {g ? (
        <>
          <PanelNote>{g.basisNote}</PanelNote>
          <KTable minWidth={phone ? 600 : undefined}>
            <thead>
              <tr className="bg-secondary text-secondary-foreground">
                <BandTh align="l" className="pl-4 md:pl-5">Team</BandTh>
                {g.managerCol && <BandTh align="l">Manager</BandTh>}
                <BandTh align="l">Grade</BandTh>
                {g.finishCol && <BandTh>Proj Finish</BandTh>}
                <BandTh align="l">Best Pick</BandTh>
              </tr>
            </thead>
            <tbody>
              {g.rows.map((r) => (
                <Tr key={r.franchiseId} mine={r.mine} data-testid={`recap-grade-${r.franchiseId}`} data-mine={r.mine ? "true" : undefined}>
                  <TeamTd mine={r.mine} className="whitespace-nowrap">{r.team}{r.mine ? " (You)" : ""}</TeamTd>
                  {g.managerCol && <Td align="l" muted>{r.manager ?? <Dash />}</Td>}
                  <Td align="l" bold>{r.grade || <Dash />}</Td>
                  {g.finishCol && <Td>{r.finish ?? <Dash />}</Td>}
                  <PlayerTd>{r.best ? <PlayerLine name={playerName(r.best)} team={r.best.team} sub={<span>Pick {r.best.pick}</span>} /> : <Dash />}</PlayerTd>
                </Tr>
              ))}
            </tbody>
          </KTable>
          {g.rows.length === 0 && <PanelFoot>No picks to grade yet.</PanelFoot>}
        </>
      ) : grades.isError ? <LoadFail what="League Grades" onRetry={() => { void grades.refetch(); }} /> : <LoadingRows rows={6} />}
    </Panel>
  );

  const m = view.mine;
  const mineRows: RecapMineRow[] = m ? (allPicks ? m.rows : m.rows.slice(0, FIRST_ROWS)) : [];
  const minePanel = m && (
    <Panel className="border-secondary/80" data-testid="recap-mine">
      <PanelHead title="Your Draft" right={<span className="text-[12px] text-muted-foreground" data-testid="recap-mine-note">{m.note}</span>} />
      <KTable>
        <thead>
          <tr className="bg-secondary text-secondary-foreground">
            <BandTh align="l" className="pl-4 md:pl-5">Pick</BandTh>
            <BandTh align="l">Pos</BandTh>
            <BandTh align="l" className="w-full">Player</BandTh>
            {m.valueCol && <BandTh title="Picks after the board had him, among the players drafted">vs Board</BandTh>}
          </tr>
        </thead>
        <tbody>
          {mineRows.map((r) => (
            <Tr key={r.pickNo} data-testid={`recap-pick-${r.pickNo}`}>
              <Td align="l" muted>{r.pick}</Td>
              <Td align="l" muted>{r.pos || <Dash />}</Td>
              <PlayerTd><PlayerLine name={playerName(r)} team={r.team} tags={r.keeper ? <Tag>Keeper</Tag> : null} /></PlayerTd>
              {m.valueCol && <Td tone={r.tone} data-testid={`recap-value-${r.pickNo}`}>{r.value ?? <Dash />}</Td>}
            </Tr>
          ))}
        </tbody>
      </KTable>
      <PanelFoot>
        {m.valueNote && <span>{m.valueNote}</span>}
        {!allPicks && m.rows.length > FIRST_ROWS && (
          <button type="button" onClick={() => setAllPicks(true)} className="text-[13px] font-semibold text-primary hover:underline" data-testid="recap-see-all">See All {m.rows.length} Picks</button>
        )}
      </PanelFoot>
    </Panel>
  );

  return (
    <div className="mb-5 space-y-5" data-testid="league-recap">
      {hero}
      {phone && (
        <div className="grid grid-cols-2 gap-2.5">
          {leagueHref && <Link href={leagueHref} className={LEAGUE_BTN} data-testid="recap-go-league">Go to the League<ArrowRight className="h-4 w-4" aria-hidden /></Link>}
          <button type="button" onClick={onViewBoard} className={BOARD_BTN} data-testid="recap-view-board">View Full Board</button>
        </div>
      )}
      <div className="grid items-start gap-5 min-[1100px]:grid-cols-[minmax(0,1fr)_420px]">
        {gradesPanel}
        {minePanel}
      </div>
    </div>
  );
}
