/**
 * Minor-league lines for the shell (hardening plan 5.3): a player's whole minor league season, every level added
 * together, labeled with the highest level
 * he reached, as one readable string plus the numbers behind it. Probed: a database without the table shows no lines.
 */
import { and, eq, inArray } from "drizzle-orm";
import { minorLeagueStats } from "../../../shared/models/stats";
import type { HostedDb } from "../core/db";
import { tableExists } from "../schemaProbe";
import { MILB_TABLE } from "../milbScoring";
import { milbOuts } from "../../../shared/hosted/milbScoring";

export interface MilbSummary { level: string; line: string; pa: number | null; ip: number | null; hitter: boolean; stats: Record<string, number> }

const LEVEL_ORDER: Record<string, number> = { AAA: 4, AA: 3, "A+": 2, A: 1 };
const r3 = (n: number) => (Number.isFinite(n) ? n.toFixed(3).replace(/^0/, "") : "");
const r2 = (n: number) => (Number.isFinite(n) ? n.toFixed(2) : "");

/** One MiLB stats row as a line: "AVG/OBP/SLG, HR, SB, PA" for hitters, "ERA, WHIP, K, IP" for pitchers. */
export function milbLine(playerType: string, s: Record<string, any>): { line: string; hitter: boolean; stats: Record<string, number> } {
  const num = (k: string) => { const n = Number(s?.[k]); return Number.isFinite(n) ? n : 0; };
  if (playerType === "pitcher" || playerType === "pitching") {
    const outs = milbOuts(s); const ip = outs / 3;
    const era = ip > 0 ? (num("er") * 9) / ip : NaN; const whip = ip > 0 ? (num("bb") + num("h")) / ip : NaN; const k9 = ip > 0 ? (num("so") * 9) / ip : NaN;
    if (outs === 0) return { line: "", hitter: false, stats: {} };
    const line = [`${r2(era)} ERA`, `${r2(whip)} WHIP`, `${num("so")} K`, `${Math.floor(outs / 3)}.${outs % 3} IP`].join(", ");
    return { line, hitter: false, stats: { ERA: era, WHIP: whip, K: num("so"), IP: ip, K9: k9, W: num("w"), SV: num("sv") } };
  }
  const ab = num("ab"), h = num("h"), bb = num("bb"), hbp = num("hbp");
  const pa = num("pa") || ab + bb + hbp;
  if (pa === 0) return { line: "", hitter: true, stats: {} };
  const avg = ab > 0 ? h / ab : NaN; const obp = pa > 0 ? (h + bb + hbp) / pa : NaN;
  const tb = h + num("doubles") + 2 * num("triples") + 3 * num("hr"); const slg = ab > 0 ? tb / ab : NaN;
  const line = [ab > 0 ? `${r3(avg)}/${r3(obp)}/${r3(slg)}` : "", `${num("hr")} HR`, `${num("sb")} SB`, `${pa} PA`].filter(Boolean).join(", ");
  // H, 2B, 3B, BB and K ride along so the Players board's Minors pool can fill those category columns.
  return { line, hitter: true, stats: { AVG: avg, OBP: obp, SLG: slg, OPS: obp + slg, HR: num("hr"), SB: num("sb"), R: num("r"), RBI: num("rbi"), PA: pa, AB: ab, H: h, "2B": num("doubles"), "3B": num("triples"), BB: bb, K_B: num("so"), TB: tb } };
}

/**
 * Each player's season line with every level added together, labeled with the highest level he played. A two-way
 * player's line is the side with the bigger sample (plate appearances against four per inning).
 */
export async function milbSummaries(db: HostedDb, playerIds: string[], season: number): Promise<Map<string, MilbSummary>> {
  const out = new Map<string, MilbSummary>();
  if (!playerIds.length || !Number.isFinite(season) || !(await tableExists(db, MILB_TABLE))) return out;
  const rows: any[] = await (db as any)
    .select({ playerId: minorLeagueStats.playerId, level: minorLeagueStats.level, playerType: minorLeagueStats.playerType, statsJson: minorLeagueStats.statsJson, pa: minorLeagueStats.pa, ip: minorLeagueStats.ip })
    .from(minorLeagueStats)
    .where(and(eq(minorLeagueStats.season, season), inArray(minorLeagueStats.playerId, playerIds)));
  type Sum = { type: string; level: string; stats: Record<string, number>; pa: number | null; outs: number; hasIp: boolean };
  const sums = new Map<string, Map<string, Sum>>();
  for (const r of rows) {
    const type = String(r.playerType);
    const pitcher = type === "pitcher" || type === "pitching";
    const byType = sums.get(r.playerId) ?? new Map<string, Sum>();
    sums.set(r.playerId, byType);
    const key = pitcher ? "P" : "H";
    const cur = byType.get(key) ?? { type, level: String(r.level), stats: {}, pa: null, outs: 0, hasIp: false };
    byType.set(key, cur);
    if ((LEVEL_ORDER[String(r.level)] ?? 0) > (LEVEL_ORDER[cur.level] ?? 0)) cur.level = String(r.level);
    const s = (r.statsJson ?? {}) as Record<string, any>;
    for (const [k, v] of Object.entries(s)) {
      if (k === "ip" || k === "outs") continue;
      const n = Number(v);
      if (Number.isFinite(n)) cur.stats[k] = (cur.stats[k] ?? 0) + n;
    }
    // Innings add as outs: 6.1 and 6.2 innings are 19 and 20 outs, not 12.3.
    if (pitcher) cur.stats.outs = (cur.stats.outs ?? 0) + milbOuts(s);
    if (r.pa != null) cur.pa = (cur.pa ?? 0) + Number(r.pa);
    if (r.ip != null) { cur.hasIp = true; cur.outs += milbOuts({ ip: r.ip }); }
  }
  const size = (x: Sum) => (x.pa ?? x.stats.pa ?? 0) + ((x.stats.outs ?? 0) / 3) * 4;
  for (const [id, byType] of Array.from(sums)) {
    const pick = Array.from(byType.values()).sort((a, b) => size(b) - size(a));
    for (const x of pick) {
      const { line, hitter, stats } = milbLine(x.type, x.stats);
      if (!line) continue;
      out.set(id, { level: x.level, line, pa: x.pa, ip: x.hasIp ? (hitter ? null : (x.stats.outs ?? x.outs) / 3) : null, hitter, stats });
      break;
    }
  }
  return out;
}
