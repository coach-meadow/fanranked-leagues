/**
 * Spec block `league` (League Home): the commissioner's note in full, once; the games line and the season picker; This
 * Week as one hero card (Bebas score, the categories in green for won and red for lost, Recap and Category Totals);
 * the top five of the standings with the playoff line; Lineup Grade; Dynasty Power as to-scale bars; Keeper Market's
 * two tiles and each team's best keeper as a player row; Recent Moves as plain sentences with a tag; More About the
 * League. Cards hide when they have nothing (Win Lines). Best Available and Live Games leave the home.
 *
 * Reads are today's (fun/DynastyLeague.tsx phone League tab): L/standings, L/matchups, L/scoreboard, L/history/seasons
 * (the season picker), L/lineup-grades, L/win-lines, L/keeper-outlook?view=power|market, L/transactions. A state the
 * spec does not draw (a past season, the season still being decided, a draft in the room) keeps today's League tab, and
 * today's own cards (setup checklist, import review, house vote, what's new, the Grand Prize, the Chopping Block, the
 * commissioner's editor) draw where today draws them, outside the kit's scope.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { matchupOrder, sideTotals } from "@shared/hosted/matchupOrder";
import { drawsCategoryLines } from "@shared/hosted/matchupPayload";
import { opponentsPerPeriodOf } from "@shared/hosted/standings";
import { currentSeasonLabel } from "@shared/hosted/seasonView";
import { lineupGradeOffered, missCostText, LINEUP_GRADE_PENDING, noMissLine } from "@shared/hosted/lineupGrade";
import { winLinesOffered } from "@shared/hosted/winLines";
import { keeperOutlookKind } from "@shared/hosted/keeperOutlook";
import { MARKET_BEST_ROWS } from "@shared/hosted/keeperBoards";
import { preDraftHiddenModules } from "@shared/hosted/preDraft";
import { guillotineOn } from "@shared/hosted/guillotine";
import { bestBallLeagueOn } from "@shared/hosted/bestBallLeague";
import { draftHubShows } from "@shared/hosted/draftHub";
import { isPitcherStat } from "@shared/hosted/scoringFormats";
import { leagueListRows, capScreenShows } from "../../../fun/leagueScreens";
import { openHistory } from "../../../fun/useHistoryRoute";
import { useHistoryIntent } from "../../../fun/historyQueries";
import { useLineupGrades } from "../../../fun/LineupGrade";
import { keeperMarketKey } from "../../../fun/KeeperMarket";
import { dynastyPowerKey } from "../../../fun/DynastyPower";
import { ChoppingBlock } from "../../../fun/ChoppingBlock";
import { CommissionerCard, GrandPrizeLeagueCard, ImportReview, RoomHouseVote, SetupChecklist, WhatsNewCard, WinLinesPanel } from "../../../fun/lazyParts";
import { catDayLine, catLabel, hitterLine, pitcherLine } from "../../../fun/rosterRow";
import { fmtPts, fmtStat, ordinal, posList } from "../../../fun/AppShell";
import { useLeagueScoring } from "../../../fun/leagueScoring";
import { HostedCard, HostedPlayerRow, HostedRoot, Kpis, PlayerList, SectionHead, Seg } from "../../primitives/HostedKit";
import { HostedIcon } from "../../icons";
import type { HostedScreenCtx, HostedScreenProps } from "../../types";
import { useLeagueData, withLive, type LeagueData } from "./reads";
import { LiveLine, weekLabelOf } from "./MatchupsScreen";
import { StandingsTable } from "./StandingsScreen";
import { CatTables, LinkRow, MoreLink, catRowsOf, winnersOf } from "./parts";
import { seasonButtonLabel, barWidth, dots, homeBoxClass, moveWords, shortDate, titleWords } from "./format";
import { toMove, verbOf, type Lookups } from "../../../fun/TransactionLedger";
import { splitCats } from "../../../fun/CatBoxes";
import { fmtIsoWeekday } from "@shared/hosted/etTime";

export function LeagueScreen({ ctx, today }: HostedScreenProps) {
  const sv = ctx.seasonView;
  const draftLive = ((ctx.meta?.drafts ?? []) as any[]).some((x) => x.status === "active" || x.status === "paused");
  // States the spec does not draw keep today's League tab whole: a past season's podium, the season still being
  // decided (its placeholders), a draft running in the room (DraftHub pinned on top).
  if (ctx.pastSeason != null || sv?.podiumAhead || sv?.deciding || draftLive) return <>{today}</>;
  return <LeagueHome ctx={ctx} />;
}

function LeagueHome({ ctx }: { ctx: HostedScreenCtx }) {
  const league = ctx.league ?? {};
  const data = useLeagueData(ctx);
  const historyIntent = useHistoryIntent(ctx.leagueId);
  const myId = ctx.myFranchiseId;
  const hidden = new Set(preDraftHiddenModules(ctx.meta?.preDraft));
  const keeperKind = keeperOutlookKind(league);
  const grades = !!myId && lineupGradeOffered(league);
  const winLines = !!myId && winLinesOffered(league);
  const note = ctx.meta?.note?.body ? ctx.meta.note : null;
  const chop = guillotineOn(league.settings);
  // The Standings row goes: the Standings section's Full Standings link opens it (spec). A guillotine league keeps it.
  const rows = leagueListRows({ capOn: capScreenShows(league.settings), draftLive: false, draftHub: draftHubShows(ctx.meta), h2h: ctx.h2h, grades, tradesOn: !bestBallLeagueOn(league.settings), preDraft: ctx.meta?.preDraft }).filter((r) => chop || !(r.kind === "screen" && r.key === "standings"));
  return (
    <>
      <HostedRoot>
        {note && (
          <div className="cnote-open">
            <b>Commissioner&apos;s Note</b>{note.body}
            {(note.byName || note.at) && <div className="xs" style={{ marginTop: 6 }}>{dots(note.byName ?? null, shortDate(note.at))}</div>}
          </div>
        )}
        <div className="pad" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: 8, alignItems: "center" }}>
          <LiveLine meta={ctx.meta} xs />
          <SeasonSelect ctx={ctx} />
        </div>
        {myId && ctx.h2h && <ThisWeek ctx={ctx} data={data} />}
      </HostedRoot>
      {winLines && <WinLinesHome ctx={ctx} data={data} />}
      {/* Today's setup and news cards, about today whichever season shows (each draws nothing when it has nothing). */}
      <ImportReview meta={ctx.meta} compact />
      <SetupChecklist leagueId={ctx.leagueId} state={league.state} isCommissioner={ctx.isCommissioner} compact onInvite={ctx.openInvite} />
      <RoomHouseVote leagueId={ctx.leagueId} settings={league.settings} hasTeam={!!myId} compact />
      <WhatsNewCard league={league} isCommissioner={ctx.isCommissioner} compact />
      {ctx.meta?.grandPrize && <div className="px-4 py-3"><GrandPrizeLeagueCard leagueId={ctx.leagueId} compact /></div>}
      {chop ? (<>
        <HostedRoot><SectionHead title="Chopping Block" /></HostedRoot>
        <ChoppingBlock leagueId={ctx.leagueId} myFranchiseId={myId} compact onTeam={ctx.openTeam} />
      </>) : (
        <HostedRoot>
          <SectionHead title="Standings" meta={<MoreLink label="Full Standings" onClick={() => ctx.openLeaguePage("standings")} />} />
          <StandingsTable ctx={ctx} data={data} limit={5} />
        </HostedRoot>
      )}
      <HostedRoot>
        {grades && <LineupGradeHome ctx={ctx} />}
        {keeperKind != null && !hidden.has("dynastyPower") && <DynastyPowerHome ctx={ctx} />}
        {keeperKind != null && !hidden.has("keeperMarket") && <KeeperMarketHome ctx={ctx} />}
        <RecentMovesHome ctx={ctx} data={data} />
      </HostedRoot>
      {/* The commissioner writes the note here (today's card); members read it once, in full, at the top. */}
      {ctx.isCommissioner && <CommissionerCard league={league} note={ctx.meta?.note ?? null} isCommissioner myName={myId ? data.fname(myId) : null} compact />}
      {/* No phone banner: the hosted shell runs ad-free (CODEMAP HostedFrame, useAdFreeWhile), so a slot would only hold 90px of blank. */}
      <HostedRoot>
        <div className="body">
          <SectionHead title="More About the League" meta="" />
          <HostedCard>
            {rows.map((row) => (
              <LinkRow key={row.kind === "screen" ? row.key : row.kind} label={row.label} intent={row.kind === "history" ? historyIntent : undefined}
                onClick={() => (row.kind === "screen" ? ctx.openLeaguePage(row.key) : openHistory({ view: "seasons" }))} />
            ))}
          </HostedCard>
        </div>
      </HostedRoot>
    </>
  );
}

/** The season picker (today's SeasonPicker) as the spec's select button: this season and the archive's. */
function SeasonSelect({ ctx }: { ctx: HostedScreenCtx }) {
  const v = ctx.seasonView;
  if (!v?.past?.length || v.selected == null) return null;
  const options = [{ value: "current", label: currentSeasonLabel(Number(ctx.league?.seasonYear)) }, ...v.past.map((s: any) => ({ value: String(s.season), label: s.label }))];
  const value = String(v.selected);
  const label = seasonButtonLabel(value === "current" ? Number(ctx.league?.seasonYear) : Number(value));
  return (
    <label className="sel" style={{ minHeight: 44, width: "auto", position: "relative" }}>
      {label}<span className="end"><HostedIcon name="down" size="s" /></span>
      <select aria-label="Season" value={value} onChange={(e) => v.setSelected?.(e.target.value === "current" ? "current" : Number(e.target.value))} style={{ position: "absolute", inset: 0, opacity: 0, width: "100%", cursor: "pointer" }}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

/** This Week (spec hero): the viewer's matchup with the score in Bebas, the categories in green (you won) and red
 *  (they did), and Recap and Category Totals in the footer. */
function ThisWeek({ ctx, data }: { ctx: HostedScreenCtx; data: LeagueData }) {
  const sctx = useLeagueScoring();
  const [open, setOpen] = useState(false);
  const myId = ctx.myFranchiseId!;
  const week = ctx.week;
  const m0 = data.matchups.find((m: any) => m.week === week && (m.franchiseA === myId || m.franchiseB === myId));
  if (!m0) return null;
  const m = withLive(data.live, m0);
  const { left, right, leftSide: mySide, rightSide } = matchupOrder(m, myId);
  const r = m.result;
  const tot = sideTotals(r);
  const pts = r?.kind === "h2h_points";
  const score = (s: "a" | "b") => (r && r.kind !== "bye" && tot ? (pts ? fmtPts(tot[s]) : String(tot[s])) : "-");
  const lead = tot ? (tot[mySide] > tot[rightSide] ? "me" : tot[rightSide] > tot[mySide] ? "them" : null) : null;
  const categories: string[] = Array.isArray(ctx.league?.settings?.scoring?.categories) ? ctx.league.settings.scoring.categories : [];
  const cats = categories.length > 0 && !pts && !!right && drawsCategoryLines(r, opponentsPerPeriodOf(ctx.league?.settings));
  const { hit, pit } = splitCats(categories, sctx);
  const w = winnersOf(r);
  const line = (fid: string | null) => (fid ? dots(data.placeOf(fid), data.recordOf(fid)) : "");
  const status = m.status === "final" ? "Final" : m.live ? "Live" : r ? "In Progress" : "Preview";
  const oppName = right ? data.fname(right) : "Bye";
  return (
    <>
      <SectionHead title="This Week" meta={<MoreLink label={`${weekLabelOf(data.matchups, week)} · All Matchups`} onClick={() => { ctx.setMatchView("week"); ctx.setTab("matchups"); }} />} />
      <HostedCard>
        <div className="mu">
          <div className="tn"><b>{data.fname(left)}</b><span>{line(left)}</span></div>
          <div><div className="s"><span className={lead === "me" ? "w" : undefined}>{score(mySide)}</span><i>-</i><span className={lead === "them" ? "w" : undefined}>{right ? score(rightSide) : "-"}</span></div><span className="st">{status}</span></div>
          <div className="tn" style={{ textAlign: "right" }}><b>{oppName}</b><span>{line(right)}</span></div>
        </div>
        {cats && !open && (<>
          <div className="cats" style={{ gridTemplateColumns: `repeat(${Math.max(hit.length, pit.length, 1)},minmax(0,1fr))` }}>
            {[...hit, ...(hit.length === pit.length ? pit : [])].map((c) => <span key={c} className={homeBoxClass(w[c], mySide) || undefined}>{catLabel(c, sctx)}</span>)}
          </div>
          {hit.length !== pit.length && pit.length > 0 && (
            <div className="cats" style={{ gridTemplateColumns: `repeat(${pit.length},minmax(0,1fr))` }}>{pit.map((c) => <span key={c} className={homeBoxClass(w[c], mySide) || undefined}>{catLabel(c, sctx)}</span>)}</div>
          )}
          <div className="xs" style={{ padding: "0 12px 10px" }}>Green: you won the category. Red: {oppName} did.</div>
        </>)}
        {cats && open && <CatTables rows={catRowsOf(r)} categories={categories} leftSide={mySide} leftName={data.fname(left)} rightName={oppName} sctx={sctx} />}
        {right && (
          <div className="cardf" style={{ gridTemplateColumns: cats ? "1fr 1fr" : "1fr" }}>
            <button type="button" onClick={() => ctx.openMatchup(m)}>{m.status === "final" ? "Recap" : m.live ? "Full Matchup" : "Preview"}</button>
            {cats && <button type="button" aria-expanded={open} onClick={() => setOpen((x) => !x)}>{open ? "Hide Totals" : "Category Totals"}</button>}
          </div>
        )}
      </HostedCard>
    </>
  );
}

/** Lineup Grade (today's LineupGradeCard): last week and the season against the best lineups, and the biggest miss. */
function LineupGradeHome({ ctx }: { ctx: HostedScreenCtx }) {
  const sctx = useLeagueScoring();
  const { data } = useLineupGrades(ctx.leagueId, ctx.myFranchiseId);
  if (!data?.applies) return null;
  const head = <SectionHead title="Lineup Grade" meta={<MoreLink label="Lineup Grades" onClick={() => ctx.openLeaguePage("grades")} />} />;
  const row = (data.rows ?? []).find((r: any) => r.franchiseId === ctx.myFranchiseId);
  if (!row || row.efficiency == null) return <>{head}<HostedCard><div className="onl" style={{ padding: "12px" }}>{LINEUP_GRADE_PENDING}</div></HostedCard></>;
  const pct = (e: number | null | undefined) => (e == null ? "-" : `${Math.round(e)}%`);
  const week = row.lastWeek;
  const miss = data.miss;
  const cost = missCostText(miss?.cost, (c: string) => catLabel(c, sctx));
  // A categories league reads the miss in its own categories (the server's stats); a points league the box line.
  const lineOf = (p: any) => { const cats = p.stats ? Object.keys(p.stats) : null; return p.stats && cats ? catDayLine({ played: true, pitcher: p.pitcher, box: p.line, stats: p.stats }, cats.filter((c) => isPitcherStat(c, sctx) === !!p.pitcher), fmtStat, sctx) : p.pitcher ? pitcherLine(p.line) : hitterLine(p.line); };
  return (
    <>
      {head}
      <HostedCard>
        <Kpis n={2} items={[{ value: pct(week?.efficiency), label: week ? `Week ${week.week} vs Your Best` : "No Finished Week Yet" }, { value: pct(row.efficiency), label: `Season · ${ordinal(row.rank)} of ${(data.rows ?? []).length}`, tone: "g" }]} />
        <div className="onl" style={{ padding: "0 12px 12px" }}>
          {miss ? <><b>Biggest miss:</b> {miss.sat?.name} sat {fmtIsoWeekday(miss.date)} ({lineOf(miss.sat)}) while {miss.started?.name} started ({lineOf(miss.started)}).{cost ? ` ${cost}` : ""}</> : week ? noMissLine(week.week) : null}
        </div>
      </HostedCard>
    </>
  );
}

/** Win Lines (today's WinLinesPanel), only when it has lines: the empty state no longer takes a card (spec). */
function WinLinesHome({ ctx, data }: { ctx: HostedScreenCtx; data: LeagueData }) {
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/win-lines?franchiseId=${ctx.myFranchiseId}`], staleTime: 60_000 });
  if (!q.data?.rows?.length) return null;
  return <WinLinesPanel leagueId={ctx.leagueId} franchiseId={ctx.myFranchiseId!} fname={data.fname} compact head={<HostedRoot><SectionHead title="Win Lines" /></HostedRoot>} />;
}

/** Dynasty Power (today's DynastyPowerCard): the first season's top five as bars to scale, you in green; the link opens
 *  every team and the other seasons in place. */
function DynastyPowerHome({ ctx }: { ctx: HostedScreenCtx }) {
  const { data } = useQuery<any>({ queryKey: [dynastyPowerKey(ctx.leagueId)], staleTime: 5 * 60_000 });
  const [all, setAll] = useState(false);
  const [season, setSeason] = useState<string | null>(null);
  if (!data?.available) return null;
  const p = data.power;
  const panels: any[] = p.panels ?? [];
  if (p.empty || !panels.length) return <><SectionHead title="Dynasty Power" meta={p.head} /><HostedCard><div className="onl" style={{ padding: 12 }}>{p.note}</div></HostedCard></>;
  const panel = panels.find((x) => String(x.season) === season) ?? panels[0];
  const bars: any[] = panel.bars ?? [];
  const top = bars.slice(0, 5);
  const mine = bars.find((b) => b.mine);
  const shown = all ? bars : mine && !top.includes(mine) ? [...top, mine] : top;
  const max = Number(bars[0]?.amount) || 1;
  const others = panels.slice(1).map((x) => x.title).join(", ");
  return (
    <>
      <SectionHead title="Dynasty Power" meta={`${panels[0].title} · Frank $ by Roster`} />
      <HostedCard>
        <div className="xs" style={{ padding: "10px 12px 4px" }}>{[p.mine, p.lead].filter(Boolean).join(" ")}</div>
        {all && panels.length > 1 && <div className="pad" style={{ padding: "6px 12px" }}><Seg items={panels.map((x) => ({ id: String(x.season), label: x.title }))} active={String(panel.season)} onChange={setSeason} /></div>}
        {shown.map((b) => (
          <div key={b.franchiseId} className={`trow${b.mine ? " me" : ""}`} style={{ gridTemplateColumns: "minmax(0,1fr) 120px 56px", minHeight: 40 }}>
            <span className="tn"><b>{b.name}</b></span>
            <span className="bar2"><i style={{ width: barWidth(Number(b.amount) || 0, max) }} /></span>
            <span className="num"><b>{b.label}</b></span>
          </div>
        ))}
        <button type="button" className="td link" style={{ gridTemplateColumns: "1fr", textAlign: "center", width: "100%" }} onClick={() => { setAll((x) => !x); setSeason(null); }}>
          {all ? "Show Top Five" : `All ${bars.length} Teams${others ? `, ${others}` : ""}`}
        </button>
      </HostedCard>
    </>
  );
}

/** Keeper Market (today's KeeperMarketCard): the two tiles, then each team's best keeper, yours always in green. */
function KeeperMarketHome({ ctx }: { ctx: HostedScreenCtx }) {
  const { data } = useQuery<any>({ queryKey: [keeperMarketKey(ctx.leagueId)], staleTime: 5 * 60_000 });
  const [all, setAll] = useState(false);
  if (!data?.available) return null;
  const m = data.market;
  const best = m.best;
  // The read orders them (shared/hosted/keeperOutlook.ts best.top / byValue): the best keepers, yours in its place.
  const list: any[] = best ? (all ? best.byValue ?? best.rows : best.top ?? best.rows.slice(0, MARKET_BEST_ROWS - 1)) : [];
  const unit = String(m.tiles?.find((t: any) => t.key === "value")?.sub ?? "").replace(/^Their /, "");
  return (
    <>
      <SectionHead title="Keeper Market" meta={titleWords(m.head)} />
      <Kpis n={Math.min(2, m.tiles.length) || 2} items={m.tiles.slice(0, 2).map((t: any) => ({ value: t.value, label: t.key === "value" ? t.sub ?? t.label : t.label, tone: t.tone === "pos" ? "g" : t.tone === "neg" ? "r" : undefined }))} />
      {m.note && <div className="onl" style={{ padding: "0 12px 8px" }}>{m.note}</div>}
      {m.inflation && <HostedCard><div className="onl" style={{ padding: 12 }}><b>{m.inflation.title}.</b> {m.inflation.body}</div></HostedCard>}
      {best && (<>
        <SectionHead level={3} title={best.title} meta={unit || undefined} />
        <PlayerList more={best.more ? (all ? "Show Fewer" : best.more) : undefined} onMore={() => setAll((x) => !x)}>
          {list.map((r: any) => (
            r.player ? (
              <HostedPlayerRow key={r.franchiseId} name={r.fullName ?? r.player} playerId={r.playerId} club={r.club} pos={r.positions?.length ? posList(r.positions).join(", ") : undefined} right={r.amount} me={!!r.mine}
                meta={[r.age ? `Age ${r.age}` : null, r.mine ? `${r.team} (You)` : r.team]} />
            ) : (
              // A team with no keeper marked: a quiet line under its name, not a player.
              <div key={r.franchiseId} className={`trow${r.mine ? " me" : ""}`} style={{ gridTemplateColumns: "minmax(0,1fr)" }}><div className="tn"><b>{r.mine ? `${r.team} (You)` : r.team}</b><span>No keepers marked</span></div></div>
            )
          ))}
        </PlayerList>
      </>)}
    </>
  );
}

/** Recent Moves (today's RecentMoves): the newest moves as plain sentences, each tagged Claim, Trade, Add or Drop. */
function RecentMovesHome({ ctx, data }: { ctx: HostedScreenCtx; data: LeagueData }) {
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/transactions`] });
  if (!q.data || q.data.ledger === false) return null;
  // Today's ledger cards (TransactionLedger toMove, verbOf), the newest three, worded the spec's way.
  const lk: Lookups = { players: q.data.players ?? {}, picks: q.data.picks ?? {} };
  const myFid: string | null = q.data.myFranchiseId ?? ctx.myFranchiseId ?? null;
  const moves = ((q.data.transactions ?? []) as any[]).slice(0, 3).map((t) => moveWords(toMove(t, (id) => data.fname(id), lk, myFid), t, verbOf(t).label));
  const bold = (teams: string[]): ReactNode => teams.length === 2 ? <><b>{teams[0]}</b> and <b>{teams[1]}</b></> : <b>{teams[0]}</b>;
  return (
    <>
      <SectionHead title="Recent Moves" meta={<MoreLink label="All Moves" onClick={() => ctx.openLeaguePage("transactions")} />} />
      <HostedCard>
        {moves.length === 0 ? <div className="onl" style={{ padding: 12 }}>No transactions yet. Adds, drops, waiver claims and trades show here.</div> : moves.map((mv, i) => (
          <div key={i} className="td" style={{ gridTemplateColumns: "minmax(0,1fr) auto", minHeight: 56 }}>
            <span>{bold(mv.teams)} {mv.verb}{mv.sub && <span className="xs" style={{ display: "block" }}>{mv.sub}</span>}</span>
            <span className={`tag${mv.trade ? " n" : ""}`}>{mv.tag}</span>
          </div>
        ))}
      </HostedCard>
    </>
  );
}
