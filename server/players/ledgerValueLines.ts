/**
 * Value lines from the stat ledger (demo leagues, Nov 9 2026). Inside a demo league's clock a 2026 line must stop at the
 * last day that has counted, and a request must never wait on the MLB stats API: so getRangeValueLines (and
 * getActualLines' actual 2026 lines through it) reads the prod ledger instead, one grouped read per range
 * (ledgerRangeTotals), turned into the Player Values shape the range split gives. Kept per range in a bounded cache.
 */
import { inArray } from "drizzle-orm";
import { db } from "../db";
import { players } from "../../shared/models/players";
import { createBoundedCache } from "../cache";
import { ledgerRangeTotals, type RangeTotals } from "../hosted/fun/playersRange";
import type { StatLine as ValStatLine } from "../hosted/frankPricing";

export type ValueLineSet = { hitters: ValStatLine[]; pitchers: ValStatLine[] };
type Meta = { name: string; team: string | null; positions: string[] };

const n = (v: number | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * One range's ledger totals as value lines (pure): a hitter line for every player with a plate appearance or an at bat,
 * a pitcher line for every player with an out or a batter faced, in the fields and rates the statsapi range split
 * gives (loadDateRangeLines), under the same sample gate.
 */
export function valueLinesFromLedger(totals: ReadonlyMap<string, RangeTotals>, meta: ReadonlyMap<string, Meta>, gate: { pa: number; ip: number }): ValueLineSet {
  const hitters: ValStatLine[] = [];
  const pitchers: ValStatLine[] = [];
  for (const [playerId, t] of Array.from(totals.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    const l = t.line;
    const info = meta.get(playerId) ?? { name: playerId, team: null, positions: [] };
    const ab = n(l.AB), hits = n(l.H), dbl = n(l["2B"]), tpl = n(l["3B"]), hr = n(l.HR), bb = n(l.BB), hbp = n(l.HBP), sf = n(l.SF);
    const pa = l.PA != null ? n(l.PA) : ab + bb + hbp + sf + n(l.SAC);
    if ((pa > 0 || ab > 0) && pa >= gate.pa) {
      const tb = hits + dbl + 2 * tpl + 3 * hr;
      hitters.push({
        playerId, name: info.name, team: info.team, positions: info.positions,
        stats: {
          games: t.hitG, pa, ab, hits, doubles: dbl, triples: tpl, hr, runs: n(l.R), rbi: n(l.RBI),
          sb: n(l.SB), cs: n(l.CS_B), nsb: n(l.SB) - n(l.CS_B), bb, so: n(l.K_B), hbp, tb, sf,
          avg: ab ? hits / ab : null,
          obp: pa ? (hits + bb + hbp) / pa : null,
          slg: ab ? tb / ab : null,
          ops: ab && pa ? tb / ab + (hits + bb + hbp) / pa : null,
          woba: pa ? (0.69 * bb + 0.72 * hbp + 0.89 * (hits - dbl - tpl - hr) + 1.27 * dbl + 1.62 * tpl + 2.10 * hr) / pa : null,
        },
      });
    }
    const outs = n(l.OUTS), ip = outs / 3;
    if ((outs > 0 || n(l.TBF) > 0) && ip >= gate.ip) {
      const er = n(l.ER), bbA = n(l.BB_P), hA = n(l.H_P), so = n(l.K_P);
      pitchers.push({
        playerId, name: info.name, team: info.team, positions: info.positions,
        stats: {
          games: t.pitchG, ip, gp: l.G_P != null ? n(l.G_P) : t.pitchG, gs: n(l.GS),
          bb: bbA, h: hA, hbp: n(l.HBP_P), hra: n(l.HR_P), bf: n(l.TBF), bs: n(l.BS),
          // At bats against where the ledger keeps them (2027 games and later); without, BAA estimates them from batters faced.
          aba: l.AB_P != null ? n(l.AB_P) : null,
          so, wins: n(l.W), losses: n(l.L), saves: n(l.SV), holds: n(l.HLD), svhld: n(l.SV) + n(l.HLD), er, qs: n(l.QS), wqs: n(l.W) + n(l.QS),
          era: ip ? (er / ip) * 9 : null,
          whip: ip ? (bbA + hA) / ip : null,
          k9: ip ? (so / ip) * 9 : null,
        },
      });
    }
  }
  return { hitters, pitchers };
}

/** At most this many ranges are kept (a demo day's season line and its last 7, 14 and 30 days, for a few days back). */
export const LEDGER_LINES_MAX = 48;
const TTL_MS = 30 * 60_000;
/** One range's ledger read (the heavy part, one per range whatever the gate) and its lines by gate. */
type Entry = { totals: Map<string, RangeTotals>; meta: Map<string, Meta>; byGate: Map<string, ValueLineSet> };
const cache = createBoundedCache<Entry>({ name: "demo-ledger-lines", maxEntries: LEDGER_LINES_MAX });
const inFlight = new Map<string, Promise<Entry>>();

/** How many ranges are kept now (tests). */
export const ledgerLinesCached = (): number => cache.size;
/** Forget every kept range (tests). */
export function resetLedgerLines(): void { cache.clear(); inFlight.clear(); }

async function rangeEntry(start: string, end: string, hdb: any): Promise<Entry> {
  const key = `${start}|${end}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const run = (async () => {
    const totals = await ledgerRangeTotals(hdb, start, end);
    const ids = Array.from(totals.keys());
    const meta = new Map<string, Meta>();
    for (let i = 0; i < ids.length; i += 1000) {
      const rows: any[] = await hdb.select({ id: players.id, name: players.name, team: players.team, positions: players.positions }).from(players).where(inArray(players.id, ids.slice(i, i + 1000)));
      for (const r of rows) meta.set(String(r.id), { name: String(r.name ?? r.id), team: r.team ?? null, positions: Array.isArray(r.positions) ? r.positions.map(String) : [] });
    }
    const entry: Entry = { totals, meta, byGate: new Map() };
    cache.set(key, entry, TTL_MS);
    return entry;
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}

/** One range's value lines from the ledger: one ledger read per range (bounded cache), its lines per gate. No statsapi fetch. */
export async function ledgerRangeValueLines(start: string, end: string, gate: { pa: number; ip: number }, hdb: any = db): Promise<ValueLineSet> {
  const entry = await rangeEntry(start, end, hdb);
  const g = `${gate.pa}|${gate.ip}`;
  let lines = entry.byGate.get(g);
  if (!lines) { lines = valueLinesFromLedger(entry.totals, entry.meta, gate); entry.byGate.set(g, lines); }
  return lines;
}
