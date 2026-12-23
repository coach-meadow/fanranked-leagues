/**
 * The reads behind a draft's run rules: what each team held when the draft started, how
 * full each roster is now, and which roster spots a team still has open. The rules themselves are
 * shared/hosted/draftRun.ts; the engine (draftEngine.ts) calls these inside its transactions.
 */
import { and, eq, inArray } from "drizzle-orm";
import { hostedDraftSelections, hostedLeagues } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { draftOptionsOf, franchiseForDraftPick } from "../../shared/hosted/draftMath";
import { assignSlots, isMinorsSlot, isReserveSlot, normalizeCustomSlots, type RosterSlots } from "../../shared/hosted/rosterSlots";
import { MINORS_PICK_SLOT, filledCounts, fullAtOf, openSpots, type FillBase, type MadePick } from "../../shared/hosted/draftRun";
import { eligiblePositionsFor } from "./eligibility";
import { saveDraftOptions } from "./draftOptions";
import { leagueSettingsOf } from "./rows";

/** Does this draft run on any of the rules that need the start's counts? */
export const needsFillBase = (draft: { poolFilter?: unknown }): boolean => {
  const o = draftOptionsOf(draft);
  return !!(o.untilFull || o.skipFull || o.placeInSlot);
};

/**
 * At the start (after the keeper cut and the keeper seats): count what each team holds outside its reserve spots, and
 * for Into a Roster Spot which spots its players fill, and keep it on the draft (options.fillBase). A draft with none of
 * the rules is left alone.
 */
export async function snapshotFillBase(tx: any, draft: { id: string; leagueId: string; poolFilter?: unknown; draftOrder: unknown }): Promise<FillBase | null> {
  if (!needsFillBase(draft)) return null;
  const [league] = await tx.select({ settings: hostedLeagues.settings, seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, draft.leagueId));
  if (!league) return null;
  const order = (draft.draftOrder as string[]) ?? [];
  const rows: { franchiseId: string; playerId: string; slot: string }[] = order.length
    ? await tx.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters)
      .where(and(eq(hostedRosters.leagueId, draft.leagueId), inArray(hostedRosters.franchiseId, order)))
    : [];
  const held: Record<string, number> = Object.fromEntries(order.map((fid) => [fid, 0]));
  for (const r of rows) if (!isReserveSlot(r.slot)) held[r.franchiseId] = (held[r.franchiseId] ?? 0) + 1;
  const base: FillBase = { fullAt: fullAtOf(league.settings), held };
  if (draftOptionsOf(draft).placeInSlot) {
    const slots: RosterSlots = league.settings?.roster?.slots ?? {};
    const custom = normalizeCustomSlots(league.settings?.roster?.customSlots ?? league.settings?.customSlots);
    const active = rows.filter((r) => !isReserveSlot(r.slot));
    const pos = await eligiblePositionsFor(tx, league, active.map((r) => String(r.playerId)));
    const seats: Record<string, Record<string, number>> = {};
    for (const fid of order) {
      const mine = rows.filter((r) => r.franchiseId === fid);
      const count: Record<string, number> = {};
      const seat = assignSlots(mine.filter((r) => !isReserveSlot(r.slot)).map((r) => ({ id: String(r.playerId), positions: pos.get(String(r.playerId)) ?? [], parked: r.slot })), slots, custom).slotOf;
      for (const k of Object.values(seat)) count[k] = (count[k] ?? 0) + 1;
      const minors = mine.filter((r) => isMinorsSlot(r.slot)).length;
      if (minors) count[MINORS_PICK_SLOT] = minors;
      seats[fid] = count;
    }
    base.seats = seats;
  }
  await saveDraftOptions(tx, draft.id, { fillBase: base });
  return base;
}

/** The picks made so far that fill a roster: no keeper seat and no spent pick. */
export async function madePicks(tx: any, draftId: string): Promise<MadePick[]> {
  const rows: { pickNo: number; franchiseId: string; playerId: string; madeBy: string }[] = await tx
    .select({ pickNo: hostedDraftSelections.pickNo, franchiseId: hostedDraftSelections.franchiseId, playerId: hostedDraftSelections.playerId, madeBy: hostedDraftSelections.madeBy })
    .from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draftId));
  return rows.filter((r) => r.madeBy !== "keeper" && !String(r.playerId).startsWith("forfeit:")).map((r) => ({ pickNo: Number(r.pickNo), franchiseId: String(r.franchiseId) }));
}

/** Players each team has toward a full roster now (draftRun.filledCounts), or empty when the draft has no start counts. */
export async function filledNow(tx: any, draft: { id: string; poolFilter?: unknown }): Promise<Record<string, number>> {
  const o = draftOptionsOf(draft);
  if (!o.fillBase) return {};
  return filledCounts(o.fillBase, await madePicks(tx, draft.id), o.pickSlots ?? {});
}

/** The roster spots a team still has open in this draft (Into a Roster Spot), in the league's order. */
export async function openSpotsNow(tx: any, draft: { id: string; leagueId: string; poolFilter?: unknown }, franchiseId: string): Promise<{ key: string; open: number }[]> {
  const o = draftOptionsOf(draft);
  const league = await leagueSettingsOf(tx, draft.leagueId);
  const mine = (await madePicks(tx, draft.id)).filter((p) => p.franchiseId === franchiseId);
  const picked = mine.map((p) => o.pickSlots?.[String(p.pickNo)] ?? "BN");
  return openSpots(league?.settings, o.fillBase?.seats?.[franchiseId], picked);
}

/** Who holds each pick of the draft right now, by pick number: the pick row's holder, else the order's team. */
export function holderOf(draft: { draftOrder: unknown; poolFilter?: unknown; thirdRoundReversal?: unknown }, rows: Record<number, { franchiseId: string }>, pickNo: number): string {
  return rows[pickNo]?.franchiseId ?? franchiseForDraftPick(pickNo, draft as any);
}
