/**
 * Prospect tracker (hardening plan 5.3): every rostered prospect in the league and the best unrostered
 * ones, ranked by the staff dynasty board, with the minor-league line and level, age, ETA, owner and
 * MLB roster status (40-man, IL). `rank` is the prospect rank: the player's place among
 * every prospect on the staff board, the number /rankings/prospects shows, not his overall dynasty rank.
 */
import { eq, inArray } from "drizzle-orm";
import { clockNow } from "../../lib/clock";
import { players } from "../../../shared/models/players";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { hostedFranchises } from "../../../shared/models/hostedLeagues";
import { isMinorsSlot } from "../../../shared/hosted/rosterSlots";
import { etDate } from "../../../shared/hosted/etTime";
import type { HostedDb } from "../core/db";
import { columnExists } from "../schemaProbe";
import { calculateDecimalAge } from "../../storage/utils";
import { getStaffDynastyRankMap } from "../frankValues";
import { getRawAvailability } from "../availability";
import { milbSummaries, type MilbSummary } from "./milbLines";
import { playerInLeaguePool, resolvePool } from "@shared/hosted/playerPool";
import { poolMovesOf } from "@shared/hosted/commishOverrides";

export interface ProspectRow {
  /** `age` is to one decimal from the birth date. */
  id: string; name: string; team: string | null; positions: string[]; age: number | null; eta: string | null; rank: number | null;
  ownerId: string | null; owner: string | null; slot: string | null; parked: boolean; milb: MilbSummary | null; on40: boolean; onIl: boolean;
  /** The level to show: MLB once he has been on the MLB roster, else his minor-league level, else MLB while on the 40-man today. */
  level: string | null;
}
export interface ProspectsResult { rostered: ProspectRow[]; free: ProspectRow[]; line: string }

const parkedSlot = (s: unknown) => isMinorsSlot(s) || s === "minors" || s === "MiLB";

export async function prospectsFor(db: HostedDb, league: any, opts: { ranks?: Map<string, number>; nowMs?: number; freeLimit?: number; status?: boolean } = {}): Promise<ProspectsResult> {
  const nowMs = opts.nowMs ?? clockNow();
  const ranks = opts.ranks ?? (await getStaffDynastyRankMap().catch(() => new Map<string, number>()));
  const rosters: any[] = await (db as any).select({ playerId: hostedRosters.playerId, franchiseId: hostedRosters.franchiseId, slot: hostedRosters.slot }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const franchises: any[] = await (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const fname = new Map<string, string>(franchises.map((f) => [f.id, f.name]));
  const cols: Record<string, any> = { id: players.id, name: players.name, team: players.team, positions: players.positions, mlbamId: players.mlbamId, isProspect: players.isProspect };
  if (await columnExists(db, "players", "age")) cols.age = players.age;
  if (await columnExists(db, "players", "birth_date")) cols.birthDate = players.birthDate;
  if (await columnExists(db, "players", "level")) cols.rosterLevel = players.level;
  if (await columnExists(db, "players", "prospect_eta")) cols.eta = players.prospectEta;
  const rosteredIds = rosters.map((r) => r.playerId);
  const rosteredSet = new Set(rosteredIds);
  const owner = new Map<string, any>(rosters.map((r) => [r.playerId, r]));
  const parked = new Set(rosters.filter((r) => parkedSlot(r.slot)).map((r) => r.playerId));
  const rosteredRows: any[] = rosteredIds.length ? await (db as any).select(cols).from(players).where(inArray(players.id, rosteredIds)) : [];
  // Free prospects come from the league's pool: a prospect's team is his parent club.
  const leaguePool = resolvePool(league.settings);
  const everyProspect: any[] = await (db as any).select(cols).from(players).where(eq(players.isProspect, true));
  const moves = poolMovesOf(league.settings);
  const freeRows = everyProspect.filter((p: any) => !rosteredSet.has(p.id) && playerInLeaguePool(p, leaguePool, moves));
  // Prospect rank: 1..N over every prospect on the staff board in board order, league pool or not.
  const prospectRank = new Map<string, number>(
    everyProspect.filter((p) => ranks.has(p.id)).sort((a, b) => ranks.get(a.id)! - ranks.get(b.id)!).map((p, i) => [p.id, i + 1]),
  );
  const byRank = (a: any, b: any) => (ranks.get(a.id) ?? 9e9) - (ranks.get(b.id) ?? 9e9) || String(a.name).localeCompare(String(b.name));
  // Only true prospects: a veteran parked in a Minors slot is not one.
  const rosteredP = rosteredRows.filter((p) => p.isProspect).sort(byRank);
  const freeP = freeRows.sort(byRank).slice(0, opts.freeLimit ?? 25);
  const all = [...rosteredP, ...freeP];
  const today = etDate(nowMs);
  const season = Number(league.seasonYear);
  const [milb, lastMilb, avail] = await Promise.all([
    milbSummaries(db, all.map((p) => p.id), season).catch(() => new Map<string, MilbSummary>()),
    // Before a new season's first minor-league game, the level is last season's.
    milbSummaries(db, all.map((p) => p.id), season - 1).catch(() => new Map<string, MilbSummary>()),
    opts.status === false ? Promise.resolve(null) : getRawAvailability(today, today).catch(() => null),
  ]);
  const row = (p: any): ProspectRow => {
    const o = owner.get(p.id);
    const st = p.mlbamId != null && avail ? avail.statusByMlbam.get(Number(p.mlbamId)) : undefined;
    const m = milb.get(p.id) ?? lastMilb.get(p.id) ?? null;
    // The roster sync keeps `level` at MLB once a player reaches the majors, so a call-up who also has a AAA line
    // reads MLB.
    const level = p.rosterLevel === "MLB" ? "MLB" : m?.level ?? (st ? "MLB" : null);
    return {
      id: p.id, name: p.name, team: p.team ?? null, positions: p.positions ?? [], age: p.birthDate ? calculateDecimalAge(p.birthDate, p.age ?? 0) : p.age ?? null, eta: p.eta ?? null, rank: prospectRank.get(p.id) ?? null,
      ownerId: o?.franchiseId ?? null, owner: o ? fname.get(o.franchiseId) ?? null : null, slot: o?.slot ?? null, parked: parked.has(p.id),
      milb: m, on40: !!st, onIl: !!st?.il, level,
    };
  };
  return { rostered: rosteredP.map(row), free: freeP.map(row), line: "Ranked by the staff prospect board. Lines are the latest season at the player's highest level." };
}
