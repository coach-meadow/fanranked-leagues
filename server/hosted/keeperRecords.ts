/**
 * Fix Keeper Records: the commissioner's read of every rostered player's keeper facts and the one fix
 * write. The rules are shared/hosted/keeperRecords.ts; the facts are the keeper ledger's (keeperLedger.ts). The
 * website's GET and PUT /api/hosted/leagues/:id/keepers/ledger and the app's /commish/keeper-records call these.
 */
import { and, eq } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { bookEntryFor, keeperFactsFor, loadLedgerBook, writeLedgerOverride } from "./keeperLedger";
import { playerRowsFor } from "./transactions";
import { keeperCutKind, type LedgerEntry } from "@shared/hosted/keeperCost";
import { KEEPER_RECORDS_HELP, keeperFixProblem, keeperRecordFields, keeperRecordLine, priceFieldOf, type KeeperPriceField, type KeeperRecord, type KeeperRecordFields, type KeeperRecordsRead } from "@shared/hosted/keeperRecords";
import { leagueById, rosterRowsOf } from "./rows";

const priceOf = (e: LedgerEntry | null, field: KeeperPriceField): number | null => {
  const v = field === "locked" ? e?.lockedPrice : e?.price;
  return v != null && Number.isFinite(Number(v)) ? Number(v) : null;
};

function recordOf(r: any, entry: LedgerEntry | null, facts: { round: number | null; kept: number; keptTotal: number }, fields: KeeperRecordFields, team: string, player: { name: string | null; team: string | null; positions: string[] | null } | undefined): KeeperRecord {
  const priceField = priceFieldOf(entry);
  const price = priceOf(entry, priceField);
  const base = { round: facts.round, kept: facts.kept, keptTotal: facts.keptTotal, price, priceField };
  return {
    playerId: String(r.playerId), name: player?.name ?? String(r.playerId), mlbTeam: player?.team ?? null, positions: player?.positions ?? [],
    franchiseId: String(r.franchiseId), teamName: team, ...base, fixed: entry?.source === "commissioner", line: keeperRecordLine(base, fields),
  };
}

/** Every rostered player's keeper facts, by team then name. */
export async function keeperRecords(db: HostedDb, league: any): Promise<KeeperRecordsRead> {
  const d: any = db;
  const fields = keeperRecordFields(league.settings);
  const applies = keeperCutKind(league) != null;
  const teams: { id: string; name: string; draftPosition: number | null }[] = await d.select({ id: hostedFranchises.id, name: hostedFranchises.name, draftPosition: hostedFranchises.draftPosition }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  teams.sort((a, b) => (a.draftPosition ?? 99) - (b.draftPosition ?? 99) || a.name.localeCompare(b.name));
  const out: KeeperRecordsRead = { applies, fields, help: KEEPER_RECORDS_HELP, teams: teams.map((t) => ({ id: String(t.id), name: t.name })), players: [] };
  if (!applies) return out;
  const rosters: any[] = await rosterRowsOf(d, league.id);
  const book = await loadLedgerBook(db, league);
  // Per team: in a Copies league two teams' copies of one player have their own facts (the facts map is by player).
  const facts = new Map<string, Map<string, any>>();
  for (const fid of new Set(rosters.map((r) => String(r.franchiseId)))) facts.set(fid, await keeperFactsFor(db, league, rosters.filter((r) => String(r.franchiseId) === fid), book));
  const names = await playerRowsFor(d, rosters.map((r) => String(r.playerId)));
  const teamName = new Map(out.teams.map((t) => [t.id, t.name]));
  const order = new Map(out.teams.map((t, i) => [t.id, i]));
  out.players = rosters.map((r) => {
    const f = facts.get(String(r.franchiseId))?.get(r.playerId) ?? { round: null, kept: 0, keptTotal: 0 };
    return recordOf(r, bookEntryFor(book, r), f, fields, teamName.get(String(r.franchiseId)) ?? "A team", names[String(r.playerId)]);
  }).sort((a, b) => (order.get(a.franchiseId) ?? 99) - (order.get(b.franchiseId) ?? 99) || a.name.localeCompare(b.name));
  return out;
}

export interface KeeperFixInput {
  playerId: string;
  /** The team whose copy: needed only when more than one team holds him (Copies of Each Player). */
  franchiseId?: string | null;
  round: number | null;
  kept: number;
  keptTotal?: number | null;
  /** Undefined leaves the price; null clears it. Only where the league prices keepers by the last price paid. */
  price?: number | null;
  reason?: string | null;
}

/**
 * The commissioner fixes one rostered player's keeper facts. Refusals: bad_request (a value out of range, a price the
 * league does not use, two teams hold him and none was named), not_rostered. Writes the ledger and one
 * keeper_cost_set row in the commissioner log. Returns the entry written and the player's record as the read shows it.
 */
export async function fixKeeperRecord(db: HostedDb, league: any, input: KeeperFixInput, actorUserId: string, nowMs = clockNow()): Promise<{ ok: true; entry: LedgerEntry; record: KeeperRecord }> {
  const fields = keeperRecordFields(league.settings);
  const problem = keeperFixProblem(input, fields);
  if (problem) throw err("bad_request", problem);
  const reason = typeof input.reason === "string" && input.reason.trim() ? input.reason.trim() : null;
  return (db as any).transaction(async (tx: any) => {
    const held: any[] = await tx.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, input.playerId)));
    if (!held.length) throw err("not_rostered", "that player is not on a roster in this league");
    const row = input.franchiseId ? held.find((r) => String(r.franchiseId) === input.franchiseId) : held.length === 1 ? held[0] : null;
    if (!row) throw err(input.franchiseId ? "not_rostered" : "bad_request", input.franchiseId ? "that team does not have this player" : "more than one team has this player; name the team");
    const fresh = await leagueById(tx, league.id);
    const lg = fresh ?? league;
    const before = bookEntryFor(await loadLedgerBook(tx, lg, nowMs), row);
    const entry = await writeLedgerOverride(tx, lg, input.playerId, { round: input.round, kept: input.kept, keptTotal: input.keptTotal ?? null, ...(input.price !== undefined ? { price: input.price } : {}), franchiseId: String(row.franchiseId) }, nowMs);
    const priceField = priceFieldOf(before);
    const [team] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, row.franchiseId));
    const player = (await playerRowsFor(tx, [input.playerId]))[input.playerId];
    await tx.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "keeper_cost_set", createdAt: new Date(nowMs), payload: {
      playerId: input.playerId, franchiseId: String(row.franchiseId), name: player?.name ?? null, franchiseName: team?.name ?? null,
      round: entry.round, kept: entry.kept, keptTotal: entry.keptTotal,
      ...(input.price !== undefined ? { price: input.price, priceField, ...(input.price === null ? { priceCleared: true } : {}) } : {}),
      reason, before: before ? { round: before.round, kept: before.kept, keptTotal: before.keptTotal, price: priceFieldOf(before) === "locked" ? before.lockedPrice ?? null : before.price ?? null } : null,
    } });
    const after = await leagueById(tx, league.id);
    const facts = (await keeperFactsFor(tx, after ?? lg, [row])).get(row.playerId) ?? { round: entry.round, kept: entry.kept, keptTotal: entry.keptTotal };
    return { ok: true as const, entry, record: recordOf(row, entry, facts, fields, team?.name ?? "A team", player) };
  });
}

