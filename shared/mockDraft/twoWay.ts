import { TWO_WAY_PLAYERS } from "../baseball/twoWayPlayers";
import { positionsOf, type PoolPlayer } from "./types";

/**
 * Mock Draft Machine P1 item 4: the league's two-way player rule on a mock
 * board, with the same meaning as a hosted league's `rules.roster.twoWay`
 * (server/hosted/twoWay.ts):
 *  - "two": the site's two records (Ohtani DH, Ohtani SP) are separate
 *    players, drafted and scored apart. Every mock before P1 drafted this way,
 *    so an absent rule means "two".
 *  - "one": one player. The hitter record stays on the board, eligible at
 *    both records' positions; the pitcher record leaves it; the recap scores
 *    both stat lines for whoever drafted him.
 * The registry of two-way players is shared/baseball/twoWayPlayers.ts.
 */

export type MockTwoWayRule = "one" | "two";

export const TWO_WAY_OPTIONS: { value: MockTwoWayRule; label: string; blurb: string }[] = [
  { value: "one", label: "One Player", blurb: "Ohtani is one pick, eligible as a hitter and a pitcher, and scores both." },
  { value: "two", label: "Hitter and Pitcher Split", blurb: "Ohtani the hitter and Ohtani the pitcher are separate picks." },
];

/**
 * The "one" rule's projection lines: one player scores both of his lines from his one roster spot (the hitter record,
 * server/hosted/twoWay.ts), so each two-way player whose hitter record has a hitter line and no pitching line of its
 * own takes his pitcher record's pitching line. Returns [the hitter record's id, that pitching line] per player. The
 * one home of the rule for projections: the saved draft's projected standings (server/routes/mockDraftShared.ts) and
 * the league draft room's Pick Impact (leagueImpact.ts).
 */
export function oneRecordPitching<L>(hitterLine: (id: string) => L | undefined, pitcherLine: (id: string) => L | undefined): Array<[string, L]> {
  const out: Array<[string, L]> = [];
  for (const t of TWO_WAY_PLAYERS) {
    const arm = pitcherLine(t.pitcherId);
    if (hitterLine(t.hitterId) && arm && !pitcherLine(t.hitterId)) out.push([t.hitterId, arm]);
  }
  return out;
}

/** The board under a rule. "two" (or absent) returns the same array. */
export function applyTwoWayRule(pool: PoolPlayer[], rule: MockTwoWayRule | undefined): PoolPlayer[] {
  if (rule !== "one") return pool;
  const byId = new Map(pool.map((p) => [p.id, p]));
  const drop = new Set<string>();
  const merged = new Map<string, PoolPlayer>();
  for (const t of TWO_WAY_PLAYERS) {
    const hitter = byId.get(t.hitterId);
    const pitcher = byId.get(t.pitcherId);
    if (!hitter || !pitcher) continue;
    drop.add(pitcher.id);
    const positions = [...positionsOf(hitter)];
    for (const pos of positionsOf(pitcher)) if (!positions.includes(pos)) positions.push(pos);
    merged.set(hitter.id, { ...hitter, name: t.label, positions });
  }
  if (drop.size === 0) return pool;
  return pool.filter((p) => !drop.has(p.id)).map((p) => merged.get(p.id) ?? p);
}

