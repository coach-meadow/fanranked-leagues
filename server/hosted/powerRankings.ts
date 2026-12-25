/**
 * Power rankings and contend-or-rebuild inputs (dynasty build plan 6.4):
 * rosters priced with FRV, ages from the player table, pick capital from
 * the projected pick values, standings and the last three scored weeks.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { clockNow } from "../lib/clock";

import { matchupScope } from "./seasonEngine";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { players } from "../../shared/models/players";
import type { HostedDb } from "./core/db";
import { cachedLeagueRead, leagueVersion } from "./leagueReadCache";
import { tableExists } from "./schemaProbe";
import { defaultRanks, leaguePickValues, type RankLookup } from "./tradeValues";
import { h2hStandings, seasonStandings, seasonStandingsRows } from "./seasonEngine";
import { frvOf } from "@shared/hosted/tradeValue";
import { powerRankings, type PowerTeamInput, type PowerTeam } from "@shared/hosted/powerRankings";
import { matchupColumns } from "./seasonEngine";
import { matchupSide } from "@shared/hosted/bracket";
import { rosteredSlotsOf, teamNamesOf } from "./rows";

export interface PowerResult { teams: PowerTeam[]; basis: string; scored: boolean }

const POWER_TTL_MS = 5 * 60_000;

/**
 * The rankings as the website's Power Rankings and the app's show them: one read per league, shared by every viewer.
 * A league write drops it, and a stat sync refreshes it behind the last copy. A sample league gets the same five
 * minutes, not the hours other reads keep: leaguePower answers without a part it could not read, so no copy is held long.
 */
export function cachedLeaguePower(db: HostedDb, league: { id: string }): Promise<PowerResult> {
  // The version: a view after a write starts its own compute, never joins one that began before it.
  return cachedLeagueRead("power", league.id, [leagueVersion(league.id)], { ttlMs: POWER_TTL_MS, ledger: true }, () => leaguePower(db, league));
}

export async function leaguePower(db: HostedDb, league: any, opts: { ranks?: RankLookup; ages?: Map<string, number | null>; now?: Date; rosters?: { franchiseId: string; playerId: string; slot: string | null }[]; pickOwner?: Record<string, string> } = {}): Promise<PowerResult> {
  const ranks = opts.ranks ?? (await defaultRanks());
  const franchises = await teamNamesOf(db, league.id);
  // Trade engine plan 3.2: the trade page asks for the rankings with a deal applied in memory.
  const rosters = opts.rosters ?? await rosteredSlotsOf(db, league.id);
  const ids: string[] = Array.from(new Set<string>(rosters.map((r: any) => String(r.playerId))));
  const ages = opts.ages ?? new Map<string, number | null>();
  if (!opts.ages && ids.length && (await tableExists(db, "players"))) {
    for (let i = 0; i < ids.length; i += 500) {
      let chunk: any[] = [];
      try { chunk = await (db as any).select({ id: players.id, age: players.age }).from(players).where(inArray(players.id, ids.slice(i, i + 500))); } catch { chunk = []; }
      for (const p of chunk) ages.set(p.id, p.age != null ? Number(p.age) : null);
    }
  }
  const picks = await leaguePickValues(db, league, opts.now ?? new Date(clockNow())).catch(() => ({ picks: [] as any[] }));
  const pickValue = new Map<string, number>();
  for (const p of picks.picks) if (!p.used) { const owner = opts.pickOwner?.[p.id] ?? p.currentFranchiseId; pickValue.set(owner, (pickValue.get(owner) ?? 0) + Number(p.value ?? 0)); }
  // Standings today.
  const format = league.settings?.scoring?.format ?? "h2h_categories";
  const place = new Map<string, number>(); const pct = new Map<string, number>();
  let scored = false;
  try {
    if (format === "h2h_categories" || format === "h2h_points") {
      const rows = await h2hStandings(db, league.id);
      if (rows.some((r) => r.w + r.l + r.t > 0)) { scored = true; rows.forEach((r, i) => { place.set(r.franchiseId, i + 1); pct.set(r.franchiseId, r.pct); }); }
    } else {
      const s: any = await seasonStandings(db, league.id, `${league.seasonYear}-01-01`, `${league.seasonYear}-12-31`);
      const rows: any[] = seasonStandingsRows(s);
      const lines: any[] = Array.isArray(s.standings) ? rows : Object.values(s.standings?.categories ?? {}).flat();
      const any = Array.isArray(s.standings) ? rows.some((r) => Number(r.points) !== 0) : lines.some((l) => l.value != null && Number(l.value) !== 0);
      if (any && rows.length) { scored = true; const max = Math.max(...rows.map((r) => Number(r.points ?? 0)), 1); [...rows].sort((a, b) => Number(b.points) - Number(a.points)).forEach((r, i) => { place.set(r.franchiseId, i + 1); pct.set(r.franchiseId, Number(r.points ?? 0) / max); }); }
    }
  } catch { scored = false; }
  // Form: the last three scored weeks.
  const finals = await (db as any).select(await matchupColumns(db)).from(hostedMatchups).where(and(await matchupScope(db, league), eq(hostedMatchups.status, "final"))).orderBy(asc(hostedMatchups.week));
  const weeks: number[] = Array.from(new Set<number>(finals.map((m: any) => Number(m.week)))).sort((a, b) => b - a).slice(0, 3);
  const form = new Map<string, { wins: number; weeks: number }>();
  for (const m of finals) {
    if (!weeks.includes(m.week) || !m.result || m.result.kind === "bye" || m.result.notCounted || !m.franchiseB) continue;
    const w = matchupSide(m.result);
    for (const [fid, won] of [[m.franchiseA, w === "a"], [m.franchiseB, w === "b"]] as [string, boolean][]) { const f = form.get(fid) ?? { wins: 0, weeks: 0 }; f.weeks++; if (won) f.wins++; form.set(fid, f); }
  }
  const inputs: PowerTeamInput[] = franchises.map((f: any) => ({
    franchiseId: f.id, name: f.name,
    players: rosters.filter((r: any) => r.franchiseId === f.id).map((r: any) => ({ playerId: r.playerId, value: frvOf(ranks.staff.get(r.playerId) ?? null, ranks.dynasty.get(r.playerId) ?? null), age: ages.get(r.playerId) ?? null })),
    pickValue: pickValue.get(f.id) ?? 0,
    place: scored ? place.get(f.id) ?? null : null,
    pct: scored ? pct.get(f.id) ?? null : null,
    formWins: form.get(f.id)?.wins ?? 0, formWeeks: form.get(f.id)?.weeks ?? 0,
  }));
  return { teams: powerRankings(inputs), scored, basis: `Roster value from the staff dynasty board with consensus as the fallback; core = top ten; ages from the player table; picks at projected value${scored ? "; record and the last three scored weeks" : "; nothing scored yet, so value alone ranks the league"}.` };
}
