/**
 * International prospects (dynasty build plan 5.4): a league's overseas
 * watch board. The commissioner adds NPB, KBO and CPBL players; the board
 * links each one to a FanRanked player as soon as the database has him
 * (posted or signed), and linked players count as flagged prospects for
 * the minors slot. Probed on migration 0069.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedIntlProspects, INTL_TABLE } from "../../shared/models/hostedIntlProspects";
import { hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { players } from "../../shared/models/players";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { tableExists } from "./schemaProbe";
import { validateIntlEntry, normalizeIntlEntry, matchIntlName } from "@shared/hosted/intl";
import { nameKey } from "@shared/hosted/offlineDraft";

export const intlOn = (db: HostedDb) => tableExists(db, INTL_TABLE);

export interface IntlRow { id: string; name: string; origin: string; club: string | null; positions: string[]; age: number | null; postingYear: number | null; note: string | null; playerId: string | null; linkedAt: string | null; player: { name: string; team: string; positions: string[] } | null; rosteredBy: string | null }

/** The board with links and who has rostered each linked player. */
export async function listIntl(db: HostedDb, leagueId: string): Promise<{ on: boolean; rows: IntlRow[] }> {
  if (!(await intlOn(db))) return { on: false, rows: [] };
  const rows = await db.select().from(hostedIntlProspects).where(eq(hostedIntlProspects.leagueId, leagueId)).orderBy(hostedIntlProspects.createdAt);
  const linked = rows.map((r) => r.playerId).filter(Boolean) as string[];
  const facts = new Map<string, any>();
  if (linked.length && (await tableExists(db, "players"))) {
    for (const p of await db.select({ id: players.id, name: players.name, team: players.team, positions: players.positions }).from(players).where(inArray(players.id, linked))) facts.set(p.id, p);
  }
  const rostered = new Map<string, string>();
  if (linked.length) for (const r of await db.select({ playerId: hostedRosters.playerId, franchiseId: hostedRosters.franchiseId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), inArray(hostedRosters.playerId, linked)))) rostered.set(r.playerId, r.franchiseId);
  return { on: true, rows: rows.map((r) => ({ id: r.id, name: r.name, origin: r.origin, club: r.club, positions: r.positions ?? [], age: r.age, postingYear: r.postingYear, note: r.note, playerId: r.playerId, linkedAt: r.linkedAt ? new Date(r.linkedAt).toISOString() : null, player: r.playerId && facts.get(r.playerId) ? { name: facts.get(r.playerId).name, team: facts.get(r.playerId).team, positions: facts.get(r.playerId).positions ?? [] } : null, rosteredBy: r.playerId ? rostered.get(r.playerId) ?? null : null })) };
}

export async function addIntl(db: HostedDb, leagueId: string, input: any, actorUserId: string) {
  if (!(await intlOn(db))) throw err("bad_state", "the overseas board needs the database update");
  const problem = validateIntlEntry(input);
  if (problem) throw err("bad_entry", problem);
  const e = normalizeIntlEntry(input);
  const dupes = await db.select({ id: hostedIntlProspects.id, name: hostedIntlProspects.name }).from(hostedIntlProspects).where(eq(hostedIntlProspects.leagueId, leagueId));
  if (dupes.some((d) => nameKey(d.name) === nameKey(e.name))) throw err("duplicate", `${e.name} is already on the board`);
  const [row] = await db.insert(hostedIntlProspects).values({ leagueId, name: e.name, origin: e.origin, club: e.club, positions: e.positions ?? [], age: e.age, postingYear: e.postingYear, note: e.note, createdBy: actorUserId }).returning();
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "intl_added", payload: { id: row.id, name: e.name, origin: e.origin } });
  await linkIntl(db, leagueId);
  return row;
}

export async function updateIntl(db: HostedDb, leagueId: string, id: string, input: any, actorUserId: string) {
  if (!(await intlOn(db))) throw err("bad_state", "the overseas board needs the database update");
  const problem = validateIntlEntry(input);
  if (problem) throw err("bad_entry", problem);
  const e = normalizeIntlEntry(input);
  const [row] = await db.update(hostedIntlProspects).set({ name: e.name, origin: e.origin, club: e.club, positions: e.positions ?? [], age: e.age, postingYear: e.postingYear, note: e.note }).where(and(eq(hostedIntlProspects.id, id), eq(hostedIntlProspects.leagueId, leagueId))).returning();
  if (!row) throw err("not_found", "no such entry");
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "intl_updated", payload: { id, name: e.name } });
  return row;
}

export async function removeIntl(db: HostedDb, leagueId: string, id: string, actorUserId: string) {
  if (!(await intlOn(db))) throw err("bad_state", "the overseas board needs the database update");
  const gone = await db.delete(hostedIntlProspects).where(and(eq(hostedIntlProspects.id, id), eq(hostedIntlProspects.leagueId, leagueId))).returning({ id: hostedIntlProspects.id, name: hostedIntlProspects.name });
  if (!gone.length) throw err("not_found", "no such entry");
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "intl_removed", payload: { id, name: gone[0].name } });
  return { removed: true };
}

/** Link unlinked entries to database players by loose name (one clean match only). */
export async function linkIntl(db: HostedDb, leagueId: string, nowMs = clockNow()): Promise<{ linked: number }> {
  if (!(await intlOn(db)) || !(await tableExists(db, "players"))) return { linked: 0 };
  const open = await db.select().from(hostedIntlProspects).where(and(eq(hostedIntlProspects.leagueId, leagueId), isNull(hostedIntlProspects.playerId)));
  let linked = 0;
  for (const row of open) {
    const surname = nameKey(row.name).split(" ").pop() ?? "";
    if (!surname) continue;
    // A short prefix so accented spellings (Ramirez / Ramírez) both come back; the loose key decides.
    const candidates = await db.select({ id: players.id, name: players.name }).from(players).where(sql`lower(${players.name}) like ${"%" + surname.slice(0, 3) + "%"}`);
    const hit = matchIntlName(row.name, candidates);
    if (!hit) continue;
    await db.update(hostedIntlProspects).set({ playerId: hit.id, linkedAt: new Date(nowMs) }).where(eq(hostedIntlProspects.id, row.id));
    linked++;
  }
  return { linked };
}

/** Player ids on the league's board that are linked: flagged prospects for the minors slot. */
export async function intlLinkedIds(db: HostedDb, leagueId: string, playerIds?: string[]): Promise<Set<string>> {
  if (!(await intlOn(db))) return new Set();
  const rows = await db.select({ playerId: hostedIntlProspects.playerId }).from(hostedIntlProspects)
    .where(playerIds && playerIds.length ? and(eq(hostedIntlProspects.leagueId, leagueId), inArray(hostedIntlProspects.playerId, playerIds)) : eq(hostedIntlProspects.leagueId, leagueId));
  return new Set(rows.map((r) => r.playerId).filter(Boolean) as string[]);
}
