/** The pick in draft notation, 2.03 for round 2 slot 3. Pure. */
export const pickLabel = (round: number, slotInRound: number): string => `${round}.${String(slotInRound).padStart(2, "0")}`;

/**
 * A traded pick as the trade screens name it (trade storyboard T15): "2028 Round 2", or "2028 Pick 2.05" once its
 * slot is set.
 */
export function tradePickTitle(p: { season: number; round: number; slotNo?: number | null }): string {
  return p.slotNo != null ? `${p.season} Pick ${pickLabel(p.round, p.slotNo)}` : `${p.season} Round ${p.round}`;
}
export function tradePickDetail(p: { slotNo?: number | null; slot?: string | null; fromName?: string | null }): string | null {
  const slot = p.slotNo == null && p.slot ? `${p.slot.charAt(0).toUpperCase()}${p.slot.slice(1)}` : null;
  const parts = [slot, p.fromName ? `from ${p.fromName}` : null].filter(Boolean) as string[];
  if (!parts.length) return null;
  const s = parts.join(", ");
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
}
/** A held pick's second line on the trade table's Picks tab: its slot (projected until set) and, once it changed hands, the team it came from. */
export function heldPickDetail(p: { slotNo?: number | null; slot?: string | null; originalFranchiseId?: string | null; currentFranchiseId?: string | null }, teamName: (id: string) => string): string | null {
  return tradePickDetail({ slotNo: p.slotNo, slot: p.slot, fromName: p.originalFranchiseId && p.originalFranchiseId !== p.currentFranchiseId ? teamName(p.originalFranchiseId) : null });
}
