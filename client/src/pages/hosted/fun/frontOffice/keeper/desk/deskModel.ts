/**
 * What the keeper Front Office's desktop pages draw: a team's keepers and thrown-back players
 * in order, the pool cut into rounds and the team header's figures. Pure; every figure is one the server sent
 * (shared/hosted/foKeeperTypes.ts), and a sum or a place is shared/hosted/foKeeperCharts.ts's.
 */
import { teamPlace, v0 } from "@shared/hosted/foKeeperCharts";
import type { KeeperFrontOffice, KfoPlayer, KfoTeam } from "@shared/hosted/foKeeperTypes";
import { ordinal, plural } from "@shared/hosted/ordinal";
import type { SeasonBoard } from "@shared/hosted/pickBoard";
import type { KdFmt } from "../../kdFmt";
import { chartPriced } from "../../keeperChartModel";
import { sortRows } from "../../sortRows";

/** A team's keepers, or the players it throws back, the most Frank $ first. */
export const keptOf = (players: readonly KfoPlayer[], fid: string): KfoPlayer[] => sortRows(players.filter((p) => p.franchiseId === fid && p.kept), v0, -1);
export const backOf = (players: readonly KfoPlayer[], fid: string): KfoPlayer[] => sortRows(players.filter((p) => p.franchiseId === fid && !p.kept), v0, -1);
/** The whole roster, its keepers first. */
export const rosterFor = (players: readonly KfoPlayer[], fid: string): KfoPlayer[] => [...keptOf(players, fid), ...backOf(players, fid)];

/** The keepers League Keepers names for each team; a league that keeps more says how many more. */
export const NAMED_KEEPERS = 5;

// ── The draft pool, round by round ───────────────────────────────────────────

export interface PoolGroup { key: string; /** "Round 1", "Players 1 to 12", "No Pick Left". */ label: string; /** Under its bars: "R1", "1". */ tick: string; players: KfoPlayer[] }

/** The pool in draft order, cut into the draft's rounds; an auction's pool, which has no picks, into runs of one player
 *  a team. Players past the last open pick are a group of their own. */
export function poolGroups(back: readonly KfoPlayer[], teams: number): PoolGroup[] {
  if (!back.some((p) => p.pick)) {
    const n = Math.max(1, teams), out: PoolGroup[] = [];
    for (let i = 0; i < back.length; i += n) out.push({ key: String(i / n + 1), label: `Players ${i + 1} to ${Math.min(back.length, i + n)}`, tick: String(i + 1), players: back.slice(i, i + n) });
    return out;
  }
  const by = new Map<string, KfoPlayer[]>();
  for (const p of back) { const r = p.pick ? p.pick.split(".")[0] : ""; by.set(r, [...(by.get(r) ?? []), p]); }
  return Array.from(by, ([r, players]) => (r ? { key: r, label: `Round ${r}`, tick: `R${r}`, players } : { key: "none", label: "No Pick Left", tick: "None", players }));
}

// ── The team header ──────────────────────────────────────────────────────────

export interface TeamFigure { key: string; label: string; value: string; sub: string | null }

/** The figures under a team's name in the Team View: what it keeps, what that costs where keeping costs something, and
 *  what it brings to the draft. `team` is the row as it stands, a what-if's answer included. */
export function teamFigures(page: Pick<KeeperFrontOffice, "teams" | "players" | "shape" | "season" | "baseSeason" | "copy">, team: KfoTeam, f: KdFmt): TeamFigure[] {
  const { shape, teams } = page;
  const b = team.books[0];
  const place = (get: (t: KfoTeam) => number | null | undefined) => teamPlace(teams, team, get);
  const priced = chartPriced(shape);
  const out: TeamFigure[] = [{ key: "n", label: "Keepers", value: `${b.n} of ${shape.count}`, sub: team.setLine }];
  if (priced) out.unshift({ key: "cost", label: page.copy.keptHead, value: f.usd0(b.cost), sub: place((t) => t.books[0].cost) });
  if (shape.values) out.unshift({ key: "value", label: "Frank $ Kept", value: f.usd0(b.value), sub: place((t) => t.books[0].value) });
  if (priced && shape.values) out.push({ key: "net", label: "Surplus", value: f.signed0(b.net), sub: place((t) => t.books[0].net) });
  if (!priced && shape.values && !shape.locked) out.push({ key: "back", label: "Thrown Back", value: f.usd0(b.thrownBack), sub: plural(page.players.filter((p) => p.franchiseId === team.franchiseId).length - b.n, "player") });
  if (shape.earned && !priced) out.push({ key: "earned", label: `Earned in ${page.baseSeason}`, value: f.usd0(team.earned), sub: place((t) => t.earned) });
  if (shape.cost === "salary" && b.room != null) out.push({ key: "room", label: page.copy.roomHead, value: f.usd0(b.room), sub: `${plural(b.spots, "spot")} to fill` });
  else if (team.slot != null) out.push({ key: "slot", label: "Draft Slot", value: ordinal(team.slot), sub: `${plural(b.picksLeft ?? b.spots, "pick")} left` });
  return out;
}

// ── Draft Picks before the league's own are on file ──────────────────────────

/** The coming draft as a picks board, from the open picks the page sends: no trade can have moved one yet. Null in an
 *  auction, or on an answer from before the picks were sent. */
export function openPicksBoard(page: Pick<KeeperFrontOffice, "pool" | "season" | "teams">): SeasonBoard | null {
  const open = page.pool.openPicks ?? [];
  if (!open.length) return null;
  const order = sortRows(page.teams.filter((t) => t.slot != null), (t) => t.slot, 1).map((t) => t.franchiseId);
  return {
    season: page.season, rounds: Math.max(...open.map((p) => p.round)), order, orderSource: "draft_position", counts: {},
    cells: open.map((p) => ({ round: p.round, slot: p.slot, label: `${p.round}.${String(p.slot).padStart(2, "0")}`, ownerId: p.franchiseId, originalId: p.franchiseId, traded: false, used: false })),
  };
}
