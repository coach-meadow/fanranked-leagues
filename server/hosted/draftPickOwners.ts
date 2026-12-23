/** Who owns each pick: the order with its traded picks, each pick's row, and marking a pick used. */
import { and, eq, inArray, sql } from "drizzle-orm";
import { pickLabel } from "@shared/hosted/pickLabel";
import {
  hostedDrafts, hostedDraftSelections, hostedFranchises, hostedLeagueAudit, hostedDraftPicks, type HostedDraft,
  type HostedDraftPick, hostedLeagues as hostedLeaguesForRules,
} from "../../shared/models/hostedLeagues";
import { tableExists } from "./schemaProbe";
import {
  franchiseForPick, overallToRoundSlot, totalPicks, franchiseForDraftPick, draftOptionsOf, equalRosterLine,
  equalRosterReceiver, type DraftOrderKind, type Reversal,
} from "./draftMath";
import type { HostedDb } from "./core/db";
import { appendEvent, postSystemLine } from "./draftEvents";

/**
 * Equal Roster Size After the Draft: the pick about to come up leaves a team that already has a player for
 * every round, for the team furthest short. It runs as each pick comes up, not once at the start, so a pick traded
 * during the draft counts too. The pick row moves, so everything that reads who holds a pick follows. Off, one options
 * read. The team that took it, or null.
 */
export async function balancePick(tx: HostedDb, draft: HostedDraft, pickNo: number, nowMs: number): Promise<string | null> {
  if (!draftOptionsOf(draft).equalRosters) return null;
  const rows = await pickRowsFor(tx, draft);
  const row = rows[pickNo];
  if (!row) return null;
  const filled: Record<string, number> = {};
  const open: Record<string, number> = {};
  const made = new Set<number>();
  for (const s of await tx.select({ pickNo: hostedDraftSelections.pickNo, franchiseId: hostedDraftSelections.franchiseId }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id))) {
    filled[s.franchiseId] = (filled[s.franchiseId] ?? 0) + 1;
    made.add(Number(s.pickNo));
  }
  for (let pn = 1; pn <= totalPicksOf(draft); pn++) {
    if (made.has(pn)) continue;
    const holder = rows[pn]?.franchiseId ?? franchiseForDraftPick(pn, draft);
    open[holder] = (open[holder] ?? 0) + 1;
  }
  const rounds = Number(draft.rounds);
  const to = equalRosterReceiver({ owner: row.franchiseId, rounds, order: draft.draftOrder as string[], filled, open });
  if (!to) return null;
  await tx.update(hostedDraftPicks).set({ currentFranchiseId: to }).where(eq(hostedDraftPicks.id, row.pickId));
  await appendEvent(tx, draft.id, "pick_reassigned", { pickNo, franchiseId: to, originalFranchiseId: row.originalFranchiseId, from: row.franchiseId, reason: "equal_rosters" });
  await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId: "system", action: "draft_pick_balanced", payload: { draftId: draft.id, pickNo, from: row.franchiseId, to } });
  const names: { id: string; name: string }[] = await tx.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(inArray(hostedFranchises.id, [row.franchiseId, to]));
  const nameOf = (id: string) => names.find((f) => f.id === id)?.name ?? "A team";
  const { round, slotInRound } = overallToRoundSlot(pickNo, (draft.draftOrder as string[]).length);
  await postSystemLine(tx, draft.id, equalRosterLine(nameOf(row.franchiseId), nameOf(to), pickLabel(round, slotInRound), rounds), nowMs);
  return to;
}

/** Advance to a given pick number (or complete), setting clock + notifications. */
/**
 * Whose pick is it (hardening plan 3.2)? The snake gives the slot's original owner; when the
 * league tracks pick ownership and that slot's pick for this season changed hands, the current
 * owner is on the clock. A startup draft scheduled since Sep 26 2026 has pick rows too
 * (ensureStartupPicks); one scheduled before has none, so the snake stands as it is.
 */
export async function ownerForPick(tx: HostedDb, draft: Pick<HostedDraft, "leagueId" | "type" | "draftOrder" | "thirdRoundReversal" | "poolFilter">, pickNo: number): Promise<{ franchiseId: string; originalFranchiseId: string; round: number; season: number | null; pickId: string | null }> {
  const order = draft.draftOrder as string[];
  const original = franchiseForDraftPick(pickNo, draft);
  const round = Math.ceil(pickNo / order.length);
  const plain = { franchiseId: original, originalFranchiseId: original, round, season: null, pickId: null };
  // A reserve or supplemental draft has no tradeable pick rows of its own: the season's rows belong to the rookie draft (DR6).
  if (draft.type === "reserve" || draft.type === "supplemental" || !(await tableExists(tx, "hosted_draft_picks"))) return plain;
  const [league] = await tx.select({ seasonYear: hostedLeaguesForRules.seasonYear }).from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, draft.leagueId));
  if (!league) return plain;
  const [pick] = await tx.select({ id: hostedDraftPicks.id, current: hostedDraftPicks.currentFranchiseId }).from(hostedDraftPicks)
    .where(and(eq(hostedDraftPicks.leagueId, draft.leagueId), eq(hostedDraftPicks.season, league.seasonYear), eq(hostedDraftPicks.round, round), eq(hostedDraftPicks.originalFranchiseId, original)));
  return { franchiseId: pick?.current ?? original, originalFranchiseId: original, round, season: league.seasonYear, pickId: pick?.id ?? null };
}

/**
 * Equal Roster Size After the Draft (SD5): why a pick cannot go to this team in a trade now, or null. In a running draft
 * that holds rosters equal, a team that already has a player for every round cannot take one of that draft's open
 * picks: the pick on the clock was balanced when it came up, so the team would end a player over and another a player
 * short, and a later pick would only be moved on to a team that is short, the trade paid for nothing.
 */
export async function equalRosterTradeProblem(tx: HostedDb, leagueId: string, pickId: string, toFranchiseId: string): Promise<string | null> {
  const drafts = await tx.select().from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, leagueId), inArray(hostedDrafts.status, ["active", "paused"])));
  for (const draft of drafts) {
    if (!draftOptionsOf(draft).equalRosters) continue;
    if (!Object.values(await pickRowsFor(tx, draft)).some((r) => r.pickId === pickId && !r.used)) continue;
    const [{ n }] = await tx.select({ n: sql<number>`count(*)` }).from(hostedDraftSelections)
      .where(and(eq(hostedDraftSelections.draftId, draft.id), eq(hostedDraftSelections.franchiseId, toFranchiseId)));
    if (Number(n) < Number(draft.rounds)) continue;
    const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, toFranchiseId));
    return `${f?.name ?? "That team"} already has a player for every round of the draft. With Equal Roster Size After the Draft on, it cannot take another pick in this draft.`;
  }
  return null;
}

/** Every pick whose owner is not the slot's original team, keyed by overall pick number, for the room. */
/** rounds x teams, for callers that only hold the draft row. */
export function totalPicksOf(draft: { rounds: number; draftOrder: unknown }): number {
  const order = Array.isArray(draft.draftOrder) ? draft.draftOrder : [];
  return totalPicks(Number(draft.rounds ?? 0), order.length);
}

export async function pickOwnersFor(db: HostedDb, draft: HostedDraft): Promise<Record<number, { franchiseId: string; originalFranchiseId: string }>> {
  const out: Record<number, { franchiseId: string; originalFranchiseId: string }> = {};
  for (const [pn, row] of Object.entries(await pickRowsFor(db, draft))) {
    if (row.franchiseId !== row.originalFranchiseId) out[Number(pn)] = { franchiseId: row.franchiseId, originalFranchiseId: row.originalFranchiseId };
  }
  return out;
}

/** Every pick of the draft that has a pick row this season, keyed by overall pick number: the room offers the open ones for trade. */
export async function pickRowsFor(db: HostedDb, draft: HostedDraft): Promise<Record<number, { pickId: string; franchiseId: string; originalFranchiseId: string; used: boolean }>> {
  const out: Record<number, { pickId: string; franchiseId: string; originalFranchiseId: string; used: boolean }> = {};
  const order = draft.draftOrder as string[];
  if (!order?.length || draft.type === "reserve" || draft.type === "supplemental" || !(await tableExists(db, "hosted_draft_picks"))) return out;
  const [league] = await db.select({ seasonYear: hostedLeaguesForRules.seasonYear }).from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, draft.leagueId));
  if (!league) return out;
  const rows: HostedDraftPick[] = await db.select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, draft.leagueId), eq(hostedDraftPicks.season, league.seasonYear)));
  const byKey = new Map<string, HostedDraftPick>(rows.map((r) => [`${r.round}|${r.originalFranchiseId}`, r]));
  const total = totalPicks(draft.rounds, order.length);
  for (let pn = 1; pn <= total; pn++) {
    const original = franchiseForDraftPick(pn, draft);
    const row = byKey.get(`${Math.ceil(pn / order.length)}|${original}`);
    if (row) out[pn] = { pickId: row.id, franchiseId: row.currentFranchiseId, originalFranchiseId: original, used: !!row.usedByDraftId };
  }
  return out;
}

/** Stamp the season's pick row as spent by this draft, so the picks board shows it used. */
export async function markPickUsed(tx: HostedDb, draft: HostedDraft, owner: { originalFranchiseId: string; round: number; season: number | null }) {
  if (owner.season == null) return;
  await tx.update(hostedDraftPicks).set({ usedByDraftId: draft.id })
    .where(and(eq(hostedDraftPicks.leagueId, draft.leagueId), eq(hostedDraftPicks.season, owner.season), eq(hostedDraftPicks.round, owner.round), eq(hostedDraftPicks.originalFranchiseId, owner.originalFranchiseId)));
}

/**
 * A finished draft spends every pick row of its rounds this season that no pick stamped yet
 * (a short draft, one finished early, a pass), so none of them can be traded afterwards.
 * Supplemental drafts share the season's rows with the rookie draft and leave them alone.
 */
export async function markDraftPicksUsed(tx: HostedDb, draft: { id: string; leagueId: string; type: string; rounds: number; poolFilter?: unknown }) {
  if (draft.type === "supplemental" || draft.type === "reserve" || !(await tableExists(tx, "hosted_draft_picks"))) return;
  const [league] = await tx.select({ seasonYear: hostedLeaguesForRules.seasonYear }).from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, draft.leagueId));
  if (!league) return;
  // A draft set up on the Draft Setup page is the season's whole board (Until Rosters Are Full, or a fixed number of
  // rounds below the ones an import left): every pick row of the season is spent, the rounds it never reached included.
  const o = draftOptionsOf(draft);
  const whole = !!(o.untilFull || o.spendsSeasonPicks);
  await tx.update(hostedDraftPicks).set({ usedByDraftId: draft.id })
    .where(and(eq(hostedDraftPicks.leagueId, draft.leagueId), eq(hostedDraftPicks.season, league.seasonYear), ...(whole ? [] : [sql`${hostedDraftPicks.round} <= ${Number(draft.rounds)}`]), sql`${hostedDraftPicks.usedByDraftId} is null`));
}

/**
 * The overall pick number a franchise holds in a round. Its own snake slot first, unless
 * that pick was traded away (#2217 made startup picks tradeable); then a pick it acquired
 * in that round; null when it holds none (seedKeeperSlots never asks then: assignKeeperSlots already moved the keeper
 * to a round the team holds a pick in, from picksHeldByRound).
 */
export function pickNoInRound(franchiseId: string, round: number, order: string[], reversal: Reversal, traded: Record<number, { franchiseId: string; originalFranchiseId: string }> = {}, used: Set<number> = new Set(), orderKind: DraftOrderKind = "snake"): number | null {
  const n = order.length;
  let acquired: number | null = null;
  for (let slot = 1; slot <= n; slot++) {
    const pn = (round - 1) * n + slot;
    if (used.has(pn)) continue;
    const holder = traded[pn]?.franchiseId ?? franchiseForPick(pn, order, reversal, orderKind);
    if (holder !== franchiseId) continue;
    if (!traded[pn]) return pn;
    acquired = acquired ?? pn;
  }
  return acquired;
}

/**
 * How many picks a franchise holds in each round of a draft: its own slots, less the ones it traded
 * away, plus the ones it acquired. assignKeeperSlots reads it, so a keeper whose round was traded moves to the next
 * round the team holds a pick in (the league's Two Keepers in One Round rule, earlier by standard).
 */
export function picksHeldByRound(franchiseId: string, rounds: number, order: string[], reversal: Reversal, traded: Record<number, { franchiseId: string; originalFranchiseId: string }> = {}, orderKind: DraftOrderKind = "snake"): Map<number, number> {
  const n = order.length;
  const out = new Map<number, number>();
  for (let round = 1; round <= rounds; round++) {
    let held = 0;
    for (let slot = 1; slot <= n; slot++) {
      const pn = (round - 1) * n + slot;
      if ((traded[pn]?.franchiseId ?? franchiseForPick(pn, order, reversal, orderKind)) === franchiseId) held++;
    }
    out.set(round, held);
  }
  return out;
}
