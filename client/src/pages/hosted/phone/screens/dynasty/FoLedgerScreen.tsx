/**
 * The Front Office for Keeper, Salary Cap and Dynasty leagues on phones, direction B "My Ledger". One team's books
 * first: the team switcher, its money by season (auction room, Frank $ kept, or Frank $ by season), one line that says
 * what the stage asks, then its players grouped (Keeping and Thrown Back, Kept, or by age), with Keep on the rows at the
 * keeper deadline, then Seasons and the stage's Pool. It sits inside today's Front Office tab row: the
 * league-wide tab (League Keepers, League Assets) puts every team on one line from In Season on (LedgerKit LeagueBoard,
 * part 1's) under today's tiles; the team's tab (My Keepers, or the Team View) is the ledger; the other tabs are today's.
 * A live draft lives only in the Draft Room: Open Draft Room sits over the draft tab. No contract years, so no year boxes.
 *
 * Data: today's reads and query keys, no new ones: GET L/front-office/keepers (every team's books, players and views,
 * through useFoEndpoints as today's Front Office reads it), L/front-office/dynasty, and for the pools L/fun/available
 * (today's Players board read). Keep and Save Keepers go through today's desk (KeeperTeamView useDesk: the what-if POST,
 * the keepers PUT); Watch through today's watch list. The stage, the strip, the groups, the board and every sentence come
 * from shared/hosted/foLedger.ts and foLedgerWords.ts.
 */
import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { sampleToday } from "@/lib/sampleMode";
import { boardSortOf, draftLive, nextBoardSort, sortBoard, type Board, type BoardRow, type BoardSort } from "@shared/hosted/dynastyLedger";
import { etToday } from "@shared/hosted/etTime";
import type { DfoPlayer, DynastyFrontOffice as DynastyPage } from "@shared/hosted/foDynastyTypes";
import type { KeeperFrontOffice as KeeperPage, KfoPlayer, KfoRosterRow, KfoTeam } from "@shared/hosted/foKeeperTypes";
import {
  assetGroups, assetSeasons, assetsBoard, assetsHasPool, assetsStageOf, assetsStrip, earnedLine, foHasLeague, foViews, isSalary, keepAction,
  keeperBoard, keeperGroups, keeperHasPool, keeperSeasons, keeperStageOf, keeperStrip, keepersWhat, poolUrl, prospectPool, topAssets, valuePool,
  type AssetsStage, type FoStripCell, type KeeperMoney, type KeeperStage,
} from "@shared/hosted/foLedger";
import {
  assetsChecklist, assetsLine, assetsMeta, assetsStageName, dayFromIso, emptyPlayers, foRoomLine, keeperChecklist, keeperHead, keeperLine, keeperStageName, nextKeeperDeadline,
  poolHead, type DayAway,
} from "@shared/hosted/foLedgerWords";
import { fmtMoney, fmtValue } from "@shared/hosted/money";
import { posList } from "@shared/hosted/playerPositions";
import { useFoEndpoints, useFoPage } from "../../../fun/frontOffice/foEndpoints";
import { DYNASTY_VIEWS, KEEPER_VIEWS } from "../../../fun/frontOffice/foRoute";
import { useFoPlace, writeFoPlace } from "../../../fun/frontOffice/useFoRoute";
import type { DfoProps } from "../../../fun/frontOffice/dynasty/dfoParts";
import type { KfoProps } from "../../../fun/frontOffice/keeper/kfoProps";
import { useDesk } from "../../../fun/frontOffice/keeper/KeeperTeamView";
import { HostedCard, HostedPlayerRow, HostedRoot, SectionHead, Seg, type RowAction } from "../../primitives/HostedKit";
import {
  EmptyCard, GroupCard, JobHead, LeagueBoard, LedgerHead, LedgerTeamsSheet, RoomRow, SeasonsCard, StageRow, useWatchAction,
  type LedgerStripCell,
} from "../../primitives/LedgerKit";
import { HostedSheet } from "../../shell/HostedSheet";
import { seasonsLine } from "../frontOffice/foWords";
import { KeeperBody, KeeperTiles } from "../frontOffice/KeeperFoScreen";
import { AssetTiles, DynastyBody } from "../frontOffice/DynastyFoScreen";
import { ageText } from "../player/cardModel";
import type { HostedScreenProps } from "../../types";
import "./dynasty.css";
import "./foLedger.css";
import { FoWaiting } from "../frontOffice/FoParts";
import { type StageLine } from "@shared/hosted/dynastyLedgerWords";

/** The top players under another team's row and on its ledger. */
const TOP_N = 8;
/** Rows a pool read asks for on each side, the rows the Pool view lists, and the rows its sheet
 *  lists.
 */
const POOL_PAGE = 20;
const POOL_ROWS = 30;
const SHEET_ROWS = 8;
const DYN_SHEET_ROWS = 5;

type Ctx = HostedScreenProps["ctx"];

// ── Shared pieces ────────────────────────────────────────────────────────────

/** A player on GET /fun/available (the pool rows read only these). */
interface AvailRow { id: string; name: string; team?: string | null; positions?: string[]; age?: number | null; dollars?: number | null; consensusRank?: number | null; eta?: string | null; milb?: { level?: string | null; line?: string | null } | null }

function CheckList({ items }: { items: { title: string; line: string; ok: boolean }[] }) {
  return <HostedCard>{items.map((c) => <div key={c.title} className="chk"><i className={c.ok ? "ok" : undefined} /><span>{c.title}<span className="d">{c.line}</span></span></div>)}</HostedCard>;
}

/** The strip's cells as the head draws them. */
const stripCells = (cells: readonly FoStripCell[]): LedgerStripCell[] => cells.map((c) => ({ key: c.head, head: c.head, value: c.value, label: c.label, on: c.on }));

/** The two pool reads (hitters, pitchers) for a stage that lists one; nothing is read otherwise. */
function usePool(leagueId: string, on: boolean, minors: boolean) {
  const h = useQuery<{ players?: AvailRow[] }>({ queryKey: [poolUrl(leagueId, { slot: "H", minors, size: POOL_PAGE })], enabled: on });
  const p = useQuery<{ players?: AvailRow[] }>({ queryKey: [poolUrl(leagueId, { slot: "P", minors, size: POOL_PAGE })], enabled: on });
  const lists = [h.data?.players, p.data?.players];
  return { loading: on && (h.isLoading || p.isLoading), rows: minors ? prospectPool(lists, POOL_ROWS) : valuePool(lists, POOL_ROWS) };
}

// ── Keeper and Salary Cap ────────────────────────────────────────────────────

/**
 * The keeper Front Office in today's tab row: the tab picked
 * is today's place in the link (?view=, team). League Keepers draws the League view (from In Season on), My Keepers (or
 * the Team View, for a reader with no team) the team's ledger, and a live draft puts Open Draft Room over the first draft
 * tab. Every other tab, and League Keepers before the first draft or while it is live, is today's.
 */
export function KeeperLedgerScreen({ ctx }: HostedScreenProps) {
  const [place, setPlace] = useFoPlace(KEEPER_VIEWS);
  useEffect(() => { writeFoPlace(KEEPER_VIEWS, {}); }, []);
  const ep = useFoEndpoints();
  const pageKey = ep.pageUrl(ctx.leagueId, "keeper");
  const q = useFoPage<KeeperPage>(ctx.leagueId, "keeper");
  if (q.isLoading || q.error || !q.data) return <FoWaiting loading={q.isLoading} onRetry={() => { void q.refetch(); }} />;
  const page = q.data;
  const stage = keeperStageOf({ drafts: ctx.meta?.drafts ?? [], rostered: page.players.length > 0, offseason: ctx.offseason, open: page.deadline.open, locked: page.shape.locked });
  const base = page.teams.find((t) => t.mine) ?? page.teams[0];
  const draft = ctx.meta?.drafts?.find(draftLive) ?? null;
  const room = stage === "draft" ? foRoomLine({ kind: "keeper", auction: page.shape.draft === "auction", startup: page.players.length === 0, startedAt: draft?.scheduledAt ?? null }) : null;
  const ledger = (fo: KfoProps, tab: LedgerTab) => (base
    ? <KeeperLedger key={`${tab}:${base.franchiseId}`} ctx={ctx} page={page} pageKey={pageKey} base={base} stage={stage} tab={tab} teamId={fo.teamId}
        onTeam={(team, open) => fo.setPlace(open ? { view: "mine", team } : { team }, { push: true })} />
    : undefined);
  return (
    <KeeperBody page={page} leagueId={ctx.leagueId} place={place} setPlace={setPlace} slots={{
      league: (fo) => (foHasLeague(stage) && page.teams.length > 1 ? ledger(fo, "league") : undefined),
      mine: (fo) => ledger(fo, "mine"),
      draftTop: room ? <HostedRoot className="dlg"><RoomRow head={room.head} when={room.when} draftId={draft?.id ?? null} /></HostedRoot> : undefined,
    }} />
  );
}

type Sheet = null | "job" | "teams";
/** Which of the two tabs the ledger draws: the league-wide tab's board, or one team's ledger. */
type LedgerTab = "league" | "mine";
/** The team in view (today's `team` in the link) and how to change it: `open` also moves to the team's tab. */
interface TabProps { tab: LedgerTab; teamId: string; onTeam: (team: string | null, open?: boolean) => void }

type LedgerTeam = { franchiseId: string; name: string; mine: boolean };
interface LedgerProps {
  tab: LedgerTab;
  onTeam: TabProps["onTeam"];
  /** The reader's team (the first team for a reader with none), and the team in view. */
  base: LedgerTeam;
  team: LedgerTeam;
  teams: readonly LedgerTeam[];
  /** The reader has a team here, so another team's ledger offers Back to Mine. */
  hasMine: boolean;
  today: string;
  /** What the stage asks, over the board and over the reader's own ledger; null: nothing. */
  line: StageLine | null;
  stageName: string;
  strip: readonly FoStripCell[];
  tiles: ReactNode;
  board: Board;
  expand: (r: BoardRow) => { what: string; body: ReactNode };
  views: { id: string; label: string }[];
  /** The Seasons view's table; null while nobody is rostered. */
  seasons: { head: readonly string[]; rows: readonly (readonly string[])[] } | null;
  /** What each view, and the What to Do sheet, draws. Called only when it shows. */
  bodies: { players: () => ReactNode; pool: () => ReactNode; job: () => ReactNode };
  /** The What to Do sheet's button (Save Keepers). */
  jobFoot?: ReactNode;
}

/** The ledger's frame, the same for a keeper and a dynasty league: the league tab's board, or one team's head, stage line
 *  and views, and the two sheets. */
function Ledger({ tab, onTeam, base, team, teams, hasMine, today, line, stageName, strip, tiles, board, expand, views, seasons, bodies, jobFoot }: LedgerProps) {
  const [view, setView] = useState("players");
  const [open, setOpen] = useState<string | null>(null);
  const [sortPick, setSortPick] = useState<BoardSort | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const other = !team.mine;
  const sort = boardSortOf(board, sortPick);
  const viewOn = views.some((v) => v.id === view) ? view : "players";
  const stageRow = line && <StageRow line={line} onJob={() => setSheet("job")} />;
  return (
    <HostedRoot className="dlg" testId="fo-ledger">
      {tab === "league" ? (<>
        {stageRow}
        {tiles}
        <LeagueBoard board={board} rows={sortBoard(board.rows, sort)} sort={sort} onSort={(k) => setSortPick(nextBoardSort(sort, k))} open={open} onToggle={(id) => setOpen(open === id ? null : id)} expand={expand}
          onLedger={(r) => { setOpen(null); setSheet(null); onTeam(r.id === base.franchiseId ? null : r.id, true); }} />
      </>) : (<>
        <LedgerHead name={team.name} other={other} stageName={stageName} today={today} strip={stripCells(strip)}
          onTeams={() => setSheet("teams")} onMine={hasMine ? () => { onTeam(null); setView("players"); } : null} />
        {!other && stageRow}
        <Seg items={views} active={viewOn} onChange={setView} />
        {viewOn === "players" && bodies.players()}
        {viewOn === "seasons" && (<>
          <SectionHead title={other ? "Their Seasons" : "My Seasons"} level={3} meta="" />
          {seasons ? <SeasonsCard table={seasons} /> : <EmptyCard>No seasons on the books yet. They start when the draft fills the roster.</EmptyCard>}
        </>)}
        {viewOn === "pool" && bodies.pool()}
      </>)}
      <div style={{ height: 10 }} />
      {sheet === "job" && line && (
        <HostedRoot className="hp-layer">
          <HostedSheet title={line.k} onClose={() => setSheet(null)} foot={jobFoot}><div className="dlg">{bodies.job()}</div></HostedSheet>
        </HostedRoot>
      )}
      {sheet === "teams" && <LedgerTeamsSheet teams={teams.map((t) => ({ id: t.franchiseId, name: t.name, mine: t.mine }))} on={team.franchiseId}
        onPick={(id, isMine) => { onTeam(isMine ? null : id); setView("players"); setSheet(null); }} onClose={() => setSheet(null)} />}
    </HostedRoot>
  );
}

function KeeperLedger({ ctx, page, pageKey, base, stage, tab, teamId, onTeam }: { ctx: Ctx; page: KeeperPage; pageKey: string; base: KfoTeam; stage: KeeperStage } & TabProps) {
  const today = sampleToday() ?? etToday();
  const { shape, unit } = page;
  const m: KeeperMoney = { cost: shape.cost, values: shape.values, unit };
  const salary = isSalary(m);
  const auction = shape.draft === "auction";
  const mine = page.teams.find((t) => t.mine) ?? null;
  const baseView = page.views[base.franchiseId];
  const desk = useDesk({ leagueId: ctx.leagueId, pageKey }, base, baseView);
  const rostered = page.players.length > 0;
  const watch = useWatchAction(ctx.leagueId);
  const pool = usePool(ctx.leagueId, stage === "pre", false);
  const kd = stage === "kd" && !!mine && baseView?.canSave;
  // At the deadline your own books follow the Keep buttons (the desk's last answer); every other figure is the read's.
  const meNow = kd ? desk.team : base;
  const teams = page.teams.map((t) => (t.franchiseId === meNow.franchiseId ? meNow : t));
  const team = teams.find((t) => t.franchiseId === teamId) ?? meNow;
  const other = !team.mine;
  const byId = new Map(page.players.map((p) => [p.playerId, p] as const));
  const b0 = meNow.books[0];

  // ── Words ────────────────────────────────────────────────────────────────
  const calKd: string | null = ctx.league?.settings?.calendar?.keeperDeadline ?? ctx.league?.calendar?.keeperDeadline ?? null;
  const deadline: DayAway | null = stage === "in"
    ? nextKeeperDeadline(calKd, today)
    : page.deadline.day ? { day: page.deadline.day, away: page.deadline.away } : null;
  const draftDate = page.dates.find((d) => d.key === "draftDate");
  const draftDay: DayAway | null = draftDate ? { day: draftDate.day, away: draftDate.away } : dayFromIso(ctx.meta?.draft?.draftAt ?? null, today);
  const view0 = kd ? desk.view : baseView;
  const line = stage === "draft" ? null : keeperLine({
    stage, cost: shape.cost, values: shape.values, auction, season: page.season, count: shape.count,
    countLine: view0?.countLine ?? "", suggestLine: view0?.suggestLine ?? "",
    kept: b0?.n ?? 0, keptValue: b0?.value ?? null, room: b0?.room ?? null, spots: b0?.spots ?? 0, maxBid: b0?.maxBid ?? null,
    slot: meNow.slot, teams: page.teams.length, rounds: shape.rounds, deadline, draft: draftDay,
    inflation: page.tiles.find((t) => t.key === "inflation")?.sub ?? null, unit,
  });
  const head = keeperHead({ stage, season: page.season, salary, values: shape.values });

  // ── Rows ─────────────────────────────────────────────────────────────────
  const figure = (r: KfoRosterRow) => (salary ? r.cost ?? "-" : shape.values ? fmtValue(r.value, unit) : undefined);
  const row = (r: KfoRosterRow, act?: RowAction) => {
    const p = byId.get(r.playerId);
    if (!p) return null;
    return (
      <HostedPlayerRow key={r.playerId} name={p.name} playerId={p.playerId} club={p.mlbTeam} pos={posList(p.positions).join(", ")}
        meta={[ageText(p.age), shape.cost === "pick" ? r.cost : null]} right={figure(r)}
        detail={shape.earned ? earnedLine(p.earned, page.baseSeason, unit) : undefined} act={act} />
    );
  };
  const keepAct = (r: KfoRosterRow): RowAction => {
    const p = byId.get(r.playerId);
    const kept = desk.keep.has(r.playerId);
    const a = keepAction({ kept, cannot: r.cannotKeep, keeping: desk.keep.size, count: shape.count });
    return { ...a, disabled: a.kind === "off" || desk.saving, onClick: a.kind === "off" ? undefined : () => desk.toggle(r.playerId), ariaLabel: r.cannotKeep ? `${p?.name}: ${r.cannotKeep}` : `${kept ? "Throw back" : "Keep"} ${p?.name ?? ""}` };
  };
  const rosterOf = (t: KfoTeam) => page.views[t.franchiseId]?.roster ?? [];
  const keptOf = (t: KfoTeam) => rosterOf(t).filter((r) => r.on);
  const myGroups = (withActs: boolean) => keeperGroups(rosterOf(base), { stage, set: base.set, count: shape.count, keptNow: kd ? desk.keep.size : undefined })
    .map((g) => ({ key: g.key, title: g.title, sub: g.sub, rows: g.rows.map((r) => row(r, withActs ? keepAct(r) : undefined)) }));
  const saveNow = <button type="button" className="btn full" disabled={!!desk.view.problem || desk.saving} onClick={desk.save}>{desk.saving ? "Saving" : desk.saved ? "Saved" : "Save Keepers"}</button>;
  const saveButton = kd && (
    <>
      {desk.view.problem && <div className="onl hp5-bad">{desk.view.problem}</div>}
      <div className="pad" style={{ padding: "12px 10px 0" }}>{saveNow}</div>
    </>
  );

  const poolHeads = poolHead({ kind: "keeper", stage, season: page.season });
  const poolRows = (n = POOL_ROWS): ReactNode[] => {
    if (stage === "next") {
      return page.pool.playerIds.slice(0, n).flatMap((id) => {
        const p: KfoPlayer | undefined = byId.get(id);
        if (!p) return [];
        const from = page.teams.find((t) => t.franchiseId === p.franchiseId)?.name;
        const detail = auction ? (p.price != null ? `Projected Price ${fmtMoney(p.price, unit)}` : undefined) : p.pick ? `Projected Pick ${p.pick}` : undefined;
        return [<HostedPlayerRow key={id} name={p.name} playerId={p.playerId} club={p.mlbTeam} pos={posList(p.positions).join(", ")} meta={[ageText(p.age), from ? `From ${from}` : null]}
          right={shape.values ? fmtValue(p.seasons[0]?.value ?? null, unit) : undefined} detail={detail} act={watch(p.playerId, p.name)} />];
      });
    }
    return pool.rows.slice(0, n).map((p) => (
      <HostedPlayerRow key={p.id} name={p.name} playerId={p.id} club={p.team} pos={posList(p.positions ?? []).join(", ")} meta={[ageText(p.age)]}
        right={fmtValue(p.dollars ?? null, unit)} act={watch(p.id, p.name)} />
    ));
  };
  const hasPool = keeperHasPool(stage) && (stage === "next" ? page.pool.playerIds.length > 0 : pool.rows.length > 0);

  // ── Bodies ───────────────────────────────────────────────────────────────
  const playersBody = () => {
    if (other) {
      const kept = keptOf(team);
      return kept.length
        ? (<><SectionHead title={keepersWhat(team.set, kept.length)} meta={head.meta} level={3} /><HostedCard>{kept.map((r) => row(r))}</HostedCard></>)
        : <EmptyCard top>{`${team.setLine}. ${team.pickerLine}.`}</EmptyCard>;
    }
    const groups = myGroups(!!kd);
    return (<>
      <SectionHead title={head.title} meta={head.meta} level={3} />
      {groups.length ? <GroupCard groups={groups} /> : <EmptyCard>{emptyPlayers("keeper", stage)}</EmptyCard>}
      {saveButton}
    </>);
  };
  const poolBody = () => (<>
    <SectionHead title={poolHeads.title} meta={poolHeads.meta} level={3} />
    <HostedCard>{poolRows()}</HostedCard>
  </>);
  const jobBody = () => {
    if (!line) return null;
    if (stage === "kd") return (<><JobHead line={line} /><GroupCard groups={myGroups(!!kd)} /></>);
    if (stage === "in") {
      const kept = keptOf(base);
      return (<><JobHead line={line} />{kept.length > 0 && (<><SectionHead title={salary ? "Suggested Keepers" : "Your Keepers"} meta={head.meta} level={3} /><HostedCard>{kept.map((r) => row(r))}</HostedCard></>)}</>);
    }
    return (<>
      <JobHead line={line} />
      {stage === "pre" && <CheckList items={keeperChecklist({ cost: shape.cost, auction, room: b0?.room ?? null, rounds: shape.rounds, count: shape.count, slot: base.slot, teams: page.teams.length, unit })} />}
      {hasPool && (<><SectionHead title={poolHeads.short} meta={poolHeads.meta} level={3} /><HostedCard>{poolRows(SHEET_ROWS)}</HostedCard></>)}
    </>);
  };

  // ── The League view ──────────────────────────────────────────────────────
  const board = keeperBoard({ teams, m, declared: stage === "kd", auction });
  const expand = (r: BoardRow) => {
    const t = teams.find((x) => x.franchiseId === r.id)!;
    const kept = keptOf(t);
    return { what: keepersWhat(t.set, kept.length), body: kept.length ? kept.map((k) => row(k)) : <div className="ph-help">{`${t.setLine}.`}</div> };
  };
  const strip = other ? [] : keeperStrip(meNow.books, m, { stage, season: page.season, slot: meNow.slot, count: shape.count });
  return (
    <Ledger tab={tab} base={base} teams={page.teams} team={team} hasMine={!!mine} onTeam={onTeam} today={today} line={line} stageName={keeperStageName(stage, auction)} strip={strip}
      tiles={<KeeperTiles page={page} />} board={board} expand={expand} views={foViews({ kind: "keeper", other, pool: !other && hasPool })}
      seasons={rostered ? keeperSeasons(team.books, m) : null} bodies={{ players: playersBody,  pool: poolBody, job: jobBody }} jobFoot={stage === "kd" && kd ? saveNow : undefined} />
  );
}

// ── Dynasty ──────────────────────────────────────────────────────────────────

/**
 * The dynasty Front Office in today's tab row: League Assets draws the League view (from In Season on), the Team View
 * (the closest to a "my" tab: it opens on your team) the team's ledger, and a live draft puts Open Draft Room over Draft
 * Picks. Every other tab, and League Assets before the first draft or while it is live, is today's.
 */
export function AssetsLedgerScreen({ ctx }: HostedScreenProps) {
  const [place, setPlace] = useFoPlace(DYNASTY_VIEWS);
  useEffect(() => { writeFoPlace(DYNASTY_VIEWS, {}); }, []);
  const q = useFoPage<DynastyPage>(ctx.leagueId, "dynasty");
  if (q.isLoading || q.error || !q.data) return <FoWaiting loading={q.isLoading} onRetry={() => { void q.refetch(); }} />;
  const page = q.data;
  const stage = assetsStageOf({ drafts: ctx.meta?.drafts ?? [], rostered: page.players.length > 0, offseason: ctx.offseason });
  const draft = ctx.meta?.drafts?.find(draftLive) ?? null;
  const room = stage === "draft" ? foRoomLine({ kind: "dynasty", auction: false, startup: page.players.length === 0, startedAt: draft?.scheduledAt ?? null }) : null;
  const ledger = (fo: DfoProps, tab: LedgerTab) => (
    <AssetsLedger key={tab} ctx={ctx} page={page} stage={stage} tab={tab} teamId={fo.teamId}
      onTeam={(team, open) => fo.setPlace(open ? { view: "team", team } : { team }, { push: true })} />
  );
  return (
    <DynastyBody page={page} leagueId={ctx.leagueId} place={place} setPlace={setPlace} slots={{
      league: (fo) => (foHasLeague(stage) && page.teams.length > 1 ? ledger(fo, "league") : undefined),
      team: (fo) => ledger(fo, "mine"),
      draftTop: room ? <HostedRoot className="dlg"><RoomRow head={room.head} when={room.when} draftId={draft?.id ?? null} /></HostedRoot> : undefined,
    }} />
  );
}

function AssetsLedger({ ctx, page, stage, tab, teamId, onTeam }: { ctx: Ctx; page: DynastyPage; stage: AssetsStage } & TabProps) {
  const today = sampleToday() ?? etToday();
  const { unit, shape } = page;
  const rostered = page.players.length > 0;
  const mine = page.teams.find((t) => t.mine) ?? null;
  const base = mine ?? page.teams[0];
  const watch = useWatchAction(ctx.leagueId);
  const pool = usePool(ctx.leagueId, assetsHasPool(stage), stage === "off");
  const team = page.teams.find((t) => t.franchiseId === teamId) ?? base;
  const other = !team.mine;
  const playersOf = (fid: string) => page.players.filter((p) => p.franchiseId === fid);

  const dateOf = (key: string): DayAway | null => { const d = page.dates.find((x) => x.key === key); return d ? { day: d.day, away: d.away } : null; };
  const line = stage === "draft" ? null : assetsLine({
    stage, team: base.name, total: base.total.value, rank: base.totalRank.value, u25Rank: base.totalRank.u25, seasons: page.seasons,
    tradeDeadline: dateOf("tradeDeadline"), draft: dateOf("draftDate") ?? dayFromIso(ctx.meta?.draft?.draftAt ?? null, today), unit,
  });
  const meta = assetsMeta(page.seasons.length, shape.values);

  const row = (p: DfoPlayer, act?: RowAction) => (
    <HostedPlayerRow key={p.key} name={p.name} playerId={p.playerId} club={p.mlbTeam} pos={posList(p.positions).join(", ")}
      meta={[ageText(p.age), p.minors ? "Minors" : null]} right={shape.values ? fmtValue(p.total, unit) : undefined}
      detail={shape.values ? seasonsLine(page.seasons, p.values, (n) => fmtValue(n ?? null, unit)) : undefined} act={act} />
  );
  const topOf = (fid: string) => topAssets(page.players, fid, TOP_N);

  const poolHeads = poolHead({ kind: "dynasty", stage, season: page.seasons[0] ?? page.baseSeason + 1 });
  const poolRows = (n?: number) => pool.rows.slice(0, n).map((p) => (
    <HostedPlayerRow key={p.id} name={p.name} playerId={p.id} club={p.team} pos={posList(p.positions ?? []).join(", ")}
      meta={stage === "off" ? [ageText(p.age), p.milb?.level ?? null, p.eta ? `ETA ${p.eta}` : null] : [ageText(p.age)]}
      right={stage === "off" ? (p.consensusRank != null ? `#${p.consensusRank}` : "-") : fmtValue(p.dollars ?? null, unit)}
      detail={stage === "off" ? p.milb?.line ?? undefined : undefined} act={watch(p.id, p.name)} />
  ));
  const hasPool = assetsHasPool(stage) && pool.rows.length > 0;

  const playersBody = () => {
    if (other) {
      const top = topOf(team.franchiseId);
      return top.length ? (<><SectionHead title="Top Players" meta={meta} level={3} /><HostedCard>{top.map((p) => row(p))}</HostedCard></>) : <EmptyCard top>No players yet.</EmptyCard>;
    }
    const groups = assetGroups(playersOf(team.franchiseId), unit).map((g) => ({ key: g.key, title: g.title, sub: g.sub, rows: g.rows.map((p) => row(p)) }));
    return (<>
      <SectionHead title={rostered ? "My Assets" : "My Team"} meta={rostered ? meta : ""} level={3} />
      {groups.length ? <GroupCard groups={groups} /> : <EmptyCard>{emptyPlayers("dynasty", stage)}</EmptyCard>}
    </>);
  };
  const poolBody = () => (<><SectionHead title={poolHeads.title} meta={poolHeads.meta} level={3} /><HostedCard>{poolRows()}</HostedCard></>);
  const jobBody = () => {
    if (!line) return null;
    if (stage === "in") {
      const top = topOf(base.franchiseId).slice(0, DYN_SHEET_ROWS);
      return (<><JobHead line={line} />{top.length > 0 && (<><SectionHead title="Your Top Assets" meta={meta} level={3} /><HostedCard>{top.map((p) => row(p))}</HostedCard></>)}</>);
    }
    return (<>
      <JobHead line={line} />
      {stage === "pre" && <CheckList items={assetsChecklist({ seasons: page.seasons })} />}
      {hasPool && (<><SectionHead title={poolHeads.short} meta={poolHeads.meta} level={3} /><HostedCard>{poolRows(stage === "off" ? DYN_SHEET_ROWS : SHEET_ROWS)}</HostedCard></>)}
    </>);
  };

  const board = assetsBoard({ teams: page.teams, seasons: page.seasons, minors: shape.minors, unit });
  const expand = (r: BoardRow) => {
    const top = topOf(r.id);
    return { what: top.length ? `Top ${top.length} Players` : "Players", body: top.length ? top.map((p) => row(p)) : <div className="ph-help">No players yet.</div> };
  };
  const strip = other ? [] : assetsStrip(team, { stage, teams: page.teams.length, seasons: page.seasons.length, unit, rostered });
  return (
    <Ledger tab={tab} base={base} teams={page.teams} team={team} hasMine={!!mine} onTeam={onTeam} today={today} line={line} stageName={assetsStageName(stage)} strip={strip}
      tiles={<AssetTiles page={page} />} board={board} expand={expand} views={foViews({ kind: "dynasty", other, pool: !other && hasPool })}
      seasons={rostered ? assetSeasons(team, unit) : null} bodies={{ players: playersBody,  pool: poolBody, job: jobBody }} />
  );
}
