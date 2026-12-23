/**
 * Keepers in a draft: which rounds they take, seating them when it starts, and the room the league's rosters leave.
 */
import { and, desc, eq } from "drizzle-orm";
import { hostedRosters, type HostedRosterRow } from "../../shared/models/hostedRosters";
import {
  assignKeeperSlots, assignLastPickSlots, extraRoundsConsumed, keepersFillLastPicks, keeperRoundsApply,
  startupKeeperRoundsProblem, resolveKeeperSettings, heldAtCut,
} from "@shared/hosted/keeperCost";
import { isSeasonKind } from "@shared/hosted/funRules";
import { resolveCopies } from "@shared/hosted/playerPool";
import {
  hostedDraftSelections, hostedDraftEvents, hostedFranchises, type HostedDraft, type HostedDraftSelection,
  hostedLeagues as hostedLeaguesForRules,
} from "../../shared/models/hostedLeagues";
import { fieldAt } from "@shared/hosted/jsonRead";
import { keeperCostsFor } from "./keeperLedger";
import { overallToRoundSlot, orderKindOf, reversalRoundOf } from "./draftMath";
import { rosterRowsOf } from "./rows";
import type { HostedDb } from "./core/db";
import { takenPlayerIds } from "./draftTaken";
import { pickOwnersFor, picksHeldByRound, pickNoInRound, markPickUsed, ownerForPick } from "./draftPickOwners";
import { appendEvent, postSystemLine } from "./draftEvents";

/** The order a team's keepers are seated in when two want one round: the one on the roster longest first, then by player. */
export function keeperDeclarationOrder(a: { acquiredAt: Date | string | null; playerId: string }, b: { acquiredAt: Date | string | null; playerId: string }): number {
  return new Date(a.acquiredAt ?? 0).getTime() - new Date(b.acquiredAt ?? 0).getTime() || String(a.playerId).localeCompare(String(b.playerId));
}

/**
 * The keepers a startup draft seated when it started (madeBy "keeper"; a "round 1 plus next" forfeit is left out) and
 * the ones its keepers_loaded event says moved past a traded or shared round, as franchise:player keys (Keeper and
 * Dynasty Values, Phase 3: the room's keeper panel and the board's Kept, Moved Up). Empty before the start.
 */
export async function seatedKeepers(db: HostedDb, draftId: string): Promise<{ seats: { franchiseId: string; playerId: string; round: number; slotInRound: number; pickNo: number }[]; moved: Set<string> }> {
  const rows: Pick<HostedDraftSelection, "franchiseId" | "playerId" | "round" | "slotInRound" | "pickNo">[] = await db.select({ franchiseId: hostedDraftSelections.franchiseId, playerId: hostedDraftSelections.playerId, round: hostedDraftSelections.round, slotInRound: hostedDraftSelections.slotInRound, pickNo: hostedDraftSelections.pickNo })
    .from(hostedDraftSelections).where(and(eq(hostedDraftSelections.draftId, draftId), eq(hostedDraftSelections.madeBy, "keeper")));
  const seats = rows.filter((r) => !String(r.playerId).startsWith("forfeit:")).map((r) => ({ franchiseId: String(r.franchiseId), playerId: String(r.playerId), round: Number(r.round), slotInRound: Number(r.slotInRound), pickNo: Number(r.pickNo) }));
  const moved = new Set<string>();
  if (!seats.length) return { seats, moved };
  const [ev] = await db.select({ payload: hostedDraftEvents.payload }).from(hostedDraftEvents)
    .where(and(eq(hostedDraftEvents.draftId, draftId), eq(hostedDraftEvents.type, "keepers_loaded"))).orderBy(desc(hostedDraftEvents.seq)).limit(1);
  const movedIds = fieldAt(ev, "payload", "moved");
  const ids = new Set<string>(Array.isArray(movedIds) ? movedIds.map(String) : []);
  const loaded = fieldAt(ev, "payload", "slots");
  const slots: { franchiseId: unknown; playerId: unknown }[] = Array.isArray(loaded) ? loaded : [];
  for (const s of slots) if (ids.has(String(s.playerId))) moved.add(`${s.franchiseId}:${s.playerId}`);
  return { seats, moved };
}

/**
 * The roster rows a startup draft seats as keepers: after the cut every rostered player is a keeper (the rest were
 * released and the flags reset); before it, the flags say. The draft room lists a team's own rows before they are
 * seated.
 */
export async function keptRosterRows(db: HostedDb, league: { id: string; seasonYear: unknown; settings: unknown }): Promise<HostedRosterRow[]> {
  const cutThisSeason = Number(fieldAt(league.settings, "keepers", "cutSeason")) === Number(league.seasonYear);
  return cutThisSeason
    ? ((await rosterRowsOf(db, league.id)) as HostedRosterRow[]).filter((r) => heldAtCut(r, fieldAt(league.settings, "keepers", "cutAt") as string | null | undefined))
    : await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.keeper, true)));
}

/**
 * Keeper customization: in a keeper league whose cost model charges
 * picks, each kept player fills his team's pick in the round he costs, written as
 * a selection with madeBy "keeper" the moment the draft starts (the order is
 * final by then). The clock skips those picks. Startup snake drafts only; the
 * league's fun kinds, rookie and supplemental drafts never keep players this way.
 * Keepers that cost nothing take the team's last picks the same way, the
 * first keeper the last pick it holds, the next the one before it. Read only here, at the start, so a draft already
 * running keeps the slots it started with. A keeper with no pick left takes none, as under a pick cost; the room hears it.
 */
export async function seedKeeperSlots(tx: HostedDb, draft: HostedDraft, nowMs: number): Promise<number> {
  if (draft.type !== "startup") return 0;
  const [league] = await tx.select().from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, draft.leagueId));
  if (!league || !isSeasonKind(league.kind)) return 0;
  const rules = resolveKeeperSettings(league.settings);
  const lastPicks = keepersFillLastPicks(league.settings);
  if (rules.count <= 0 || (rules.cost.model === "none" && !lastPicks)) return 0;
  const order = draft.draftOrder as string[];
  const kept = await keptRosterRows(tx, league);
  const mine = kept.filter((k) => order.includes(k.franchiseId));
  if (!mine.length) return 0;
  const costs = await keeperCostsFor(tx, league, mine, draft);
  const taken = await takenPlayerIds(tx, draft.id);
  // Copies of each player: two teams may keep the same player; each keeps his own slot.
  const copies = resolveCopies(league.settings);
  const seeded = copies > 1 ? new Set<string>((await tx.select({ playerId: hostedDraftSelections.playerId, franchiseId: hostedDraftSelections.franchiseId }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id)) as { playerId: string; franchiseId: string }[]).map((r) => `${r.franchiseId}:${r.playerId}`)) : null;
  const traded = await pickOwnersFor(tx, draft);
  const usedPicks = new Set<number>();
  const slots: { franchiseId: string; playerId: string; round: number; pickNo: number }[] = [];
  const consumed: { franchiseId: string; round: number }[] = [];
  const moved: string[] = [];
  const dropped: { franchiseId: string; playerIds: string[]; held: number }[] = [];
  for (const fid of order) {
    const team = mine.filter((k) => k.franchiseId === fid).sort(keeperDeclarationOrder);
    const keepers = team.map((k) => ({ playerId: String(k.playerId), cost: costs.get(k.playerId)?.cost ?? { kind: "slot" as const } }));
    // A round the team traded away holds no pick for a keeper; one it bought a pick in holds two.
    const held = picksHeldByRound(fid, Number(draft.rounds), order, reversalRoundOf(draft), traded, orderKindOf(draft));
    const res = lastPicks
      ? assignLastPickSlots(keepers.filter((k) => k.cost.kind !== "not_keepable"), Number(draft.rounds), held)
      : assignKeeperSlots(keepers, Number(draft.rounds), rules, held);
    moved.push(...res.moved);
    if (lastPicks && res.dropped.length) dropped.push({ franchiseId: fid, playerIds: res.dropped, held: Array.from(held.values()).reduce((a, n) => a + n, 0) });
    for (const s of res.slots) {
      const pickNo = pickNoInRound(fid, s.round, order, reversalRoundOf(draft), traded, usedPicks, orderKindOf(draft));
      if (pickNo != null && !(seeded ? seeded.has(`${fid}:${s.playerId}`) : taken.has(s.playerId))) { usedPicks.add(pickNo); slots.push({ franchiseId: fid, playerId: s.playerId, round: s.round, pickNo }); }
    }
    for (const r of extraRoundsConsumed(keepers, res.slots, Number(draft.rounds), held)) consumed.push({ franchiseId: fid, round: r });
  }
  for (const s of slots) {
    await tx.insert(hostedDraftSelections).values({ draftId: draft.id, pickNo: s.pickNo, round: s.round, slotInRound: overallToRoundSlot(s.pickNo, order.length).slotInRound, franchiseId: s.franchiseId, playerId: s.playerId, madeBy: "keeper" }).onConflictDoNothing();
  }
  // A "round 1 plus next" extra pick is spent with nobody in it: the slot is marked by a keeper row with no player.
  for (const c of consumed) {
    const pickNo = pickNoInRound(c.franchiseId, c.round, order, reversalRoundOf(draft), traded, usedPicks, orderKindOf(draft));
    if (pickNo != null) usedPicks.add(pickNo);
    if (pickNo != null) await tx.insert(hostedDraftSelections).values({ draftId: draft.id, pickNo, round: c.round, slotInRound: overallToRoundSlot(pickNo, order.length).slotInRound, franchiseId: c.franchiseId, playerId: `forfeit:${c.franchiseId}:${c.round}`, madeBy: "keeper" }).onConflictDoNothing();
  }
  // The pick rows those slots hold are spent (DR8), so a trade can no longer move a pick a keeper sits in.
  for (const pickNo of usedPicks) await markPickUsed(tx, draft, await ownerForPick(tx, draft, pickNo));
  if (slots.length || consumed.length) await appendEvent(tx, draft.id, "keepers_loaded", { count: slots.length, slots, consumed, moved, model: rules.cost.model, ...(lastPicks ? { lastPicks: true, dropped } : {}), at: new Date(nowMs).toISOString() });
  // More No Cost keepers than picks (Keepers per Team raised, or picks traded away, after the draft was set up): the
  // extra keepers stay on the roster with no pick, and the room is told the numbers.
  for (const d of dropped) {
    const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, d.franchiseId));
    await postSystemLine(tx, draft.id, keepersOverPicksLine(f?.name ?? "A team", d.held + d.playerIds.length, d.held), nowMs);
  }
  return slots.length;
}

/**
 * The rounds guard for a startup snake draft in `league` (PD7, keeperRoundsProblem): `rounds` must leave a pick for every
 * player a team can keep, counted from the rosters as they stand (Keepers per Team, or the largest roster when it is
 * smaller). Null when fine. Schedule Draft and Draft Settings ask; a draft whose keepers outgrow it by the start seats
 * what fits (seedKeeperSlots).
 */
export async function keeperRoundsProblemFor(tx: HostedDb, league: { id: string; kind?: string | null; settings?: unknown }, rounds: number, format: "snake" | "auction"): Promise<string | null> {
  if (!keeperRoundsApply(league, format)) return null;
  return startupKeeperRoundsProblem(league, rounds, format, await largestRosterOf(tx, league.id));
}

/** The most players any one team of the league holds now (0 when nobody holds a player): the keeper rounds guard's count. */
export async function largestRosterOf(tx: HostedDb, leagueId: string): Promise<number> {
  const rows: { franchiseId: string }[] = await tx.select({ franchiseId: hostedRosters.franchiseId }).from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId));
  const per = new Map<string, number>();
  for (const r of rows) per.set(r.franchiseId, (per.get(r.franchiseId) ?? 0) + 1);
  return Math.max(0, ...per.values());
}

/** A team keeps more players at No Cost than it holds picks (seedKeeperSlots). */
export const keepersOverPicksLine = (team: string, kept: number, picks: number) =>
  `${team} keeps ${kept} player${kept === 1 ? "" : "s"} but holds ${picks} pick${picks === 1 ? "" : "s"} in this draft, so ${kept - picks === 1 ? "one keeper takes" : `${kept - picks} keepers take`} no pick and the team makes no picks.`;
