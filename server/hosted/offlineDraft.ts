/**
 * Offline draft entry (dynasty build plan 4.3). The commissioner pastes the
 * results of a draft held elsewhere; snake picks are applied in order
 * through the same engine (so the board, events and roster fill all match a
 * live draft), auction lots are written as won lots with their bids and
 * years. A dry run reports what would match before anything is written.
 * The app sends the same results as a list of picks by id (`picks`): in a
 * snake draft each names its slot, and every slot is checked against the
 * board before the first pick is written.
 */
import { and, eq, sql } from "drizzle-orm";
import { hostedDraftEvents, hostedDraftSelections, hostedDrafts, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedDraftsV2, hostedDraftSelectionsV2 } from "../../shared/models/hostedDraftsV2";
import { players } from "../../shared/models/players";
import { applyPick, lockDraftRow, markDraftPicksUsed, ownerForPick, supersedeClockNotices } from "./draftEngine";
import { DraftEngineError, err } from "./core/errors";
import type { HostedDb } from "./core/db";
import { notifyDraftLifecycleTx } from "./notifyEvents";
import { handOffCompletedDraft } from "./draftHandoff";
import { saveDraftOptions } from "./draftOptions";
import { auctionOn, realignLotAfterEntry, settingsOf, teamBooks } from "./auctionEngine";
import { launchDraft } from "./draftLaunch";
import { holdForKeeperCut } from "./draftStartGuard";
import { owedPicksOf, totalPicks } from "./draftMath";
import { tableExists } from "./schemaProbe";
import { offlineRowsFromPicks, parseOfflineRows, nameKey, type OfflinePick, type OfflineRow } from "@shared/hosted/offlineDraft";
import { overallLabel } from "@shared/mockDraft/trades";
import { maxBidFor, auctionDone } from "@shared/hosted/auction";
import { fmtMoney } from "@shared/hosted/money";
import { resolveCopies } from "@shared/hosted/playerPool";
import { draftById, leagueSettingsOf, playerNameRows } from "./rows";

export interface ResolvedRow extends OfflineRow { playerId: string | null; playerName: string | null; franchiseId: string | null; problem: string | null }

/**
 * Match pasted names to players (id or loose name) and teams (id, name or abbreviation). With `poolIds` (a Football
 * Playoff Draft's frozen pool, D6) names match only players in that pool, so a namesake elsewhere never makes a line
 * ambiguous; otherwise the whole players table is searched. `opts.ids`: every row names its player by id (the app's
 * list), so no name is searched.
 */
export async function resolveOfflineRows(db: HostedDb, leagueId: string, rows: OfflineRow[], isInPool: (id: string) => boolean, poolIds?: readonly string[], opts: { ids?: boolean } = {}): Promise<ResolvedRow[]> {
  const franchises = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name, abbrev: hostedFranchises.abbrev }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId));
  const teamByKey = new Map<string, string>();
  for (const f of franchises) { teamByKey.set(f.id, f.id); teamByKey.set(nameKey(f.name), f.id); if (f.abbrev) teamByKey.set(nameKey(f.abbrev), f.id); }
  const havePlayers = await tableExists(db, "players");
  const names = Array.from(new Set(rows.map((r) => r.player)));
  const byKey = new Map<string, { id: string; name: string }[]>();
  const byId = new Map<string, string>();
  // Each player once under his name key, however many surname reads return him (a short surname matches many names).
  const keyed = (p: { id: string; name: string }) => {
    if (byId.has(p.id)) return;
    byId.set(p.id, p.name);
    const k = nameKey(p.name);
    const list = byKey.get(k);
    if (list) list.push({ id: p.id, name: p.name }); else byKey.set(k, [{ id: p.id, name: p.name }]);
  };
  if (havePlayers && names.length && opts.ids) {
    for (let i = 0; i < names.length; i += 1000) {
      const found = await playerNameRows(db, names.slice(i, i + 1000));
      for (const p of found) byId.set(p.id, p.name);
    }
  } else if (havePlayers && names.length && poolIds) {
    for (let i = 0; i < poolIds.length; i += 1000) {
      const found = await playerNameRows(db, poolIds.slice(i, i + 1000) as string[]);
      for (const p of found) keyed(p);
    }
  } else if (havePlayers && names.length) {
    // One query per distinct surname keeps it simple; drafts are a few hundred lines at most.
    const surnames = Array.from(new Set(names.map((n) => nameKey(n).split(" ").pop() ?? "").filter(Boolean)));
    for (let i = 0; i < surnames.length; i += 50) {
      const chunk = surnames.slice(i, i + 50);
      const found = await db.select({ id: players.id, name: players.name }).from(players)
        .where(sql`lower(${players.name}) ~ ${"(" + chunk.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")"}`);
      for (const p of found) keyed(p);
    }
    const ids = names.filter((n) => !byKey.has(nameKey(n)));
    if (ids.length) {
      const found = await db.select({ id: players.id, name: players.name }).from(players).where(sql`${players.id} in (${sql.join(ids.map((x) => sql`${x}`), sql`, `)})`);
      for (const p of found) byId.set(p.id, p.name);
    }
  }
  return rows.map((r) => {
    let playerId: string | null = null; let playerName: string | null = null; let problem: string | null = null;
    if (byId.has(r.player)) { playerId = r.player; playerName = byId.get(r.player)!; }
    else if (opts.ids && havePlayers) problem = `line ${r.line}: no player with the id ${r.player}`;
    else {
      const hits = byKey.get(nameKey(r.player)) ?? [];
      if (hits.length === 1) { playerId = hits[0].id; playerName = hits[0].name; }
      else if (hits.length > 1) problem = `line ${r.line}: ${hits.length} players named ${r.player}`;
      else if (!havePlayers && isInPool(r.player)) { playerId = r.player; playerName = r.player; }
      else problem = `line ${r.line}: no player named ${r.player}`;
    }
    if (playerId && !isInPool(playerId)) problem = problem ?? `line ${r.line}: ${playerName ?? r.player} is not in this draft's pool`;
    const franchiseId = r.team ? teamByKey.get(r.team) ?? teamByKey.get(nameKey(r.team)) ?? null : null;
    if (r.team && !franchiseId) problem = problem ?? `line ${r.line}: no team named ${r.team}`;
    return { ...r, playerId, playerName, franchiseId, problem };
  });
}

export interface OfflineInput {
  draftId: string;
  /** The pasted results (the website). */
  text?: string;
  /** Or the results as a list of picks by id (the app); wins over `text`. */
  picks?: readonly OfflinePick[];
  finish?: boolean; dryRun?: boolean; actorUserId: string; isInPool: (id: string) => boolean;
  /** Match names inside this pool only (football, D6). */ poolIds?: readonly string[];
  /** The commissioner confirmed the keeper cut the first results start (draftStartGuard.ts); `app`: the iPhone app's refusal words. */
  confirmKeeperCut?: boolean; app?: boolean;
}
export interface OfflineResult { applied: number; total: number; problems: string[]; /** Lines passed over without harm (a keeper already in his slot). */ skipped: string[]; rows: ResolvedRow[]; finished: boolean; dryRun: boolean }

/** Enter pasted results. Snake: picks in order from the current pick. Auction: won lots with bids. */
export async function enterOfflineResults(db: HostedDb, input: OfflineInput, nowMs: number): Promise<OfflineResult> {
  const base = await draftById(db, input.draftId);
  if (!base) throw err("not_found", "draft not found");
  if (base.status === "complete") throw err("bad_state", "the draft is complete; undo picks to change it");
  let format: "snake" | "auction" = "snake";
  let auctionRow: any = null;
  if (await auctionOn(db)) { const [v2] = await db.select({ format: hostedDraftsV2.format, auction: hostedDraftsV2.auction, mode: hostedDraftsV2.mode }).from(hostedDraftsV2).where(eq(hostedDraftsV2.id, input.draftId)); if (v2?.format === "auction") { format = "auction"; auctionRow = v2; } }
  const teams = ((base.draftOrder as string[] | null) ?? []).length;
  const parsed = input.picks ? offlineRowsFromPicks(input.picks, { teams, auction: format === "auction" }) : parseOfflineRows(input.text ?? "");
  const rows = await resolveOfflineRows(db, base.leagueId, parsed.rows, input.isInPool, input.poolIds, { ids: !!input.picks });
  const problems = [...parsed.problems, ...rows.map((r) => r.problem).filter((p): p is string => !!p)];
  if (format === "auction") for (const r of rows) { if (!r.problem && !r.franchiseId) problems.push(`line ${r.line}: an auction line needs the team`); if (!r.problem && r.bid == null) problems.push(`line ${r.line}: an auction line needs the winning bid`); }
  // A winning bid is whole dollars and at least the minimum bid (AU5), as a bid in the room is.
  if (format === "auction") {
    const minBid = settingsOf(auctionRow).minBid;
    for (const r of rows) if (!r.problem && r.bid != null && (!Number.isInteger(Number(r.bid)) || Number(r.bid) < minBid)) problems.push(`line ${r.line}: the winning bid must be a whole number of dollars, at least ${fmtMoney(minBid)}`);
  }
  // DC13: a paused draft takes no picks; the check says so before the match step, not one line into the entry.
  if (base.status === "paused") problems.unshift(PAUSED);
  // PD8: a player named twice, or one already on the board, is a problem line in the check, before anything is written.
  problems.push(...await repeatProblems(db, base, rows));
  // Picks that name their slots: each must be the next open pick and belong to the team named, before anything is written.
  // A scheduled draft seats its keepers when it starts, so only the slots' owners are checked until then.
  const placed = format === "snake" && rows.some((r) => r.pickNo != null);
  if (placed && !problems.length) problems.push(...await slotProblems(db, base, rows, { order: base.status !== "scheduled" }));
  const out: OfflineResult = { applied: 0, total: rows.length, problems, skipped: [], rows, finished: false, dryRun: !!input.dryRun };
  if (input.dryRun || problems.length) return out;
  if (rows.length === 0 && !input.finish) return out;

  if (base.status === "scheduled") {
    // Entering the first results starts the draft, which cuts keepers: held for the commissioner's confirm.
    await holdForKeeperCut(db, input.draftId, "offline", { confirmed: input.confirmKeeperCut === true, app: input.app, nowMs });
    await launchDraft(db, input.draftId, input.actorUserId, nowMs);
    if (placed) {
      const started = (await draftById(db, input.draftId))!;
      out.problems.push(...await slotProblems(db, started, rows, { order: true }));
      if (out.problems.length) return out;
    }
  }

  if (format === "snake") {
    // Keeper customization: kept players already sit in their slots; a pasted line naming one is a note, not a failure.
    const keeperIds = await keeperIdsOf(db, input.draftId);
    for (const r of rows) {
      if (r.playerId && keeperIds.has(r.playerId)) { out.skipped.push(`line ${r.line}: ${r.playerName ?? r.player} is a keeper and already in his slot`); continue; }
      const d = (await draftById(db, input.draftId))!;
      if (d.status !== "active" || d.currentPickNo == null) { out.problems.push(stopLine(r.line, d.status === "paused" ? PAUSED : "the draft has no open pick left", out.applied)); break; }
      if (r.pickNo != null && r.pickNo !== d.currentPickNo) { out.problems.push(stopLine(r.line, `pick ${overallLabel(r.pickNo, teams)} is not the next open pick; ${overallLabel(d.currentPickNo, teams)} is`, out.applied)); break; }
      // A traded pick belongs to its new owner, in a rookie draft or a startup draft with pick rows.
      const onClock = (await ownerForPick(db, d, d.currentPickNo)).franchiseId;
      if (r.franchiseId && r.franchiseId !== onClock) { out.problems.push(stopLine(r.line, `pick ${d.currentPickNo} belongs to another team, not ${r.team}`, out.applied)); break; }
      try {
        await applyPick(db, { draftId: input.draftId, pickNo: d.currentPickNo, playerId: r.playerId!, madeBy: "commissioner", madeByUserId: input.actorUserId, isInPool: input.isInPool }, nowMs);
      } catch (e) {
        if (!(e instanceof DraftEngineError)) throw e;
        out.problems.push(stopLine(r.line, `${r.playerName ?? r.player}: ${e.message}`, out.applied));
        break;
      }
      out.applied++;
    }
  } else {
    await db.transaction(async (tx) => {
      await lockDraftRow(tx, input.draftId); // the auction engine's lot writes take the same lock (DR2, DR10)
      const d = (await tx.select().from(hostedDraftsV2).where(eq(hostedDraftsV2.id, input.draftId)))[0];
      const s = settingsOf(d);
      const order = d.draftOrder as string[];
      const taken = new Set<string>((await tx.select({ playerId: hostedDraftSelectionsV2.playerId }).from(hostedDraftSelectionsV2).where(eq(hostedDraftSelectionsV2.draftId, input.draftId))).map((x) => x.playerId));
      const [cnt] = await tx.select({ n: sql<number>`count(*)` }).from(hostedDraftSelectionsV2).where(eq(hostedDraftSelectionsV2.draftId, input.draftId));
      let pickNo = Number(cnt?.n ?? 0);
      for (const r of rows) {
        if (taken.has(r.playerId!)) { out.problems.push(`line ${r.line}: ${r.playerName} is already on a roster`); break; }
        const books = await teamBooks(tx, input.draftId, order);
        const cap = maxBidFor(s, books[r.franchiseId!] ?? { spent: 0, filled: 0 }, d.rounds);
        if (cap < s.minBid) { out.problems.push(`line ${r.line}: ${r.team} has no roster spot left`); break; }
        if (Number(r.bid) > cap) { out.problems.push(`line ${r.line}: ${r.team} can pay at most ${cap}`); break; }
        pickNo += 1;
        await tx.insert(hostedDraftSelectionsV2).values({ draftId: input.draftId, pickNo, round: (books[r.franchiseId!]?.filled ?? 0) + 1, slotInRound: pickNo, franchiseId: r.franchiseId!, playerId: r.playerId!, madeBy: "commissioner", madeByUserId: input.actorUserId, bid: String(r.bid) });
        taken.add(r.playerId!);
        const [row] = await tx.select({ max: hostedDraftEvents.seq }).from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, input.draftId)).orderBy(sql`${hostedDraftEvents.seq} desc`).limit(1);
        await tx.insert(hostedDraftEvents).values({ draftId: input.draftId, seq: Number(row?.max ?? 0) + 1, type: "pick_made", payload: { pickNo, franchiseId: r.franchiseId, playerId: r.playerId, madeBy: "commissioner", bid: r.bid } });
      }
      const books = await teamBooks(tx, input.draftId, order);
      const filled = Object.fromEntries(order.map((id) => [id, books[id]?.filled ?? 0]));
      if (auctionDone(order, filled, d.rounds) || input.finish) {
        await tx.update(hostedDraftsV2).set({ status: "complete", currentLot: null, currentPickDeadline: null, completedAt: new Date(nowMs), updatedAt: new Date(nowMs) }).where(eq(hostedDraftsV2.id, input.draftId));
        const [row] = await tx.select({ max: hostedDraftEvents.seq }).from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, input.draftId)).orderBy(sql`${hostedDraftEvents.seq} desc`).limit(1);
        await tx.insert(hostedDraftEvents).values({ draftId: input.draftId, seq: Number(row?.max ?? 0) + 1, type: "draft_completed", payload: { totalPicks: pickNo, offline: true } });
        await notifyDraftLifecycleTx(tx, d, "draft_complete", { nowMs, actorUserId: input.actorUserId, extra: { totalPicks: pickNo } });
        await handOffCompletedDraft(tx, d.leagueId); // WP8 8.1
        out.finished = true;
      } else {
        // The lot the engine opened at the start (or a live one) took a pick number these rows now hold (DR10).
        await realignLotAfterEntry(tx, input.draftId, nowMs);
      }
      out.applied = pickNo - Number(cnt?.n ?? 0);
    });
  }

  if (format === "snake" && input.finish && !out.problems.length) {
    const r = await finishDraft(db, input.draftId, input.actorUserId, nowMs);
    out.finished = r.finished;
  } else if (format === "snake") {
    const [d] = await db.select({ status: hostedDrafts.status }).from(hostedDrafts).where(eq(hostedDrafts.id, input.draftId));
    out.finished = d?.status === "complete";
  }
  await db.insert(hostedLeagueAudit).values({ leagueId: base.leagueId, actorUserId: input.actorUserId, action: "draft_offline_entry", payload: { draftId: input.draftId, applied: out.applied, finished: out.finished, problems: out.problems.slice(0, 20) } });
  return out;
}

/** DC13: the line for an entry into a paused draft. */
const PAUSED = "The draft is paused. Resume the draft to enter picks.";

/** PD8: the problem line for the line an entry stopped at, with how many picks it had already entered. */
function stopLine(line: number, message: string, applied: number): string {
  if (applied === 0) return `line ${line}: ${message}`;
  return `line ${line}: ${message}${message.endsWith(".") ? "" : "."} ${applied === 1 ? "The 1 pick before it went in." : `The ${applied} picks before it went in.`}`;
}

/**
 * PD8: with one copy of each player, a player named on two lines, or already drafted on this board, is a problem line,
 * so the check catches it before the entry would stop halfway. A keeper is passed over as the entry passes him. With
 * more copies two teams may take the same player, so the engine decides each line.
 */
async function repeatProblems(db: HostedDb, draft: typeof hostedDrafts.$inferSelect, rows: readonly ResolvedRow[]): Promise<string[]> {
  const lg = await leagueSettingsOf(db, draft.leagueId);
  if (resolveCopies(lg?.settings) > 1) return [];
  const keepers = await keeperIdsOf(db, draft.id);
  const drafted = new Set<string>((await db.select({ playerId: hostedDraftSelections.playerId }).from(hostedDraftSelections)
    .where(eq(hostedDraftSelections.draftId, draft.id))).map((x) => String(x.playerId)));
  const firstLine = new Map<string, number>();
  const problems: string[] = [];
  for (const r of rows) {
    if (!r.playerId || keepers.has(r.playerId)) continue;
    const name = r.playerName ?? r.player;
    const first = firstLine.get(r.playerId);
    if (first != null) problems.push(`line ${r.line}: ${name} is on line ${first} too`);
    else if (drafted.has(r.playerId)) problems.push(`line ${r.line}: ${name} is already drafted`);
    if (first == null) firstLine.set(r.playerId, r.line);
  }
  return problems;
}

/** The players a draft's keepers hold, already in their slots. */
async function keeperIdsOf(db: HostedDb, draftId: string): Promise<Set<string>> {
  return new Set<string>((await db.select({ playerId: hostedDraftSelections.playerId }).from(hostedDraftSelections)
    .where(and(eq(hostedDraftSelections.draftId, draftId), eq(hostedDraftSelections.madeBy, "keeper")))).map((x) => String(x.playerId)));
}

/**
 * Snake rows that name their slots, against the board as it stands: each slot on the board and held by the team the row
 * names, and (`order`) each the next open pick in turn, the way the rows will be entered. A row naming a keeper is passed
 * over, as the entry passes it. The first slot out of turn stops the check, as it would stop the entry.
 */
async function slotProblems(db: HostedDb, draft: typeof hostedDrafts.$inferSelect, rows: readonly ResolvedRow[], opts: { order: boolean }): Promise<string[]> {
  const teams = ((draft.draftOrder as string[] | null) ?? []).length;
  const total = totalPicks(draft.rounds, teams);
  const label = (pickNo: number) => overallLabel(pickNo, teams);
  const taken = await db.select({ pickNo: hostedDraftSelections.pickNo }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id));
  const filled = new Set<number>(taken.map((x) => Number(x.pickNo)));
  const keepers = await keeperIdsOf(db, draft.id);
  const open = (from: number) => { let p = from; while (p <= total && filled.has(p)) p++; return p; };
  let next = open(Number(draft.currentPickNo ?? 1));
  const problems: string[] = [];
  for (const r of rows) {
    if (r.pickNo == null || (r.playerId && keepers.has(r.playerId))) continue;
    if (r.pickNo > total) { problems.push(`line ${r.line}: the draft has ${total} picks, so pick ${label(r.pickNo)} is not on the board`); break; }
    if (opts.order && r.pickNo !== next) { problems.push(`line ${r.line}: pick ${label(r.pickNo)} is not the next open pick; ${next > total ? "none is left" : `${label(next)} is`}`); break; }
    const owner = (await ownerForPick(db, draft, r.pickNo)).franchiseId;
    if (r.franchiseId && r.franchiseId !== owner) { problems.push(`line ${r.line}: pick ${label(r.pickNo)} belongs to another team, not ${r.team}`); break; }
    if (opts.order) next = open(r.pickNo + 1);
  }
  return problems;
}

/** Close a snake draft with picks left open (a short draft, or one finished elsewhere). */
export async function finishDraft(db: HostedDb, draftId: string, actorUserId: string, nowMs: number) {
  return db.transaction(async (tx) => {
    const d = await draftById(tx, draftId);
    if (!d) throw err("not_found", "draft not found");
    if (d.status === "complete") return { finished: true, alreadyComplete: true };
    if (d.status === "scheduled") throw err("bad_state", "start the draft or enter its picks first");
    const [cnt] = await tx.select({ n: sql<number>`count(*)` }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draftId));
    // Finish Draft Now ends what is still owed too: those picks stay empty, like any open pick.
    if (owedPicksOf(d).length) await saveDraftOptions(tx, draftId, { owedPicks: undefined });
    await tx.update(hostedDrafts).set({ status: "complete", currentPickNo: null, currentPickDeadline: null, completedAt: new Date(nowMs), updatedAt: new Date(nowMs) }).where(eq(hostedDrafts.id, draftId));
    await markDraftPicksUsed(tx, d);
    // WP4 4.9: the open pick's clock warning must not land after the draft is closed.
    await supersedeClockNotices(tx, draftId);
    const [row] = await tx.select({ max: hostedDraftEvents.seq }).from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, draftId)).orderBy(sql`${hostedDraftEvents.seq} desc`).limit(1);
    const made = Number(cnt?.n ?? 0);
    const total = totalPicks(d.rounds, (d.draftOrder as string[]).length);
    await tx.insert(hostedDraftEvents).values({ draftId, seq: Number(row?.max ?? 0) + 1, type: "draft_completed", payload: { totalPicks: total, made, finishedEarly: true } });
    await tx.insert(hostedLeagueAudit).values({ leagueId: d.leagueId, actorUserId, action: "draft_finished_early", payload: { draftId, made } });
    await notifyDraftLifecycleTx(tx, d, "draft_complete", { nowMs, actorUserId, extra: { totalPicks: total, made } });
    await handOffCompletedDraft(tx, d.leagueId); // WP8 8.1
    return { finished: true, alreadyComplete: false };
  });
}

void and;
