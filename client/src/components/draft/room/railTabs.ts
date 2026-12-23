/**
 * The season room's rail tabs (draft room overhaul, Nov 1 2026; boards Main.dc.html and YourTurn.dc.html): how the
 * My Team slot grid lays out the lineup, and the Queue rows' short stat line. Pure. The seats come from the roster
 * owner (shared/mockDraft/roster.ts baseballLineup), the open-slot counts from the needs meter
 * (shared/mockDraft/needs.ts), every stat value from the stats table's columns (statsTable.ts); this module only
 * groups and prints them.
 */
import type { LineupSeat } from "@shared/mockDraft/roster";
import type { PoolPlayer } from "@shared/mockDraft/types";
import { STAT_BY_KEY } from "@shared/hosted/statCatalog";
import { columnsFor, fmtStatCell, rowSide, statValue, type LedgerBook, type RoomStatColumns, type StatColumn } from "@shared/mockDraft/statsTable";

/** One cell of the My Team grid: a seated player, or the open seats at a slot ("Empty", "2 of 5"). */
export type SlotCell =
  | { key: string; slot: string; kind: "player"; player: PoolPlayer }
  | { key: string; slot: string; kind: "open"; text: string };

/**
 * The lineup as grid cells, slots in `order` (the needs meter's starting slots with their seat counts, then the bench;
 * a lineup slot it does not name trails). A one-seat slot is one cell: its player or "Empty". A slot with several seats
 * lists each seated player in his own cell (in pick order), then one cell for the seats still open, "filled of total"
 * ("0 of 5"), so the grid stays short. A slot the lineup has no seats for (a key the roster owner does not seat) still
 * shows its open seats, so the grid adds up to the meter's "N of M Filled".
 */
export function slotCells(seats: readonly LineupSeat[], players: readonly PoolPlayer[], order: readonly { slot: string; total: number }[]): SlotCell[] {
  const out: SlotCell[] = [];
  for (const { slot, seated, seats: n } of slotGroups(seats, players, order)) {
    seated.forEach((i, k) => out.push({ key: `${slot}-${k}`, slot, kind: "player", player: players[i] }));
    if (seated.length < n) out.push({ key: `${slot}-open`, slot, kind: "open", text: n === 1 ? "Empty" : `${seated.length} of ${n}` });
  }
  return out;
}

/** One line per seat, for the phone's My Team list (Option B): each slot's seated players in pick order, then its open seats. */
export interface SlotRow { key: string; slot: string; player: PoolPlayer | null }
export function slotRows(seats: readonly LineupSeat[], players: readonly PoolPlayer[], order: readonly { slot: string; total: number }[]): SlotRow[] {
  const out: SlotRow[] = [];
  for (const { slot, seated, seats: n } of slotGroups(seats, players, order)) {
    for (let k = 0; k < n; k++) out.push({ key: `${slot}-${k}`, slot, player: k < seated.length ? players[seated[k]] : null });
  }
  return out;
}

/** Each slot in `order` (a lineup slot it does not name trails) with its seat count and who sits there, in pick order. */
function slotGroups(seats: readonly LineupSeat[], players: readonly PoolPlayer[], order: readonly { slot: string; total: number }[]): { slot: string; seated: number[]; seats: number }[] {
  const bySlot = new Map<string, number[]>();
  for (const s of seats) bySlot.set(s.slot, [...(bySlot.get(s.slot) ?? []), s.player]);
  const named = new Set(order.map((o) => o.slot));
  const keys = [...order, ...Array.from(bySlot.keys()).filter((k) => !named.has(k)).map((slot) => ({ slot, total: 0 }))];
  return keys.flatMap(({ slot, total }) => {
    const list = bySlot.get(slot) ?? Array.from({ length: Math.max(0, total) }, () => -1);
    if (!list.length) return [];
    return [{ slot, seated: list.filter((i) => i !== -1 && players[i]).sort((a, b) => a - b), seats: list.length }];
  });
}

const RATE_FORMATS = new Set(["rate3", "rate2", "pct"]);
const isRate = (c: StatColumn) => !c.ctx?.custom.has(c.key) && RATE_FORMATS.has(STAT_BY_KEY.get(c.key)?.format ?? "count");

/**
 * A queued player's short stat line ("25 HR · .274", "205 K · 3.32"): one counting stat (HR for a hitter, K for a
 * pitcher when the league scores it, else the side's first count) and the side's first rate, from the table's own
 * columns and source. Null when the source has nothing for him.
 */
export function queueStatLine(cols: RoomStatColumns, book: LedgerBook, p: Pick<PoolPlayer, "id" | "position" | "positions">): string | null {
  const side = rowSide(p, "all");
  const own = columnsFor(cols, side);
  const line = side === "hitting" ? book.get(p.id)?.hitter : book.get(p.id)?.pitcher;
  if (!line) return null;
  const lead = side === "hitting" ? "HR" : "K_P";
  const count = own.find((c) => c.key === lead) ?? own.find((c) => !isRate(c));
  const rate = own.find(isRate);
  const parts: string[] = [];
  if (count) {
    const v = statValue(count, line);
    if (v != null && Number.isFinite(v)) parts.push(`${fmtStatCell(count, v)} ${count.label}`);
  }
  if (rate) {
    const v = statValue(rate, line);
    if (v != null && Number.isFinite(v)) parts.push(fmtStatCell(rate, v));
  }
  return parts.length ? parts.join(" · ") : null;
}
