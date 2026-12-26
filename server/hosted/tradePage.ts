import { siteName } from "../../league-site/identity";
/**
 * The trade page (trade engine plan 3.1, 3.2): every block a manager wants
 * before touching a pending deal. The offer itself in this league's dollars
 * with contracts and marks; what the deal does to
 * each team's cap sheets, roster fit, tomorrow's lineup and category
 * standings; the thread with votes; a timeline. Blocks compute from engines
 * the league already runs and are cached ten minutes in
 * hosted_trade_snapshots (0081) when that table exists. Every block
 * degrades to a note instead of failing the page.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedTrades, type TradeAsset } from "../../shared/models/hostedTransactions";
import { hostedTradesV2 } from "../../shared/models/hostedTradesV2";
import { hostedTradeSnapshots } from "../../shared/models/hostedTradeSnapshots";
import { players } from "../../shared/models/players";
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";
import { tradesV2On, acceptDropsNeeded, vetoesNeededFor, retainThroughOf, tradeDropDeadMoney, tradeBlockers } from "./transactionEngine";
import { retainedOn } from "@shared/hosted/keeperSalaryCap";
import { tradeDollars, defaultRanks, type RankLookup } from "./tradeValues";
import { loadContracts, loadLedger, contractYearsFor, type ContractYears } from "./contracts";
import { hostedCapConfig, buildCapSheet } from "@shared/hosted/contracts";
import { resolveEnforcement, roomUnderCaps, sheetsAfterTrade } from "@shared/hosted/capEnforcement";
import { teamNeeds, type FinderPlayer } from "@shared/hosted/tradeFinder";
import { isIlSlot, reserveRosterOf } from "@shared/hosted/rosterSlots";
import { applyMoves, startersOf, tradeLineupSlots } from "@shared/hosted/tradeImpact";
import { seesLineup, type LineupViewer } from "@shared/hosted/lineupVisibility";
import { lineupsHiddenIn } from "./lineupVisibility";
import { customSlotsFor } from "./fun/dynastyShell";
import { frvOf } from "@shared/hosted/tradeValue";
import { cachedSeasonStandings } from "./seasonReadCache";
import { playerTotals } from "./scoring/ledger";
import { derivedStat, isLowerBetter, isPointsFormat, scoringContext } from "@shared/hosted/scoringFormats";
import { valuesSinceAcquisition } from "./fun/valueSnapshots";
import { hoursLeft, offerExpired, tradeFlagOpen, tradeUnderReview, tradeVoteClosed, type ReviewState } from "@shared/hosted/transactions";
import { findByRef } from "./transactions";
import { seasonRemaining } from "./categoryTargets";
import { listFlags, tradeSignals, shownFlags, involved } from "./tradeGovernance";
import { etDate } from "./scoring/statSync";
import { tradeVisibleTo, tradeThreadFor, tradeActions, tradeFlowStatus, proposedByOf, mayCommentOnTrade, type TradeBlocker, commissionerMayEdit, commissionerMayResolve, commissionerMayReverse, commissionerMayVeto, commissionerMayWithdraw, flagForCommissionerOffered, viewerIsParty, type TradeDollars } from "@shared/hosted/trades";
import { tradeKeeperFor } from "./keeperOutlook";
import type { TradeKeeperImpact } from "@shared/hosted/keeperBoards";
import { rosteredSlotsOf, teamManagersOf } from "./rows";

const TTL_MS = 10 * 60_000;
const RATE_CATS = new Set(["AVG", "OBP", "SLG", "OPS", "ERA", "WHIP", "K9"]);

type RosterRow = { franchiseId: string; playerId: string; slot: string | null };
type Facts = Map<string, { name: string; positions: string[]; age: number | null; team: string | null }>;

/** Rosters after a deal (the one copy in shared/hosted/tradeImpact.ts, re-exported for existing callers). */
export { applyMoves };

async function loadFacts(db: HostedDb, ids: string[]): Promise<Facts> {
  const out: Facts = new Map();
  if (!ids.length || !(await tableExists(db, "players"))) return out;
  for (let i = 0; i < ids.length; i += 500) {
    let chunk: any[] = [];
    try { chunk = await db.select({ id: players.id, name: players.name, positions: players.positions, age: players.age, team: players.team }).from(players).where(inArray(players.id, ids.slice(i, i + 500))); }
    catch { try { chunk = await db.select({ id: players.id, name: players.name, positions: players.positions }).from(players).where(inArray(players.id, ids.slice(i, i + 500))); } catch { chunk = []; } }
    for (const p of chunk) out.set(p.id, { name: p.name ?? p.id, positions: (p.positions ?? []) as string[], age: p.age != null ? Number(p.age) : null, team: p.team ?? null });
  }
  return out;
}


/** Bumped when the blocks change shape, so a cached snapshot from before reads as stale. */
const BLOCKS_SHAPE = 3;

export interface TradePageBlocks {
  shape: number;
  /** The deal in this league's dollars, each player with his salary, value when acquired and roster marks. */
  deal: TradeDollars;
  cap: { on: boolean; unit: string; seasons: number[]; teams: { franchiseId: string; before: number[]; after: number[] }[]; note?: string } | null;
  fit: { franchiseId: string; before: { needs: string[]; extras: string[] }; after: { needs: string[]; extras: string[] } }[] | null;
  lineup: { franchiseId: string; enters: { playerId: string; name: string; slot: string }[]; leaves: { playerId: string; name: string; slot: string }[] }[] | null;
  categories: { kind: "roto" | "points" | "none"; note?: string; teams: { franchiseId: string; rows: { cat: string; rate: boolean; before: { value: number | null; rank: number | null }; after: { value: number | null; rank: number | null } }[] }[] } | null;
  /** Keeper and Dynasty Values, Phase 3: the keeper side of the deal (keeperOutlook.tradeKeeperValue); null where keepers cost nothing. */
  keeper: TradeKeeperImpact | null;
  computedAt: string;
}

async function computeBlocks(db: HostedDb, league: any, assets: TradeAsset[], names: Map<string, string>, ranks: RankLookup): Promise<TradePageBlocks> {
  const teams = involved(assets);
  const season = Number(league.seasonYear);
  const rows: RosterRow[] = await rosteredSlotsOf(db, league.id);
  const after = applyMoves(rows, assets);
  const facts = await loadFacts(db, Array.from(new Set(rows.map((r) => r.playerId))));
  const nm = (id: string) => facts.get(id)?.name ?? id;
  const deal = await tradeDollars(db, league, assets);

  // The deal, per team: every player with his salary, roster marks and value since acquisition.
  const contracts = await loadContracts(db, league.id).catch(() => [] as any[]);
  const cById = new Map(contracts.map((c: any) => [c.playerId, c]));
  // A contract league: a deal carries every contract unchanged, so each player shows his years left.
  const deals = await contractYearsFor(db, league).catch(() => new Map<string, ContractYears>());
  const since = new Map<string, any>();
  for (const fid of teams) {
    const ids = assets.filter((a) => (a.kind === "player" || a.kind === "drop") && a.from === fid).map((a) => a.playerId!);
    try { for (const [id, v] of await valuesSinceAcquisition(db, league.id, fid, ids)) since.set(id, v); } catch { /* snapshots off */ }
  }
  for (const side of deal.teams) for (const a of [...side.gets, ...side.sends, ...side.drops]) {
    if (!a.playerId) continue;
    const c = cById.get(a.playerId); const row = rows.find((r) => r.playerId === a.playerId);
    // His salary this season (keeper engine, Oct 8 2026: one salary per player, no contract term).
    a.contract = c ? { salary: Number(c.salary), ...(deals.has(a.playerId) ? { years: deals.get(a.playerId)!.text } : {}) } : null;
    a.since = since.get(a.playerId) ? { dollars: Number(since.get(a.playerId).dollars) } : null;
    a.onIl = isIlSlot(row?.slot); a.inMinors = row?.slot === "minors" || row?.slot === "MiLB"; a.slot = row?.slot ?? null;
  }

  // This season's cap room, before and after (plan 3.4; one season since contracts went, Oct 8 2026).
  let cap: TradePageBlocks["cap"] = null;
  try {
    const cfg = hostedCapConfig(league.settings, season);
    if (cfg) {
      const ledger = await loadLedger(db, league.id);
      // Retained salary (contract leagues, step 2b): each share runs as the trade would set it.
      const after = sheetsAfterTrade(contracts as any, ledger, cfg, season, assets as any, retainedOn(league.settings) ? retainThroughOf(league, contracts as any, season) : undefined, await tradeDropDeadMoney(db, league, assets as any, season));
      // With an Active Roster Cap under a hard cap, each room is the tighter of the two.
      const e = resolveEnforcement(league.settings);
      cap = { on: true, unit: cfg.config.capUnit, seasons: [season], teams: teams.map((fid) => ({ franchiseId: fid, before: [roomUnderCaps(e, buildCapSheet(fid, contracts as any, ledger, cfg, season), reserveRosterOf(league.settings))], after: [roomUnderCaps(e, after.get(fid) ?? buildCapSheet(fid, contracts as any, ledger, cfg, season), reserveRosterOf(league.settings))] })) };
    } else cap = { on: false, unit: "$", seasons: [], teams: [] };
  } catch (e: any) { cap = { on: true, unit: "$", seasons: [], teams: [], note: "Cap sheets are not available right now." }; }

  // Roster fit: slots short and long, before and after (plan 6.3).
  const slots = tradeLineupSlots(league.settings);
  let fit: TradePageBlocks["fit"] = null;
  try {
    const finderPlayers = (list: RosterRow[], fid: string): FinderPlayer[] => list.filter((r) => r.franchiseId === fid && !isIlSlot(r.slot)).map((r) => ({ playerId: r.playerId, name: nm(r.playerId), positions: facts.get(r.playerId)?.positions ?? [], value: frvOf(ranks.staff.get(r.playerId) ?? null, ranks.dynasty.get(r.playerId) ?? null), rank: ranks.staff.get(r.playerId) ?? ranks.dynasty.get(r.playerId) ?? null, salary: 0 }));
    fit = teams.map((fid) => ({ franchiseId: fid, before: teamNeeds(finderPlayers(rows, fid), slots), after: teamNeeds(finderPlayers(after, fid), slots) }));
  } catch { fit = null; }

  // Tomorrow's lineup: who enters and leaves each starting lineup.
  let lineup: TradePageBlocks["lineup"] = null;
  try {
    const custom = customSlotsFor(league);
    const starters = (list: RosterRow[], fid: string) => startersOf(list.map((r) => ({ ...r, positions: facts.get(r.playerId)?.positions ?? [] })), fid, slots, custom);
    lineup = teams.map((fid) => {
      const b = starters(rows, fid), a = starters(after, fid);
      const enters = Array.from(a.entries()).filter(([id]) => !b.has(id)).map(([playerId, slot]) => ({ playerId, name: nm(playerId), slot }));
      const leaves = Array.from(b.entries()).filter(([id]) => !a.has(id)).map(([playerId, slot]) => ({ playerId, name: nm(playerId), slot }));
      return { franchiseId: fid, enters, leaves };
    });
  } catch { lineup = null; }

  // Category standings: each traded player's season line moves with him (counting stats only).
  let categories: TradePageBlocks["categories"] = null;
  try {
    const format = league.settings?.scoring?.format ?? "roto_5x5";
    if (isPointsFormat(format)) categories = { kind: "points", teams: [], note: "Category impact applies to roto and category leagues." };
    else {
      const s: any = await cachedSeasonStandings(db, league);
      const lines: Record<string, { franchiseId: string; value: number | null; points: number }[]> = s?.standings?.categories ?? {};
      const cats = Object.keys(lines);
      const scored = Object.values(lines).flat().some((l) => l.value != null && Number(l.value) !== 0);
      if (!cats.length || !scored) categories = { kind: "none", teams: [], note: "Category impact fills in once the season has stats." };
      else {
        const moving = assets.filter((a) => (a.kind === "player" || a.kind === "drop") && a.playerId).map((a) => a.playerId!);
        const totals = await playerTotals(db, moving, `${season}-01-01`, etDate(clockNow()));
        const sctx = scoringContext(league.settings);
        const contribution = (pid: string, cat: string) => { const t = totals.get(pid); return t ? derivedStat(cat, t, sctx) ?? 0 : 0; };
        const rankOf = (cat: string, list: { franchiseId: string; value: number | null }[], fid: string) => {
          const inv = isLowerBetter(cat, sctx);
          const sorted = list.filter((l) => l.value != null).sort((a, b) => (inv ? (a.value as number) - (b.value as number) : (b.value as number) - (a.value as number)));
          const i = sorted.findIndex((l) => l.franchiseId === fid); return i < 0 ? null : i + 1;
        };
        categories = { kind: "roto", teams: teams.map((fid) => ({ franchiseId: fid, rows: cats.map((cat) => {
          const rate = RATE_CATS.has(cat);
          const beforeList = lines[cat];
          const mine = beforeList.find((l) => l.franchiseId === fid);
          const afterList = rate ? beforeList : beforeList.map((l) => {
            if (l.value == null) return l;
            let v = Number(l.value);
            for (const a of assets) {
              if (a.kind === "player" && a.playerId) { if (a.from === l.franchiseId) v -= contribution(a.playerId, cat); if (a.to === l.franchiseId) v += contribution(a.playerId, cat); }
              if (a.kind === "drop" && a.playerId && a.from === l.franchiseId) v -= contribution(a.playerId, cat);
            }
            return { ...l, value: Math.round(v * 1000) / 1000 };
          });
          const afterMine = afterList.find((l) => l.franchiseId === fid);
          return { cat, rate, before: { value: mine?.value ?? null, rank: rankOf(cat, beforeList, fid) }, after: { value: afterMine?.value ?? null, rank: rankOf(cat, afterList, fid) } };
        }) })), note: `Season lines through today move with each player; rate stats are not projected. ${Math.round(seasonRemaining(league, etDate(clockNow())) * 100)}% of the season is left.` };
      }
    }
  } catch { categories = { kind: "none", teams: [], note: "Standings are not available right now." }; }

  // The keeper side: next season's cost, value and surplus per player, Keeper Value per team, the cap next season.
  const keeper = await tradeKeeperFor(db, league, assets).catch(() => null);

  return { shape: BLOCKS_SHAPE, deal, cap, fit, lineup, categories, keeper, computedAt: new Date(clockNow()).toISOString() };
}

/** Who reads the blocks: the teams they run and whether they are a commissioner. */
export type BlocksViewer = LineupViewer;

/**
 * Hide Rosters Until the Deadline: who a deal puts in or takes out of another team's lineup reads its
 * seats. The blocks hold every team's, so the viewer's cut is made here, for the page and for a deal not yet sent.
 */
export function viewerBlocks(blocks: TradePageBlocks, league: any, viewer: BlocksViewer): TradePageBlocks {
  return blocks.lineup && lineupsHiddenIn(league) ? { ...blocks, lineup: blocks.lineup.filter((l) => seesLineup(viewer, l.franchiseId)) } : blocks;
}

/**
 * The page's blocks for a deal not yet sent (the app's POST /trades/preview): the same engines as a stored trade's,
 * computed fresh (nothing to cache against), with the viewer's cut.
 */
export async function dealBlocks(db: HostedDb, league: any, assets: TradeAsset[], viewer: BlocksViewer, opts: { ranks?: RankLookup } = {}): Promise<TradePageBlocks> {
  const blocks = await computeBlocks(db, league, assets, new Map(), opts.ranks ?? (await defaultRanks()));
  return viewerBlocks(blocks, league, viewer);
}

/** The whole page. `viewer` decides the buttons. */
export async function tradePage(db: HostedDb, league: any, tradeId: string, viewer: { franchiseId: string | null; isCommissioner: boolean; /** Every team the viewer runs; defaults to franchiseId. */ franchiseIds?: string[] }, opts: { ranks?: RankLookup; nowMs?: number; fresh?: boolean } = {}) {
  const nowMs = opts.nowMs ?? clockNow();
  // hosted_trades.acceptances is jsonb: the franchise ids that accepted.
  const [trade] = await db.select().from(hostedTrades).where(eq(hostedTrades.id, tradeId)) as (Omit<typeof hostedTrades.$inferSelect, "acceptances"> & { acceptances: string[] })[];
  if (!trade || trade.leagueId !== league.id) return null;
  // T14: an offer nobody has accepted yet is private to its teams and the commissioner; to anyone else it is not found.
  if (!tradeVisibleTo(trade, { franchiseIds: viewer.franchiseIds ?? (viewer.franchiseId ? [viewer.franchiseId] : []), isCommissioner: viewer.isCommissioner })) return null;
  const assets: TradeAsset[] = (trade.payload as any)?.assets ?? [];
  const franchises = await teamManagersOf(db, league.id);
  const names = new Map<string, string>(franchises.map((f: any) => [String(f.id), String(f.name)] as [string, string]));
  let version = 1, groupOpen = 0;
  if (await tradesV2On(db)) {
    const [v] = await db.select({ version: hostedTradesV2.version, groupId: hostedTradesV2.groupId }).from(hostedTradesV2).where(eq(hostedTradesV2.id, tradeId));
    version = v?.version ?? 1;
    if (v?.groupId) { const sibs = await db.select({ id: hostedTradesV2.id }).from(hostedTradesV2).where(and(eq(hostedTradesV2.groupId, v.groupId), inArray(hostedTradesV2.status, ["offered", "accepted"]))); groupOpen = Math.max(0, sibs.length - 1); }
  }
  // Blocks: cached per trade version and status for ten minutes.
  const cacheOn = await tableExists(db, "hosted_trade_snapshots");
  let blocks: TradePageBlocks | null = null;
  if (cacheOn && !opts.fresh) {
    const [row] = await db.select().from(hostedTradeSnapshots).where(eq(hostedTradeSnapshots.tradeId, tradeId));
    if (row && row.version === version && row.status === trade.status && (row.blocks as any)?.shape === BLOCKS_SHAPE && nowMs - new Date(row.computedAt).getTime() < TTL_MS) blocks = row.blocks as TradePageBlocks;
  }
  if (!blocks) {
    blocks = await computeBlocks(db, league, assets, names, opts.ranks ?? (await defaultRanks()));
    if (cacheOn) {
      await db.insert(hostedTradeSnapshots).values({ tradeId, leagueId: league.id, version, status: trade.status, computedAt: new Date(nowMs), blocks })
        .onConflictDoUpdate({ target: hostedTradeSnapshots.tradeId, set: { version, status: trade.status, computedAt: new Date(nowMs), blocks } }).catch(() => {});
    }
  }
  // Review and timeline read fresh every time.
  const row = await findByRef(db, "tradeId", tradeId).catch(() => null);
  const review = (row?.review ?? null) as ReviewState | null;
  // An approved trade waiting for its day is no longer under review (respec Should Fix 12).
  const underReview = tradeUnderReview(trade.status, review, trade.payload);
  const teams = involved(assets);
  const mine = viewer.franchiseId;
  // Comments stay with the trade's teams and the commissioner once it is public (tradeThreadFor).
  const thread: any[] = tradeThreadFor((trade.payload as any)?.thread ?? [], trade, { franchiseIds: viewer.franchiseIds ?? (viewer.franchiseId ? [viewer.franchiseId] : []), isCommissioner: viewer.isCommissioner });
  const acceptedAt: Record<string, string> = (trade.payload as any)?.acceptedAt ?? {};
  const audits = await db.select({ action: hostedLeagueAudit.action, actorUserId: hostedLeagueAudit.actorUserId, payload: hostedLeagueAudit.payload, createdAt: hostedLeagueAudit.createdAt }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, league.id), sql`${hostedLeagueAudit.payload}->>'tradeId' = ${tradeId}`)).catch(() => []);
  const timeline: { at: string; text: string }[] = [];
  const word: Record<string, string> = { offer: "made the offer", counter: "sent a counter", decline: "declined", withdraw: "withdrew the offer", edit: "edited the offer", note: "" };
  for (const m of thread) {
    const who = m.by === "commissioner" ? "The commissioner" : m.by === "system" ? `${siteName()}` : names.get(m.by) ?? "A team";
    // Respec Must Fix 5: an offer the commissioner made for a team names that team, and who made it.
    if (m.byCommissioner && m.kind === "offer") { timeline.push({ at: m.at, text: `The commissioner made the offer for ${who}${m.text ? `: ${m.text}` : ""}` }); continue; }
    timeline.push({ at: m.at, text: m.kind === "note" ? `${who}: ${m.text}` : `${who} ${word[m.kind] ?? m.kind}${m.text ? `: ${m.text}` : ""}` });
  }
  for (const [fid, at] of Object.entries(acceptedAt)) timeline.push({ at, text: `${names.get(fid) ?? "A team"} accepted` });
  if (row?.review && (row.review as any).windowEndsAt && trade.status === "accepted") timeline.push({ at: row.updatedAt ? new Date(row.updatedAt).toISOString() : new Date(nowMs).toISOString(), text: review?.mode === "vote" ? "League vote opened" : review?.mode === "window" ? "Review window opened" : "Sent to the commissioner" });
  for (const a of audits) timeline.push({ at: new Date(a.createdAt).toISOString(), text: a.action === "trade_executed" ? "Trade went through" : a.action === "trade_reversed" ? "Trade reversed by the commissioner" : a.action === "roster_drop" ? `${names.get((a.payload as any)?.franchiseId) ?? "A team"} dropped a player to fit` : a.action.replace(/_/g, " ") });
  if (trade.status === "expired") timeline.push({ at: new Date(trade.updatedAt).toISOString(), text: "Offer expired" });
  if (trade.status === "vetoed") timeline.push({ at: new Date(trade.updatedAt).toISOString(), text: `Vetoed${(trade.review as any)?.reason ? `: ${(trade.review as any).reason}` : ""}` });
  timeline.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  // Trade engine plan 5.1, 5.2: disputes for everyone, signals for the commissioner and the parties (live for open trades).
  const flagRows = (await listFlags(db, league.id, [tradeId]).catch(() => ({} as Record<string, any[]>)))[tradeId] ?? [];
  const partyOrCommish = viewer.isCommissioner || (!!mine && teams.includes(mine));
  const disputes = flagRows.filter((f) => f.kind === "dispute").map((f) => ({ ...f, by: names.get(f.franchiseId ?? "") ?? "A team" }));
  // Rank-based signals stay internal (shownFlags).
  const signals = partyOrCommish && (trade.status === "offered" || trade.status === "accepted" || trade.status === "executed") ? shownFlags(await tradeSignals(db, league, trade, { ranks: opts.ranks, nowMs }).catch(() => [])) : [];
  // Past its deadline but not yet swept: reported as expired, with no Accept, Counter or Reject.
  const expired = offerExpired(trade, nowMs);
  const open = trade.status === "offered" && !expired;
  // The accepting team's drops: how many players it must name to fit, so Discord and the site can ask first.
  const dropsNeeded = open && !!mine && teams.includes(mine) && !(trade.acceptances as string[]).includes(mine) ? await acceptDropsNeeded(db, league, assets, mine, nowMs).catch(() => 0) : 0;
  const vetoes = underReview && review!.mode === "vote" ? await vetoesNeededFor(db, league, assets).catch(() => null) : null;
  const actions = tradeActions(trade, { mine, teams, expired, underReview, reviewMode: review?.mode, siblings: viewer.franchiseIds ?? [], voteClosed: tradeVoteClosed(review, trade.payload, nowMs) });
  // Respec Must Fix 6: what stops this team's Accept or Counter now (the deadline, a lock, the cap, a player another
  // accepted trade sends), read before the tap so the buttons stay off until it clears. Empty when nothing does.
  const blockers: TradeBlocker[] = (actions.accept || actions.counter) && mine ? await tradeBlockers(db, league, assets, { stage: "accept", actor: mine, tradeId, nowMs }).catch(() => []) : [];
  const proposedBy = proposedByOf(trade);
  const party = viewerIsParty(teams, viewer.franchiseIds ?? (mine ? [mine] : []));
  return {
    trade: { id: trade.id, status: trade.status, proposerFranchiseId: trade.proposerFranchiseId, acceptances: trade.acceptances, expiresAt: trade.expiresAt, executedAt: trade.executedAt, createdAt: trade.createdAt, updatedAt: trade.updatedAt, byCommissioner: !!(trade.payload as any)?.byCommissioner,
      // Respec Must Fix 5: the team the offer is from (for a commissioner's offer, the team it was made for; null for an
      // older one between other teams that named none) and whether the commissioner made it.
      proposedBy: proposedBy ? { franchiseId: proposedBy, name: names.get(proposedBy) ?? "A team" } : null,
      madeByCommissioner: !!(trade.payload as any)?.byCommissioner,
      // Respec: one state per chip (D-States), for the viewer (shared/hosted/trades.ts TradeFlowStatus).
      flowStatus: tradeFlowStatus(trade, { mine, teams, expired, underReview, reviewMode: review?.mode }),
      counterOf: (trade.payload as any)?.counterOf ?? null, version, groupOpen, assets, expired, effectiveOn: trade.status === "accepted" ? ((trade.payload as any)?.effectiveOn ?? null) : null, heldFor: trade.status === "accepted" ? ((trade.payload as any)?.heldFor ?? null) : null },
    teams: teams.map((id) => ({ id, name: names.get(id) ?? "A team", accepted: (trade.acceptances as string[]).includes(id) })),
    review: underReview ? { mode: review!.mode, windowEndsAt: review!.windowEndsAt ?? null, hoursLeft: hoursLeft(review, nowMs), votes: review!.votes ?? {}, myVote: mine ? (review!.votes ?? {})[mine] ?? null : null, reason: review!.reason ?? null, vetoesNeeded: vetoes } : null,
    // WP6 6.1: why an accepted trade has not gone through, for the commissioner's Retry and the parties.
    blocked: trade.status === "accepted" && (trade.payload as any)?.blocked ? { reason: String((trade.payload as any).blocked.reason ?? ""), at: (trade.payload as any).blocked.at ?? null, firstAt: (trade.payload as any).blocked.firstAt ?? null } : null,
    dropsNeeded,
    blockers,
    can: {
      ...actions,
      // An offer the commissioner sent for other teams: any commissioner may pull it (it has no proposing team).
      withdraw: actions.withdraw || commissionerMayWithdraw(trade, viewer),
      // TRADE-6, TRADE-8: one rule with the Trades panel and the ledger; never for a commissioner in the deal.
      resolve: commissionerMayResolve({ accepted: trade.status === "accepted", underReview, blocked: !!(trade.payload as any)?.blocked }, { isCommissioner: viewer.isCommissioner, party: viewerIsParty(teams, viewer.franchiseIds ?? (mine ? [mine] : [])) }),
      // Veto stays on a trade held for midnight until it executes (it can still be stopped); never for a party.
      veto: commissionerMayVeto({ accepted: trade.status === "accepted" }, { isCommissioner: viewer.isCommissioner, party: viewerIsParty(teams, viewer.franchiseIds ?? (mine ? [mine] : [])) }),
      // TRADE-4: the ledger's Reverse, here too; it posts to the ledger row (`txId`).
      reverse: commissionerMayReverse({ executed: trade.status === "executed" }, viewer) && !!row?.id,
      edit: commissionerMayEdit(trade, viewer),
      // Respec Must Fix 11: the teams in it and any commissioner of the league (the route posts as the commissioner).
      comment: mayCommentOnTrade(trade, { franchiseIds: viewer.franchiseIds ?? (mine ? [mine] : []), isCommissioner: viewer.isCommissioner }),
      flag: tradeFlagOpen(trade, league.settings, nowMs) && !!mine && !disputes.some((d) => d.franchiseId === mine) && flagForCommissionerOffered({ isCommissioner: viewer.isCommissioner, party }),
    },
    disputes,
    signals,
    thread,
    timeline,
    // The cached blocks hold every team's lineup moves; the viewer reads their cut (viewerBlocks).
    blocks: viewerBlocks(blocks, league, { franchiseIds: viewer.franchiseIds ?? (viewer.franchiseId ? [viewer.franchiseId] : []), isCommissioner: viewer.isCommissioner }),
    url: `/leagues/fun/${league.settings?.leagueNumber ?? league.id}?tab=league&trade=${trade.id}`,
    // The trade's ledger row, which the commissioner's Reverse posts to (the same route the Transactions ledger uses).
    txId: viewer.isCommissioner ? row?.id ?? null : null,
  };
}
