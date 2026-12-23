/**
 * Team page stat ranges: "Last 7 / 14 / 30 / Season" are the
 * player's own MLB numbers for the span, not what the league's ledger holds
 * (the ledger starts when the league did). The value-line loaders already
 * carry season actuals and statsapi date-range splits for the whole player
 * pool; this turns one of those lines into the ledger's stat keys so the day
 * view's derived stats, points and totals work unchanged. The category values off
 * a line (catStats, statedRates) belong to the ledger lines' owner, shared/hosted/ledgerLines.ts.
 */
import type { StatLine } from "@shared/hosted/scoringFormats";
import { hitterLedgerLine, pitcherLedgerLine, statedRates, unstatedKeys } from "@shared/hosted/ledgerLines";

type Vals = Record<string, number | null | undefined>;
const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** The keys every one of a player's lines leaves out: a two-way player's batting line states what his pitching line does not. */
export function unstatedOnAll(lists: readonly (readonly string[])[]): string[] {
  if (!lists.length) return [];
  const [first, ...rest] = lists;
  return first.filter((k) => rest.every((l) => l.includes(k)));
}

/**
 * Ledger-shaped lines and games played for the roster's players, hitters and pitchers merged (a two-way player sums
 * both), the rates each line states, and the ledger keys none of his lines states (`unknown`, for catStats: a
 * category that reads one is blank, never a false zero).
 */
export function rangeLinesFor(ids: Iterable<string>, vl: { hitters: { playerId: string; stats: Vals }[]; pitchers: { playerId: string; stats: Vals }[] }): { lines: Map<string, StatLine>; gp: Map<string, number>; rates: Map<string, Record<string, number>>; unknown: Map<string, string[]> } {
  const want = new Set(ids);
  const lines = new Map<string, StatLine>();
  const gp = new Map<string, number>();
  const rates = new Map<string, Record<string, number>>();
  const unstated = new Map<string, string[][]>();
  const add = (id: string, line: StatLine, games: number, r: Record<string, number>, missing: string[]) => {
    const cur = lines.get(id) ?? {};
    for (const [k, v] of Object.entries(line)) cur[k] = (cur[k] ?? 0) + v;
    lines.set(id, cur);
    gp.set(id, Math.max(gp.get(id) ?? 0, games));
    rates.set(id, { ...(rates.get(id) ?? {}), ...r });
    unstated.set(id, [...(unstated.get(id) ?? []), missing]);
  };
  for (const h of vl.hitters) if (want.has(h.playerId)) add(h.playerId, hitterLedgerLine(h.stats), n(h.stats.games), statedRates(h.stats), unstatedKeys(h.stats, "H"));
  for (const p of vl.pitchers) if (want.has(p.playerId)) add(p.playerId, pitcherLedgerLine(p.stats), n(p.stats.games), statedRates(p.stats), unstatedKeys(p.stats, "P"));
  const unknown = new Map(Array.from(unstated, ([id, lists]) => [id, unstatedOnAll(lists)] as [string, string[]]));
  return { lines, gp, rates, unknown };
}
