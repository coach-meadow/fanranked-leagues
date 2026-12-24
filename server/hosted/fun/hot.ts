/**
 * Who is hot (hardening plan 5.2): the last seven days of production across the player pool, scored in
 * this league's categories, split into rostered players and free agents. Hitters and pitchers are scaled
 * within their own group, so a 0..100 score reads the same for both.
 */
import { eq } from "drizzle-orm";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { hostedFranchises } from "../../../shared/models/hostedLeagues";
import { isLowerBetter, isPitcherStat, poolCategoryScale, scoringContext } from "../../../shared/hosted/scoringFormats";
import type { HostedDb } from "../core/db";
import { seasonWithValueLines } from "../frankValues";
import { leaguePlayerValues } from "../playerValues";
import { gameFor, VAL_KEY } from "./dynastyShell";
import { valueLineCat } from "./dynastyUniverse";
import { playerInLeaguePool, resolvePool } from "@shared/hosted/playerPool";
import { poolMovesOf } from "@shared/hosted/commishOverrides";

export interface HotRow {
  id: string; name: string; team: string; positions: string[]; slot: "H" | "P";
  score: number; ownerId: string | null; owner: string | null; rank: number | null; dollars: number | null;
  why: { cat: string; value: number }[]; games: number | null;
  /** His seven-day line: his best categories in this league first, `why` among them. */
  stats: { cat: string; value: number }[];
}
/** The hottest hitters and the hottest pitchers, each list ranked on its own. */
export interface HotSplit { hitters: HotRow[]; pitchers: HotRow[] }
/** A player on the full screen's tables: his seven-day value in every category of his side, in `cats` order, with H/AB or IP ahead of them. */
export interface HotTableRow { id: string; name: string; team: string; positions: string[]; ownerId: string | null; owner: string | null; hits: number | null; ab: number | null; ip: number | null; line: (number | null)[] }
export interface HotTables { cats: { hitters: string[]; pitchers: string[] }; rostered: { hitters: HotTableRow[]; pitchers: HotTableRow[] }; free: { hitters: HotTableRow[]; pitchers: HotTableRow[] } }
export interface HotResult { window: string; line: string; rostered: HotRow[]; free: HotRow[]; split: { rostered: HotSplit; free: HotSplit }; /** Only where asked for (`tables`). */ tables?: HotTables }

/** How many of each the split lists hold, and how many categories a seven-day line names. */
export const HOT_PER_SIDE = 6;
const LINE_STATS = 4;
/** How deep the full screen's tables go, hitters and pitchers each. */
export const HOT_TABLE_ROWS = 15;
/** One ranked list as its hitters and its pitchers, the best `n` of each. */
export const hotSplit = (rows: readonly HotRow[], n = HOT_PER_SIDE): HotSplit => ({
  hitters: rows.filter((r) => r.slot === "H").slice(0, n), pitchers: rows.filter((r) => r.slot === "P").slice(0, n),
});

const MIN_GAMES = 3;
const MIN_IP = 4;
/** Categories that never explain why a player is hot: a zero here is not a feat. */
const NO_WHY = new Set(["L", "BS", "CS", "K_B", "BB_P", "ER", "H_P", "HR_P"]);

export async function hotFor(db: HostedDb, league: any, opts: { limit?: number; tables?: boolean } = {}): Promise<HotResult> {
  const limit = opts.limit ?? 12;
  const game = gameFor(league);
  const leaguePool = resolvePool(league.settings);
  const catsAll: string[] = (game.categories ?? []).map((c: string) => String(c).toUpperCase());
  const sctx = scoringContext(league.settings);
  const { lines } = await seasonWithValueLines(league.seasonYear, "actuals", "7").catch(() => ({ season: 0, lines: null as any }));
  const values: Map<string, any> = await leaguePlayerValues(league).catch(() => new Map());
  const rosters = await (db as any).select({ playerId: hostedRosters.playerId, franchiseId: hostedRosters.franchiseId }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const franchises = await (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const fname = new Map<string, string>(franchises.map((f: any) => [f.id, f.name]));
  const owner = new Map<string, string>(rosters.map((r: any) => [r.playerId, r.franchiseId]));
  const rostered: HotRow[] = [], free: HotRow[] = [];
  const sideCats = { H: [] as string[], P: [] as string[] };
  const full = new Map<HotRow, Pick<HotTableRow, "hits" | "ab" | "ip" | "line">>();
  for (const slot of ["H", "P"] as const) {
    const src: any[] = (slot === "H" ? lines?.hitters : lines?.pitchers) ?? [];
    const cats = catsAll.filter((c) => isPitcherStat(c, sctx) === (slot === "P"));
    sideCats[slot] = cats;
    if (!cats.length || !src.length) continue;
    const rows = src.map((l) => {
      const stats: Record<string, any> = l.stats ?? {};
      const line: Record<string, number | null> = {};
      // Every category the league scores.
      for (const c of cats) line[c] = valueLineCat(stats, c, slot, sctx);
      const g = Number(stats.games ?? stats.g ?? stats.gp ?? stats.G);
      const ip = Number(stats[VAL_KEY.IP ?? "ip"] ?? stats.ip);
      return { l, line, games: Number.isFinite(g) ? g : null, ip: Number.isFinite(ip) ? ip : null };
    }).filter((r) => {
      if (!Object.values(r.line).some((v) => v != null && v !== 0)) return false;
      // Rate categories need some playing time behind them or one good day tops the list.
      if (slot === "H") return r.games == null || r.games >= MIN_GAMES;
      return r.ip == null ? (r.games == null || r.games >= 1) : r.ip >= MIN_IP;
    });
    const scaled = poolCategoryScale(cats, rows, (r, c) => r.line[c], sctx);
    for (const r of rows) {
      const parts = cats.map((c) => ({ cat: c, v: scaled(c, r.line[c]), value: r.line[c] })).sort((a, b) => b.v - a.v);
      const score = Math.round((parts.reduce((s, x) => s + x.v, 0) / cats.length) * 1000) / 10;
      const fid = owner.get(r.l.playerId) ?? null;
      const v = values.get(r.l.playerId);
      const good = parts.filter((p) => p.value != null && !NO_WHY.has(p.cat) && !(isLowerBetter(p.cat, sctx) && p.value === 0)).map((p) => ({ cat: p.cat, value: p.value as number }));
      const row: HotRow = {
        id: r.l.playerId, name: r.l.name ?? r.l.playerId, team: r.l.team ?? "", positions: r.l.positions ?? [], slot, score,
        ownerId: fid, owner: fid ? fname.get(fid) ?? null : null, rank: v?.rank ?? null, dollars: v?.dollars ?? null,
        why: good.slice(0, 2), stats: good.filter((s) => s.value !== 0).slice(0, LINE_STATS), games: r.games,
      };
      // A free agent outside the league's pool is nobody's pickup here.
      if (!fid && !playerInLeaguePool(row, leaguePool, poolMovesOf(league.settings))) continue;
      (fid ? rostered : free).push(row);
      if (opts.tables) {
        const n = (v: unknown) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);
        full.set(row, { hits: slot === "H" ? n(r.l.stats?.hits) : null, ab: slot === "H" ? n(r.l.stats?.ab) : null, ip: slot === "P" ? r.ip : null, line: cats.map((c) => r.line[c] ?? null) });
      }
    }
  }
  const by = (a: HotRow, b: HotRow) => b.score - a.score || (a.rank ?? 1e9) - (b.rank ?? 1e9);
  rostered.sort(by); free.sort(by);
  const tableRows = (rows: HotRow[]) => rows.map((r): HotTableRow => ({ id: r.id, name: r.name, team: r.team, positions: r.positions, ownerId: r.ownerId, owner: r.owner, ...full.get(r)! }));
  const tableOf = (rows: HotRow[]) => { const s = hotSplit(rows, HOT_TABLE_ROWS); return { hitters: tableRows(s.hitters), pitchers: tableRows(s.pitchers) }; };
  const tables: HotTables | undefined = opts.tables ? { cats: { hitters: sideCats.H, pitchers: sideCats.P }, rostered: tableOf(rostered), free: tableOf(free) } : undefined;
  return { window: "7", line: "Production over the last seven days, scored in this league's categories.", rostered: rostered.slice(0, limit), free: free.slice(0, limit), split: { rostered: hotSplit(rostered), free: hotSplit(free) }, ...(tables ? { tables } : {}) };
}
