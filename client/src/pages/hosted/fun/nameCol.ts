/**
 * The player column's width: names never truncate. The column is
 * as wide as the longest name given, measured in the name font, plus the grip
 * or add control, the row action and the cell padding. The roster day tables
 * and the free agent board share it so a name reads the same width on both.
 */
import { useMemo } from "react";
import { textMeasurer } from "@/lib/textWidth";

/** The club badge and its gap at the head of a roster row's details line. */
const DETAIL_BADGE_W = 36;
/** The salary box's side padding and the gap before it. */
const SALARY_BOX_PAD = 14;

export function useNameColW(players: { name?: string; alive?: boolean; positions?: string[]; cost?: { kind?: string; cell?: string; label: string } | null }[], compact: boolean, canEdit: boolean): number {
  const key = players.map((p) => `${p?.name ?? ""}|${p?.alive === false ? 1 : 0}|${p?.cost?.kind ?? ""}|${p?.cost?.label ?? ""}`).join(",");
  return useMemo(() => {
    const px = compact ? 12.5 : 13;
    const text = textMeasurer();
    const measure = (t: string) => text(t, "600", px);
    let w = 0;
    for (const p of players) { if (p) w = Math.max(w, measure(String(p.name ?? "")) + (p.alive === false ? 32 : 0)); }
    // The cost on the details line never clips: the club badge and positions at 11px, then a salary's navy
    // box or a keeper cost in words.
    for (const p of players) {
      if (!p?.cost?.label) continue;
      const pos = (p.positions ?? []).join(", ");
      const detail = p.cost.kind === "salary" && p.cost.cell ? text(pos, "400", 11) + SALARY_BOX_PAD + text(p.cost.cell, "700", 10) : text(`${pos} · ${p.cost.label}`, "400", 11);
      w = Math.max(w, DETAIL_BADGE_W + detail);
    }
    return Math.max(compact ? 148 : 176, Math.ceil(w + (canEdit ? 22 : 0) + 34 + 14));
  }, [key, compact, canEdit]);
}
