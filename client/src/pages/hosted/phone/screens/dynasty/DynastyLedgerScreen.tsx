/**
 * A contract league's Dynasty tab on phones, direction B "My Ledger". One team's books first: the team switcher, its money by season, one
 * line that says what the stage asks, then Contracts (grouped by years left, the year boxes under each salary, the stage's
 * actions on the rows), Seasons and the stage's pool.
 *
 * Inside today's tab row: the Dynasty desk's My Contracts | Team Rosters |
 * Draft Picks stay, with today's labels, places and look (fun/DynastyTab, compact). My Contracts draws the ledger above;
 * Team Rosters draws the League board (LedgerKit LeagueBoard: every team on one line; Open Ledger opens that team in My
 * Contracts) in season, every offseason stage and while years are set, and today's Team Rosters where the stage has no
 * League view (Pre-Draft, a live draft, the Rookie Draft); Draft Picks is today's, with Open Draft Room over it while a
 * draft or auction is live (a live draft lives only in the Draft Room). The ledger has no Picks view of its own: Draft
 * Picks is that tab.
 *
 * Data: today's reads and query keys, no new ones (GET L/front-office for every team's books and contracts,
 * L/contracts/offseason for the calendar and the Decision Window, L/contracts/years; in their stages
 * today's hooks for L/contracts/arbitration and L/contracts/blind-auction; the tab row's own reads are today's desk's,
 * L/dynasty and the Draft Picks board's). Writes go through today's hooks
 * (useContractDecisions, useArbitration, useBlindAuction, the contract years POST, the watch list). The stage, the boxes,
 * the groups, the board and every sentence come from shared/hosted/dynastyLedger.ts and dynastyLedgerWords.ts.
 */
import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { sampleToday } from "@/lib/sampleMode";
import { blindAuctionOn, type BlindAuctionPage, type BlindOpenLot } from "@shared/hosted/blindAuction";
import { SALARY_CARRIED_NOTE } from "@shared/hosted/contractMode";
import type { ContractPhaseKey } from "@shared/hosted/contractOffseason";
import {
  arbitrationExtra, arbitrationStepOf, arbitrationTeamSum, auctionExtras, bidStep, boardSortOf, draftLive, contractBoard, countSub, dealDetail, dealGroups, deadMoneyLine,
  decisionsLeftExtra, earnedText, endingDeals, ledgerHasLeague, pickedYearsText, salaryTotal, topContracts, unsetDealCount, yearChoiceLabel, yearsSetOpened, ledgerInRoom, ledgerStageOf, ledgerStrip, ledgerViews, nextBoardSort, seasonsTable, sortBoard,
  yearBoxLegend, yearBoxesOf, type BoardExtra, type BoardRow, type BoardSort, type LedgerStage,
} from "@shared/hosted/dynastyLedger";
import {
  arbitrationLine, auctionLine, contractsHead, decisionLine, inSeasonLine, lotDetail, lotTimeShort, NO_CONTRACTS_YET, offseasonLine, preDraftLine, roomLine, slotRows, stageName, yearsLine, type StageLine,
} from "@shared/hosted/dynastyLedgerWords";
import { etToday } from "@shared/hosted/etTime";
import type { FoContract, FrontOfficePage } from "@shared/hosted/frontOfficeTypes";
import { keptModel, resolveContracts } from "@shared/hosted/keeperSalaryCap";
import { fmtMoney, fmtValue } from "@shared/hosted/money";
import { posList } from "@shared/hosted/playerPositions";
import { frontOfficeKey } from "../../../fun/frontOffice/FrontOffice";
import { useBlindAuction } from "../../../fun/frontOffice/BlindAuction";
import { useArbitration } from "../../../fun/ArbitrationPanel";
import { useContractDecisions } from "../../../fun/ContractOffseasonPanel";
import { DynastyTab, type DynastyDeskView } from "../../../fun/DynastyTab";
import { LeagueStrip } from "../../../fun/LeagueStrip";
import { invalidateLeague } from "../../../fun/leagueKeys";
import { errMsg } from "../../../fun/Sheet";
import { HostedIcon } from "../../icons";
import { ClubChip, HostedCard, HostedPlayerRow, HostedRoot, QuietLine, SectionHead, Seg, type RowAction } from "../../primitives/HostedKit";
import { InfoTap } from "../../primitives/InfoTap";
import {
  EmptyCard, GroupCard, JobHead, LeagueBoard, LedgerHead, LedgerTeamsSheet, RoomRow, SeasonsCard, StageRow, YearBoxLegend, YearBoxes, useWatchAction,
} from "../../primitives/LedgerKit";
import { HostedSheet } from "../../shell/HostedSheet";
import { ageText } from "../player/cardModel";
import type { HostedScreenProps } from "../../types";
import "./dynasty.css";
import { clsx as cx } from "clsx";

/** The other teams' top contracts shown on their ledger and under their League row. */
const TOP_N = 8;

export function DynastyLedgerScreen({ ctx }: HostedScreenProps) {
  const L = `/api/hosted/leagues/${ctx.leagueId}`;
  const fo = useQuery<FrontOfficePage>({ queryKey: [frontOfficeKey(ctx.leagueId)] });
  const off = useQuery<any>({ queryKey: [`${L}/contracts/offseason`] });
  const years = useQuery<any>({ queryKey: [`${L}/contracts/years`], enabled: !!ctx.myFranchiseId });
  if (fo.isLoading) return <HostedRoot><QuietLine>Loading the Dynasty books.</QuietLine></HostedRoot>;
  if (fo.error || !fo.data) return <HostedRoot><QuietLine>The Dynasty books did not load. <button type="button" className="td link" onClick={() => { void fo.refetch(); }}>Try Again</button></QuietLine></HostedRoot>;
  const settings = ctx.d?.ctx?.settings ?? ctx.league?.settings;
  const page = fo.data;
  const stage = ledgerStageOf({
    drafts: ctx.meta?.drafts ?? [], playedASeason: !!(ctx.meta?.hasPlayedASeason ?? ctx.league?.hasPlayedASeason), offseason: ctx.offseason,
    phase: (off.data?.calendar?.current ?? null) as ContractPhaseKey | null, yearsOpen: unsetDealCount(page.teams) + (years.data?.players?.length ?? 0), blindAuction: blindAuctionOn(settings),
  });
  const base = { ctx, page, settings, stage, off: off.data ?? null, years: years.data ?? null };
  if (stage === "arb") return <ArbStage {...base} />;
  if (stage === "fa") return <AuctionStage {...base} />;
  if (stage === "dec") return <DecisionStage {...base} />;
  return <Ledger {...base} />;
}

interface Base { ctx: HostedScreenProps["ctx"]; page: FrontOfficePage; settings: any; stage: LedgerStage; off: any | null; years: any | null }

/** The stage's own read and writes, handed to the ledger. */
interface StageParts {
  arb?: ReturnType<typeof useArbitration>;
  auction?: ReturnType<typeof useBlindAuction> & { page: BlindAuctionPage };
  dec?: ReturnType<typeof useContractDecisions>;
}

function ArbStage(b: Base) { const arb = useArbitration(b.ctx.d.ctx); return <Ledger {...b} parts={{ arb }} />; }
function DecisionStage(b: Base) { const dec = useContractDecisions(b.ctx.leagueId, `/api/hosted/leagues/${b.ctx.leagueId}/contracts/offseason`); return <Ledger {...b} parts={{ dec }} />; }
function AuctionStage(b: Base) {
  const a = useBlindAuction(b.ctx.leagueId);
  if (!a.page?.on || !a.page.ready) return <Ledger {...b} />;
  return <Ledger {...b} parts={{ auction: { ...a, page: a.page } }} />;
}

type Sheet = null | "job" | "teams" | { bid: BlindOpenLot };

function Ledger({ ctx, page, settings, stage, off, years, parts = {} }: Base & { parts?: StageParts }) {
  const today = sampleToday() ?? etToday();
  const unit = page.capUnit ?? "$";
  const money = (n: number | null | undefined) => (n == null ? "-" : fmtMoney(n, unit));
  const kept = keptModel(settings);
  const contracts = resolveContracts(settings);
  const mine = page.teams.find((t) => t.mine) ?? null;
  // The tab row's open view (today's desk keeps it in its own state; held here so Open Ledger can move a team to My Contracts).
  const [tab, setTab] = useState<DynastyDeskView>("keepers");
  const [teamId, setTeamId] = useState<string | null>(null);
  const [view, setView] = useState("players");
  const [open, setOpen] = useState<string | null>(null);
  const [sortPick, setSortPick] = useState<BoardSort | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const team = page.teams.find((t) => t.franchiseId === (teamId ?? mine?.franchiseId)) ?? page.teams[0] ?? null;
  const other = !!team && !team.mine;
  const hasLeague = ledgerHasLeague(stage) && page.teams.length > 1;
  const season = page.season;
  const playedASeason = !!(ctx.meta?.hasPlayedASeason ?? ctx.league?.hasPlayedASeason);
  const earnedSeason = page.leagueLast?.season ?? null;
  const draft = ctx.meta?.drafts?.find(draftLive) ?? null;

  // ── The stage line and its sheet ─────────────────────────────────────────
  const decPlayers: any[] = stage === "dec" ? off?.players ?? [] : [];
  const arbData = parts.arb?.data ?? null;
  const auction = parts.auction ?? null;
  const line: StageLine | null = (() => {
    if (!mine && stage !== "pre") return null;
    switch (stage) {
      case "in": { const s0 = mine?.seasons[0]; return inSeasonLine({ today, calendar: ctx.league?.calendar, room: s0?.room ?? 0, cap: page.cap, ending: s0?.ending ?? 0, overCapBlocked: settings?.keepers?.salaryCap?.overCap === "blocked", unit }); }
      case "off": return offseasonLine({ today, phases: off?.calendar?.phases ?? [], current: off?.calendar?.current ?? null });
      case "dec": return decisionLine({ window: off?.window, kept: off?.kept === true, tagLine: decPlayers.find((p) => !p.choices?.tag?.allowed && p.choices?.tag?.why)?.choices.tag.why ?? null, help: off?.help ?? null });
      case "arb": return arbitrationLine({ window: arbData?.window, budgetLine: arbData?.budgetLine ?? null, owedLine: arbData?.owedLine ?? null });
      case "fa": return auctionLine({ nextTimeLeft: auction?.page.open[0]?.timeLeft ?? null, room: auction?.page.me?.room ?? mine?.seasons[0]?.room ?? 0, openSpots: auction?.page.me?.openSpots ?? mine?.openSpots ?? 0, topBid: auction?.page.me?.topBid ?? mine?.topBid ?? 0, slotsLine: auction?.page.me?.slotsLine ?? null, rules: auction?.page.line ?? null, unit });
      case "years": { const p0 = years?.players?.[0]; return yearsLine({ deadline: p0?.deadline ?? null, hoursLeft: p0?.hoursLeft ?? null, help: years?.help ?? null }); }
      case "pre": { const d = ctx.meta?.draft; return preDraftLine({ today, draftAt: d?.draftAt ?? null, live: d?.mode === "live", auction: d?.format === "auction", rounds: d?.rounds ?? null, cap: page.cap, help: years?.help ?? null, unit }); }
      default: return null;
    }
  })();
  const room = ledgerInRoom(stage) ? roomLine({ rookie: stage === "rookie", auction: draft?.format === "auction", startedAt: draft?.scheduledAt ?? null, freeAgent: playedASeason }) : null;
  const stln = (l: StageLine) => <StageRow line={l} onJob={() => setSheet("job")} />;

  // ── Rows ─────────────────────────────────────────────────────────────────
  const dealRow = (c: FoContract, o: { box?: boolean; meta?: ReactNode[]; detail?: ReactNode; act?: RowAction; acts?: [RowAction, RowAction]; extra?: ReactNode; earned?: number | null } = {}) => {
    const detail = o.detail ?? (dealDetail(c, o.earned === undefined ? earnedSeason : o.earned, unit) || undefined);
    return (
      <HostedPlayerRow key={c.playerId} name={c.name} playerId={c.playerId} club={c.mlbTeam} pos={posList(c.positions).join(", ")}
        meta={[ageText(c.age), ...(o.meta ?? [])]} right={money(c.salary)} box={o.box === false ? undefined : <YearBoxes boxes={yearBoxesOf(c, season, kept)} />}
        detail={detail} act={o.act} acts={o.acts} extra={o.extra} />
    );
  };
  const plainRows = (list: readonly FoContract[]) => list.map((c) => dealRow(c, { detail: c.contractType !== "standard" && c.typeLabel ? c.typeLabel : undefined }));
  const groupCard = (groups: { key: string; title: string; sub: string; rows: ReactNode[] }[]) => <GroupCard groups={groups} />;

  // Decision Window rows: Tag and Let Go on each deal that ran out (the kept model's Re-Sign under them).
  const decRow = (p: any) => {
    const c = team?.contracts.find((x) => x.playerId === p.playerId);
    const d = parts.dec;
    const busy = !off?.canDecide || d?.busy != null;
    const tag = p.choices?.tag ?? { allowed: false };
    const letGo: RowAction = { label: d?.saving(p, "let_go") ? "Saving" : "Let Go", kind: "out", disabled: busy, onClick: () => d?.decide(p, "let_go"), ariaLabel: p.choices?.letGo?.line ?? undefined };
    const tagAct: RowAction = { label: d?.saving(p, "tag") ? "Saving" : tag.salary != null ? `Tag ${money(tag.salary)}` : "Tag", kind: "out", disabled: busy, onClick: () => d?.decide(p, "tag"), ariaLabel: tag.line ?? undefined };
    const resign: number[] = p.choices?.resign?.allowed ? p.choices.resign.years ?? [] : [];
    const extra = resign.length ? <div className="pacts">{resign.map((y) => <button key={y} type="button" className="btn out pa" disabled={busy} onClick={() => d?.decide(p, "resign", y)}>{d?.saving(p, `resign${y}`) ? "Saving" : `Re-Sign ${y}`}</button>)}</div> : undefined;
    const earned = earnedText(c?.earnedLast, earnedSeason ?? p.finalSeason ?? null, unit) || undefined;
    const row = {
      playerId: p.playerId, name: p.name, positions: p.positions ?? [], mlbTeam: p.mlbTeam ?? null, age: p.age ?? c?.age ?? null, salary: p.salary,
      years: c?.years ?? 1, startSeason: c?.startSeason ?? season - 1, contractType: c?.contractType ?? p.contractType ?? "standard",
    } as FoContract;
    return tag.allowed ? dealRow(row, { detail: earned, acts: [tagAct, letGo], extra }) : dealRow(row, { detail: earned, act: letGo, extra });
  };

  // Set Contract Years: 1, 2 or 3 years on each player won (Float and 2 to 5 under the every-player-kept rules).
  const qc = useQueryClient();
  const { toast } = useToast();
  const [signing, setSigning] = useState<string | null>(null);
  const yearsKey = `/api/hosted/leagues/${ctx.leagueId}/contracts/years`;
  const sign = async (p: any, y: number) => {
    setSigning(`${p.playerId}:${y}`);
    try {
      const kinds: { kind: string }[] = years?.kinds ?? [];
      const r = await apiRequest("POST", yearsKey, { playerId: p.playerId, years: y, ...(!years?.kept && kinds.length > 1 ? { kind: kinds[0].kind } : {}) });
      const j = await r.json();
      toast({ title: years?.kept ? (y > 1 ? `${p.name} locked` : `${p.name} floats`) : `${p.name} signed`, description: j.term });
      void qc.invalidateQueries({ queryKey: [yearsKey] }); void invalidateLeague(qc, ctx.leagueId);
    } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setSigning(null); }
  };
  const maxYears = page.maxYears || contracts.maxYears || 3;
  const yearRow = (p: any) => {
    const c = mine?.contracts.find((x) => x.playerId === p.playerId);
    const choices: number[] = p.choices ?? [];
    const opts = Array.from({ length: maxYears }, (_, i) => i + 1);
    const cur: number | null = years?.kept ? p.current ?? null : null;
    return (
      <HostedPlayerRow key={p.playerId} name={p.name} playerId={p.playerId} club={p.mlbTeam} pos={posList(p.positions ?? []).join(", ")}
        meta={[ageText(c?.age ?? p.age), pickedYearsText(cur)]} right={money(p.salary)} detail={p.note}
        extra={<div className="yrs" style={{ gridTemplateColumns: `repeat(${opts.length},1fr)` }}>{opts.map((y) => (
          <button key={y} type="button" className={cur === y ? "on" : undefined} disabled={!choices.includes(y) || signing != null} aria-pressed={cur === y} onClick={() => void sign(p, y)}>
            {signing === `${p.playerId}:${y}` ? "Saving" : yearChoiceLabel(y, !!years?.kept)}
          </button>
        ))}</div>} />
    );
  };

  // ── My contracts, grouped ────────────────────────────────────────────────
  const myContractsBody = () => {
    if (!team) return null;
    if (stage === "years" && !other) {
      const open: any[] = years?.players ?? [];
      const set = team.contracts.filter((c) => c.contractType !== "unset" && !open.some((p) => p.playerId === c.playerId));
      return groupCard([
        ...(open.length ? [{ key: "set", title: "Set Their Years", sub: countSub(open.length, "Player", salaryTotal(open), unit), rows: open.map(yearRow) }] : []),
        ...(set.length ? [{ key: "done", title: "Years Set", sub: countSub(set.length, "Player"), rows: set.map((c) => dealRow(c, { box: false, meta: [c.term] })) }] : []),
      ]);
    }
    const ranOut = new Set(decPlayers.map((p) => p.playerId));
    const live = team.contracts.filter((c) => c.yearsLeft >= 1 && !ranOut.has(c.playerId));
    const groups = dealGroups(live, unit).map((g) => ({ key: g.key, title: g.title, sub: g.sub, rows: g.rows.map((c) => dealRow(c)) }));
    const dec = !other && decPlayers.length ? [{ key: "dec", title: "Decisions", sub: `${countSub(decPlayers.length, "Deal")} Ran Out`, rows: decPlayers.map(decRow) }] : [];
    if (!dec.length && !groups.length) {
      const empty = NO_CONTRACTS_YET[stage] ?? "No contracts on the books yet.";
      return (<>
        <EmptyCard>{empty}</EmptyCard>
        <SectionHead title="Contract Slots" meta="Open" level={3} />
        <HostedCard>{slotRows(team.slots[0] ?? [], contracts.rookieDeals).map(([k, v]) => <div key={k} className="rr2"><span>{k}</span><b>{v}</b></div>)}</HostedCard>
      </>);
    }
    return groupCard([...dec, ...groups]);
  };
  const deadLine = mine && !other ? deadMoneyLine(mine.charges, unit) : "";

  // ── Views ────────────────────────────────────────────────────────────────
  const pool = stage === "pre" ? (page.market?.freeAgents ?? []) : [];
  const views = ledgerViews({ other, stage, pool: !other && (pool.length > 0 || (stage === "fa" && !!auction)), picks: false });
  const viewOn = views.some((v) => v.id === view) ? view : "players";
  const watch = useWatchAction(ctx.leagueId);

  const arb = parts.arb;
  const arbTeam = (id: string) => arb?.teams.find((t: any) => t.teamId === id) ?? null;
  const arbPlayers = (t: any) => (t?.players ?? []).map((p: any) => {
    const step = arbitrationStepOf(settings, arb?.teams ?? [], mine?.franchiseId ?? "", p.playerId);
    const busy = !!arb?.busy || !arbData?.canAllocate;
    return (
      <div key={p.playerId} className="arbt">
        <span><span className="tnm">{p.name}</span><span className="tsb">{p.mlbTeam && <ClubChip team={p.mlbTeam} />} {posList(p.positions ?? []).join(", ")} · {money(p.salary)}{p.term ? ` · ${p.term}` : ""}</span></span>
        <span className="stp">
          <button type="button" aria-label={`Less on ${p.name}`} disabled={busy || !step.less} onClick={() => void arb?.put(p.playerId, p.mine, step.down)}>−</button>
          <b>{money(arbitrationTeamSum([p]))}</b>
          <button type="button" aria-label={`More on ${p.name}`} disabled={busy || !step.more} onClick={() => void arb?.put(p.playerId, p.mine, step.up)}>+</button>
        </span>
      </div>
    );
  });

  const lotPrice = (playerId: string) => page.market?.freeAgents.find((f) => f.playerId === playerId)?.price ?? null;
  const lotRow = (l: BlindOpenLot) => {
    const price = lotPrice(l.playerId);
    const mineBid = l.myBid;
    return (
      <HostedPlayerRow key={l.lotId} name={l.name} playerId={l.playerId} club={l.mlbTeam} pos={posList(l.positions ?? []).join(", ")}
        meta={[ageText(l.age), l.nominatedBy?.mine ? "You Nominated" : l.nominatedBy ? `By ${l.nominatedBy.name}` : null]}
        right={lotTimeShort(l.timeLeft)}
        detail={lotDetail({ closesText: l.closesText, price, myBidLine: mineBid?.line ?? null, unit })}
        act={!l.biddable || !auction?.page.me ? undefined : mineBid ? { label: money(mineBid.salary), kind: "done", onClick: () => { auction.onEdit(l); setSheet({ bid: l }); } } : { label: "Bid", kind: "primary", onClick: () => { auction.onEdit(l); setSheet({ bid: l }); } }} />
    );
  };

  const head = contractsHead(stage, season);
  const playersBody = () => {
    if (!team) return null;
    if (other) {
      if (stage === "arb" && arb?.data) {
        const t = arbTeam(team.franchiseId);
        return (<><SectionHead title="Players" meta="$ From You" level={3} /><HostedCard>{t?.players?.length ? arbPlayers(t) : <div className="ph-help">No contracts on that roster.</div>}</HostedCard></>);
      }
      const top = topContracts(team.contracts, TOP_N, true);
      return top.length
        ? (<><SectionHead title="Top Players" meta="Salary" level={3} /><HostedCard>{plainRows(top)}</HostedCard></>)
        : <EmptyCard top>No players yet.</EmptyCard>;
    }
    const showLegend = stage !== "years" && team.contracts.length > 0;
    return (<>
      {stage === "arb" && arb?.data && (
        <button type="button" className="move calm" onClick={() => setSheet("teams")}>
          <span><b>Arbitration Is on Their Ledgers</b><span>Switch to a team to put dollars on its players.</span></span><em>Pick a Team</em>
        </button>
      )}
      <SectionHead title={<span className="shi">{head.title}{showLegend && <YearBoxLegend legend={yearBoxLegend(kept)} />}</span>} meta={head.meta} level={3} />
      {myContractsBody()}
      {deadLine && <div className="onl">{deadLine}</div>}
    </>);
  };
  const seasonsBody = () => {
    if (!team) return null;
    const t = seasonsTable(team.seasons, { values: !other && page.valuesOn, unit });
    return (<>
      <SectionHead title={other ? "Their Seasons" : "My Seasons"} level={3} meta="" />
      {team.contracts.length === 0
        ? <EmptyCard>No seasons on the books yet. They start when the draft fills the roster.</EmptyCard>
        : <SeasonsCard table={t} />}
      {!other && team.charges.length > 0 && <div className="bfoot">Used counts salaries and dead money. {SALARY_CARRIED_NOTE}</div>}
    </>);
  };
  const poolBody = () => {
    if (stage === "fa" && auction) {
      const p = auction.page;
      return (<>
        <SectionHead title="Up for Bid" meta="Time Left" level={3} />
        {p.open.length ? <HostedCard>{p.open.map(lotRow)}</HostedCard> : <QuietLine>No lots open right now.</QuietLine>}
        {p.closed.length > 0 && (<>
          <SectionHead title="Closed This Week" meta="Won For" level={3} />
          <HostedCard>{p.closed.map((l) => (
            <HostedPlayerRow key={l.lotId} name={l.name} playerId={l.playerId} club={l.mlbTeam} pos={posList(l.positions ?? []).join(", ")} meta={[ageText(l.age)]} right={l.closedText} detail={l.line} />
          ))}</HostedCard>
        </>)}
      </>);
    }
    const head2 = page.valuesOn ? `Players by ${season} ${page.valuesHead}` : "Best Players";
    return (<>
      <SectionHead title={head2} meta={page.valuesOn ? page.valuesHead : "Price"} level={3} />
      <HostedCard>{pool.map((f) => (
        <HostedPlayerRow key={f.playerId} name={f.name} playerId={f.playerId} club={f.mlbTeam} pos={posList(f.positions).join(", ")} meta={[ageText(f.age)]}
          right={page.valuesOn ? fmtValue(f.values[0] ?? null, unit) : money(f.price)} detail={f.price != null ? `Projected Price ${money(f.price)}` : undefined}
          act={watch(f.playerId, f.name)} />
      ))}</HostedCard>
    </>);
  };

  // ── The League view ──────────────────────────────────────────────────────
  const extras: BoardExtra[] = stage === "dec" ? [decisionsLeftExtra(off?.owed ?? [])]
    : stage === "arb" && arb?.data ? [arbitrationExtra(arb.teams, unit)]
    : stage === "fa" && auction ? auctionExtras(auction.page.closed)
    : [];
  const board = contractBoard({ teams: page.teams, seasons: page.seasons, stage, maxYears, extras, unit });
  const sort = boardSortOf(board, sortPick);
  const rows = sortBoard(board.rows, sort);
  const expand = (r: BoardRow) => {
    const t = page.teams.find((x) => x.franchiseId === r.id)!;
    if (stage === "years") {
      const { what, rows: shown } = yearsSetOpened(t.contracts, t.mine, TOP_N);
      return { what, body: shown.length ? shown.map((c) => dealRow(c, { meta: c.contractType === "unset" ? [pickedYearsText(null)] : [], detail: undefined, earned: null })) : <div className="ph-help">Nothing on the books yet.</div> };
    }
    const top = topContracts(t.contracts, TOP_N);
    return { what: top.length ? `Top ${top.length} Contracts by Salary` : "Players", body: top.length ? top.map((c) => dealRow(c, { detail: undefined, earned: null })) : <div className="ph-help">Nothing on the books yet.</div> };
  };
  const openLedger = (r: BoardRow) => { setTab("keepers"); setOpen(null); setTeamId(r.id === mine?.franchiseId ? null : r.id); setView("players"); setSheet(null); };

  // ── Sheets ───────────────────────────────────────────────────────────────
  const jobBody = () => {
    if (!line) return null;
    const top = <JobHead line={line} />;
    if (stage === "dec") return (<>{top}{decPlayers.length > 0 && <HostedCard>{decPlayers.map(decRow)}</HostedCard>}</>);
    if (stage === "years") return (<>{top}{(years?.players ?? []).length > 0 && <HostedCard>{years.players.map(yearRow)}</HostedCard>}</>);
    if (stage === "fa" && auction) return (<>{top}{auction.page.open.length > 0 && <HostedCard>{auction.page.open.map(lotRow)}</HostedCard>}</>);
    if (stage === "arb" && arb?.data) return (<>{top}<HostedCard>{arb.teams.map((t: any) => (
      <button key={t.teamId} type="button" className="lrow nodot" onClick={() => { setTeamId(t.teamId); setTab("keepers"); setView("players"); setSheet(null); }}>
        <span><span>{t.teamName}</span><span className="d">{money(arbitrationTeamSum(t.players ?? []))} on this team{t.owed > 0 ? ` · ${money(t.owed)} still owed` : ""}</span></span>
        <span className="chv"><HostedIcon name="chev" size="s" /></span>
      </button>
    ))}</HostedCard></>);
    if (stage === "in" && mine) {
      const ending = endingDeals(mine.contracts);
      return (<>{top}{ending.length > 0 && (<><SectionHead title="Ending After This Season" meta="Salary" level={3} /><HostedCard>{ending.map((c) => dealRow(c))}</HostedCard></>)}</>);
    }
    if (stage === "pre" && team) return (<>{top}<SectionHead title="Contract Slots" meta="Open" level={3} /><HostedCard>{slotRows(team.slots[0] ?? [], contracts.rookieDeals).map(([k, v]) => <div key={k} className="rr2"><span>{k}</span><b>{v}</b></div>)}</HostedCard></>);
    return top;
  };
  const sheets = (
    <>
      {sheet === "job" && line && <HostedRoot className="hp-layer"><HostedSheet title={line.k} onClose={() => setSheet(null)}><div className="dlg">{jobBody()}</div></HostedSheet></HostedRoot>}
      {sheet === "teams" && (
        <LedgerTeamsSheet teams={page.teams.map((t) => ({ id: t.franchiseId, name: t.name, mine: t.mine }))} on={team?.franchiseId}
          onPick={(id, isMine) => { setTeamId(isMine ? null : id); setView("players"); setSheet(null); }} onClose={() => setSheet(null)} />
      )}
      {sheet && typeof sheet === "object" && auction && <BidSheet a={auction} lot={sheet.bid} price={lotPrice(sheet.bid.playerId)} unit={unit} onClose={() => setSheet(null)} />}
    </>
  );

  // ── The screen ───────────────────────────────────────────────────────────
  if (!team) return <HostedRoot><QuietLine>The Dynasty books fill in once the league has teams.</QuietLine></HostedRoot>;
  const leagueView = () => (
    <HostedRoot className="dlg" testId="dynasty-league">
      {line && <div style={{ marginTop: 10 }}>{stln(line)}</div>}
      <LeagueBoard board={board} rows={rows} sort={sort} onSort={(k) => setSortPick(nextBoardSort(sort, k))} open={open} onToggle={(id) => setOpen(open === id ? null : id)} expand={expand} onLedger={openLedger} />
      <div style={{ height: 10 }} />
    </HostedRoot>
  );
  const strip = !other ? ledgerStrip(team.seasons, stage, maxYears, team.contracts.length > 0, unit) : [];
  const arbOn = other && stage === "arb" && arb?.data;
  const ledgerView = () => (
    <HostedRoot className="dlg" testId="dynasty-ledger">
      <LedgerHead name={team.name} other={other} stageName={stageName(stage, draft?.format ?? ctx.meta?.draft?.format, playedASeason)} today={today}
        strip={strip.map((c) => ({ key: String(c.season), head: String(c.season), value: c.value, label: c.label, on: c.on, tone: c.tight ? "dn" : undefined }))}
        onTeams={() => setSheet("teams")} onMine={mine ? () => { setTeamId(null); setView("players"); } : null} />
      {arbOn
        ? <div className="stln"><span><b>Arbitration</b> · {money(arbData?.budget?.left ?? 0)} left · {money(arbitrationTeamSum(arbTeam(team.franchiseId)?.players ?? []))} on this team</span>{arbData?.help ? <InfoTap title="Arbitration" text={arbData.help} /> : <span />}</div>
        : !other && line ? stln(line) : null}
      <Seg items={views.map((v) => ({ id: v.id, label: v.label }))} active={viewOn} onChange={setView} />
      {viewOn === "players" && playersBody()}
      {viewOn === "seasons" && seasonsBody()}
      {viewOn === "pool" && poolBody()}
      <div style={{ height: 10 }} />
    </HostedRoot>
  );
  return (
    <>
      <LeagueStrip meta={ctx.meta} tab="dynasty" part="top" hideNote />
      <DynastyTab leagueId={ctx.leagueId} myFranchiseId={ctx.myFranchiseId} isCommissioner={ctx.isCommissioner} compact contracts={ledgerView}
        slots={{
          view: tab,
          onView: (v) => { setTab(v); setOpen(null); },
          rosters: () => (hasLeague ? leagueView() : undefined),
          picksTop: room ? <HostedRoot className="dlg"><div style={{ marginTop: 8 }}><RoomRow head={room.head} when={room.when} draftId={draft?.id} /></div></HostedRoot> : undefined,
        }} />
      {sheets}
    </>
  );
}

/** A blind bid: the salary on a stepper, the years, your top bid and slots; Place Bid saves it (today's hook). */
function BidSheet({ a, lot, price, unit, onClose }: { a: NonNullable<StageParts["auction"]>; lot: BlindOpenLot; price: number | null; unit: string; onClose: () => void }) {
  const me = a.page.me;
  if (!me) return null;
  const step = bidStep(Number(a.draft.salary) || a.page.minBid, a.page.minBid, me.topBid);
  const salary = step.salary;
  const yrs = a.draft.years || 1;
  const words = (y: number) => (y === 1 ? "1 Year" : `${y} Years`);
  return (
    <HostedRoot className="hp-layer">
      <HostedSheet title={`Bid on ${lot.name}`} onClose={onClose}
        foot={<button type="button" className="btn full" disabled={a.busy} onClick={async () => { await a.onSave(lot); onClose(); }}>{a.busy ? "Saving" : `Place Bid: ${words(yrs)} at ${fmtMoney(salary, unit)}`}</button>}>
        <div className="dlg">
          <div className="ph-help">{lotDetail({ closesText: lot.closesText, price, myBidLine: null, unit })}. Blind: nobody sees your bid. You can change it until bidding closes.</div>
          <div className="bidrow"><span>Salary</span><span className="stp">
            <button type="button" aria-label="Lower the salary" disabled={!step.less} onClick={() => a.setDraft({ ...a.draft, salary: String(step.down) })}>−</button>
            <b>{fmtMoney(salary, unit)}</b>
            <button type="button" aria-label="Raise the salary" disabled={!step.more} onClick={() => a.setDraft({ ...a.draft, salary: String(step.up) })}>+</button>
          </span></div>
          {me.yearChoices.length > 0 && (
            <div className="bidrow"><span>Years</span><span style={{ display: "flex", gap: 6 }}>{me.yearChoices.map((y) => (
              <button key={y} type="button" className={cx("btn pa", yrs === y ? "sel2" : "out")} aria-pressed={yrs === y} onClick={() => a.setDraft({ ...a.draft, years: y })}>{words(y)}</button>
            ))}</span></div>
          )}
          <div className="onl" style={{ padding: "8px 14px 12px" }}>Top bid {fmtMoney(me.topBid, unit)}. {me.slotsLine.replace(/ · 1-Year Deals: No limit/, "")}.</div>
          {lot.myBid?.canWithdraw && <div className="pad" style={{ paddingBottom: 8 }}><button type="button" className="btn out full" disabled={a.busy} onClick={async () => { await a.onWithdraw(lot); onClose(); }}>Withdraw Bid</button></div>}
        </div>
      </HostedSheet>
    </HostedRoot>
  );
}
