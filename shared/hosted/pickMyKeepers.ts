/**
 * Pick My Keepers and Keeper Value on the desktop Team tab: what the switched-on players add up to, and the tables' order. The rows are
 * the keeper outlook's (keeperOutlook.ts teamOutlook), which carries its numbers as printed labels, so they are read back
 * here and nowhere else. Whether a set may be saved stays with the declaration write (PUT /keepers). Pure.
 */
import { keptSalaryTotal, resolveSalaryCap } from "./keeperSalaryCap";
import type { KeeperValueRow } from "./keeperOutlook";

/** The number a money label prints: "$1,204", "-$3.5", "+$19.0". Null for words ("Not Keepable", "Round 5", "-"). */
export function moneyLabelValue(label: string | null | undefined): number | null {
  const m = /^([+-]?)\$([\d,]+(?:\.\d+)?)$/.exec(String(label ?? "").trim());
  if (!m) return null;
  const n = Number(m[2].replace(/,/g, ""));
  return m[1] === "-" ? -n : n;
}

/** What the picked players' keeper salaries put against the cap (a Minors keeper at the league's share of his salary). */
export function pickedSalary(rows: readonly Pick<KeeperValueRow, "playerId" | "cost" | "minors">[], picked: ReadonlySet<string>, settings: unknown): number {
  const paid = rows.flatMap((r) => { const price = picked.has(r.playerId) ? moneyLabelValue(r.cost) : null; return price == null ? [] : [{ price, minors: r.minors }]; });
  return keptSalaryTotal(paid, resolveSalaryCap(settings));
}

export type PickKeepersSort = "name" | "now" | "earned" | "cost" | "value" | "surplus" | "total7";

/** The rows by one column: money highest first, names A to Z, `flip` turns it round. A row with no number sits last either way. */
export function sortKeeperRows<T extends { name: string } & Partial<Pick<KeeperValueRow, Exclude<PickKeepersSort, "name">>>>(rows: readonly T[], key: PickKeepersSort, flip = false): T[] {
  const sign = flip ? -1 : 1;
  if (key === "name") return [...rows].sort((a, b) => sign * a.name.localeCompare(b.name));
  // A pick league's cost is a round: its label sorts by the number in it.
  const read = (r: T) => { const round = key === "cost" ? /\d+/.exec(r.cost ?? "") : null; return moneyLabelValue(r[key]) ?? (round ? Number(round[0]) : null); };
  return [...rows].sort((a, b) => {
    const x = read(a), y = read(b);
    if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;
    return sign * (y - x);
  });
}
