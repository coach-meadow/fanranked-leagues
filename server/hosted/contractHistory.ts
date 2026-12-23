/**
 * Contract history's store. Every contract write in a contract league calls recordContractEvents in its own
 * transaction: the auction's fill and in-season pickups (signed, claimed), Set Years and its 1-year default, trades,
 * the commissioner's edit, the rollover (counted_down, raised, expired) and cuts. Reads: a player's history for his card on the
 * website and in the app.
 *
 * hosted_contract_history is migration 0135, written but not applied: Raw SQL, no Drizzle model, until it is applied.
 */
import { sql } from "drizzle-orm";
import { contractModeOn } from "@shared/hosted/contractMode";
import { hostedCapConfig } from "@shared/hosted/contracts";
import { CONTRACT_EVENT_LABELS, CONTRACT_HISTORY_EMPTY, CONTRACT_HISTORY_SOON, contractEventLine, type ContractEvent, type ContractEventInput, type ContractHistoryRow } from "@shared/hosted/contractHistory";
import { etDate } from "@shared/hosted/etTime";
import { isCoCommissioner } from "@shared/hosted/commissioners";
import { clockNow } from "../lib/clock";
import { tableExists } from "./schemaProbe";
import type { HostedDb } from "./core/db";

export const CONTRACT_HISTORY_TABLE = "hosted_contract_history";

/** The history table is there (migration 0135 applied). */
export const contractHistoryOn = (db: HostedDb): Promise<boolean> => tableExists(db, CONTRACT_HISTORY_TABLE);

const num = (n: unknown): number | null => (n == null || !Number.isFinite(Number(n)) ? null : Number(n));

/**
 * Write the rows in the caller's transaction. Nothing outside a contract league, and nothing before the table exists.
 * Returns how many rows it wrote.
 */
export async function recordContractEvents(tx: any, league: { id: string; settings?: unknown }, events: readonly ContractEventInput[], nowMs = clockNow()): Promise<number> {
  if (!events.length || !contractModeOn(league.settings) || !(await contractHistoryOn(tx))) return 0;
  for (const e of events) {
    const at = new Date(e.at ?? nowMs).toISOString();
    await tx.execute(sql`
      INSERT INTO hosted_contract_history (league_id, player_id, franchise_id, event, season, salary, years, start_season, detail, actor_user_id, at)
      VALUES (${league.id}::uuid, ${String(e.playerId)}, ${e.franchiseId ?? null}::uuid, ${e.event}, ${Number(e.season)}, ${num(e.salary)}, ${num(e.years)}, ${num(e.startSeason)},
              ${JSON.stringify(e.detail ?? {})}::jsonb, ${e.actorUserId ?? null}, ${at}::timestamptz)`);
  }
  return events.length;
}

/** Undo Rollover: the rollover's own rows (its countdowns, its raises, the floating players it kept and the deals it let run out) go with it. */
export async function forgetRolloverHistory(tx: any, leagueId: string, sinceMs: number): Promise<number> {
  if (!(await contractHistoryOn(tx))) return 0;
  const res = await tx.execute(sql`
    DELETE FROM hosted_contract_history
     WHERE league_id = ${leagueId}::uuid AND event IN ('counted_down', 'raised', 'renewed', 'expired', 'held') AND at >= ${new Date(sinceMs).toISOString()}::timestamptz
    RETURNING id`);
  return (res?.rows ?? res ?? []).length;
}

/** One deal a team held when a season ended, as that season's rollover wrote it. */
export interface RolloverDeal { franchiseId: string; playerId: string; salary: number; /** A rookie deal whose clock waited in a Minors spot: it counted nothing against the cap. */ rookieClock: boolean }

/**
 * The deals every team held when `season` ended (the Front Office's Paid for a finished season): the rows that season's
 * rollover wrote, a deal it held for the Decision Window (`held`, that season) or counted down (`counted_down`, the next).
 * Each carries the salary it had then, which a later tag or raise overwrites on the contract itself: a deal the rollover
 * raised keeps what it paid that season in `detail.paid` (the row's own salary is the new one). Empty before the
 * table exists, for a season rolled over before it did, and after an Undo Rollover (which removes the rows).
 */
export async function rolloverDealsFor(db: HostedDb, leagueId: string, season: number): Promise<RolloverDeal[]> {
  if (!(await contractHistoryOn(db))) return [];
  const res = await (db as any).execute(sql`
    SELECT player_id, franchise_id, salary, detail
      FROM hosted_contract_history
     WHERE league_id = ${leagueId}::uuid AND franchise_id IS NOT NULL
       AND ((event = 'held' AND season = ${Number(season)}) OR (event = 'counted_down' AND season = ${Number(season) + 1}))
     ORDER BY at ASC, created_at ASC`);
  // A rollover run again for the same season writes its rows again: the latest row per team and player stands.
  const out = new Map<string, RolloverDeal>();
  for (const r of (res?.rows ?? res ?? []) as any[]) {
    const detail = (typeof r.detail === "string" ? JSON.parse(r.detail) : r.detail) ?? {};
    const deal = { franchiseId: String(r.franchise_id), playerId: String(r.player_id), salary: num(detail.paid) ?? num(r.salary) ?? 0, rookieClock: detail.rookieClock === true };
    out.set(`${deal.franchiseId}:${deal.playerId}`, deal);
  }
  return Array.from(out.values());
}

/** One player's rows in a league, oldest first. */
export async function contractHistoryRows(db: HostedDb, leagueId: string, playerId: string): Promise<ContractHistoryRow[]> {
  if (!(await contractHistoryOn(db))) return [];
  const res = await (db as any).execute(sql`
    SELECT player_id, franchise_id, event, season, salary, years, start_season, detail, actor_user_id, at
      FROM hosted_contract_history
     WHERE league_id = ${leagueId}::uuid AND player_id = ${String(playerId)}
     ORDER BY at ASC, created_at ASC`);
  return ((res?.rows ?? res ?? []) as any[]).map((r) => ({
    playerId: String(r.player_id), franchiseId: r.franchise_id ? String(r.franchise_id) : null, event: String(r.event) as ContractEvent, season: Number(r.season),
    salary: num(r.salary), years: num(r.years), startSeason: num(r.start_season), detail: (typeof r.detail === "string" ? JSON.parse(r.detail) : r.detail) ?? {},
    actorUserId: r.actor_user_id ?? null, at: new Date(r.at).toISOString(),
  }));
}

/** One history row as the website and the app print it. */
export interface ContractHistoryItem {
  /** When (ISO) and the Eastern date ("2027-04-02"). */
  at: string;
  date: string;
  season: number;
  event: ContractEvent;
  /** "Signed", "Cut". */
  label: string;
  /** The sentence, ready to print. */
  line: string;
  teamId: string | null;
  teamName: string | null;
  salary: number | null;
  years: number | null;
  startSeason: number | null;
  /** Who did it: "commissioner", "manager" or "system" (a job or the rollover). */
  by: "commissioner" | "manager" | "system";
}

export interface ContractHistoryView {
  /** The table is there; false: show `note` only. */
  available: boolean;
  items: ContractHistoryItem[];
  /** A line for an empty or unavailable history; null when there are rows. */
  note: string | null;
}

/**
 * A player's contract history with its words (newest first), for the player card on the website and in the app. Empty
 * outside a contract league. `teams` names franchise ids.
 */
export async function contractHistoryView(db: HostedDb, league: { id: string; settings?: unknown; seasonYear?: number | null; commissionerUserId?: string | null }, playerId: string, teams: ReadonlyMap<string, string>): Promise<ContractHistoryView> {
  if (!contractModeOn(league.settings)) return { available: false, items: [], note: null };
  if (!(await contractHistoryOn(db))) return { available: false, items: [], note: CONTRACT_HISTORY_SOON };
  const rows = await contractHistoryRows(db, league.id, playerId);
  const unit = hostedCapConfig(league.settings, league.seasonYear)?.config.capUnit ?? "$";
  const team = (id: string | null | undefined) => (id ? teams.get(id) ?? "A former team" : "No team");
  const items = rows.map((r): ContractHistoryItem => ({
    at: r.at, date: etDate(new Date(r.at).getTime()), season: r.season, event: r.event, label: CONTRACT_EVENT_LABELS[r.event] ?? r.event,
    line: contractEventLine(r, team, unit), teamId: r.franchiseId, teamName: r.franchiseId ? teams.get(r.franchiseId) ?? null : null,
    salary: r.salary, years: r.years, startSeason: r.startSeason,
    by: !r.actorUserId || r.actorUserId === "system" ? "system" : league.commissionerUserId === r.actorUserId || isCoCommissioner(league as { settings: any }, r.actorUserId) || r.detail.byCommissioner ? "commissioner" : "manager",
  })).reverse();
  return { available: true, items, note: items.length ? null : CONTRACT_HISTORY_EMPTY };
}
