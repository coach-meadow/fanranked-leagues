/**
 * Chat suspension (App Review Guideline 1.2, Nov 8 2026): an admin suspends a member from a report on /admin/chat-reports,
 * and from then on that member's words are refused everywhere a member writes for others to read: league chat and draft
 * chat (website, app, and lines copied in from Discord), board threads and replies, trade notes, and the commissioner's
 * note and league message. Playing on is untouched: picks, lineups, trades sent without a note, reactions and votes.
 *
 * Stored with no migration, in projection_config (the key/value store every admin-edited campaign already uses) under
 * one key, SUSPENSIONS_KEY, whose value is { [userId]: Suspension }. Merged and trimmed in SQL, so two admins at once
 * both land. Every guarded write reads it once, by the table's unique key, so a suspension holds the moment it is saved.
 * A database without the table (the test databases) or a failed read suspends nobody, as the blocks read does.
 *
 * Its own module, beside chatSafety.ts (the owner): the engines that call these guards (board.ts, draftEngine.ts,
 * fun/commish.ts) are imported by chatSafety.ts to take content down, so they cannot import it back.
 */
import { sql } from "drizzle-orm";
import { SUSPENDED_CODE, SUSPENDED_MESSAGE, hasWords, suspendProblem } from "@shared/hosted/chatSafety";
import { clockNow } from "../lib/clock";
import { ChatSafetyError } from "./chatSafetyError";
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";
import { rowsOf } from "./rows";

/** The projection_config row the suspensions live in. */
export const SUSPENSIONS_KEY = "chat_suspensions";
const STORE = "projection_config";

export interface Suspension { at: string; by: string; reportId: string | null; leagueId: string | null }

const storeReady = (db: HostedDb) => tableExists(db, STORE);

/** True when this user is suspended. Nobody is, on a database without the store or when the read fails. */
export async function isSuspended(db: HostedDb, userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  try {
    if (!(await storeReady(db))) return false;
    const r = await (db as any).execute(sql`select (config_value -> ${userId}::text) is not null as s from projection_config where config_key = ${SUSPENSIONS_KEY}`);
    return rowsOf(r)[0]?.s === true;
  } catch (e: any) {
    console.warn("[chat-suspension] read:", e?.message ?? e);
    return false;
  }
}

/** Refuses a suspended member's words: 403 suspended, with the line that says why. */
export async function assertMayPost(db: HostedDb, userId: string): Promise<void> {
  if (await isSuspended(db, userId)) throw new ChatSafetyError(403, { error: SUSPENDED_MESSAGE, code: SUSPENDED_CODE });
}

/** The same for an optional note (a trade's): only a note with words in it is refused, so the trade itself still goes. */
export async function assertMayPostNote(db: HostedDb, userId: string, note: unknown): Promise<void> {
  if (hasWords(note)) await assertMayPost(db, userId);
}

/** Every suspension, by user id. `ready: false` on a database without the store. */
export async function listSuspensions(db: HostedDb): Promise<{ ready: boolean; suspensions: Record<string, Suspension> }> {
  if (!(await storeReady(db))) return { ready: false, suspensions: {} };
  const r = await (db as any).execute(sql`select config_value from projection_config where config_key = ${SUSPENSIONS_KEY}`);
  const value = rowsOf(r)[0]?.config_value;
  return { ready: true, suspensions: value && typeof value === "object" ? (value as Record<string, Suspension>) : {} };
}

/**
 * Suspends a user. Suspending someone already suspended keeps the first suspension (`already: true`): the merge puts
 * the stored entry over the new one.
 */
export async function suspendUser(db: HostedDb, input: { userId: unknown; adminUserId: string; reportId?: string | null; leagueId?: string | null }): Promise<{ userId: string; suspension: Suspension; already: boolean }> {
  if (!(await storeReady(db))) throw new ChatSafetyError(503, { error: "not_ready" });
  const problem = suspendProblem(input.adminUserId, input.userId);
  if (problem) throw new ChatSafetyError(400, { error: problem, code: "bad_suspend" });
  const userId = input.userId as string;
  const entry: Suspension = { at: new Date(clockNow()).toISOString(), by: input.adminUserId, reportId: input.reportId ?? null, leagueId: input.leagueId ?? null };
  // `prior` reads the row as it stood before this statement's write.
  const r = await (db as any).execute(sql`
    with prior as (select (config_value -> ${userId}::text) is not null as had from projection_config where config_key = ${SUSPENSIONS_KEY})
    insert into projection_config (config_key, config_value, updated_by)
    values (${SUSPENSIONS_KEY}, jsonb_build_object(${userId}::text, ${JSON.stringify(entry)}::jsonb), ${input.adminUserId})
    on conflict (config_key) do update
      set config_value = excluded.config_value || projection_config.config_value, updated_by = excluded.updated_by, updated_at = now()
    returning config_value -> ${userId}::text as s, (select had from prior) as had`);
  const row = rowsOf(r)[0];
  return { userId, suspension: (row?.s ?? entry) as Suspension, already: row?.had === true };
}

/** Lifts a suspension. `lifted: false` when the user was not suspended. */
export async function unsuspendUser(db: HostedDb, input: { userId: string; adminUserId: string }): Promise<{ userId: string; lifted: boolean }> {
  if (!(await storeReady(db))) throw new ChatSafetyError(503, { error: "not_ready" });
  const r = await (db as any).execute(sql`
    update projection_config set config_value = config_value - ${input.userId}::text, updated_by = ${input.adminUserId}, updated_at = now()
    where config_key = ${SUSPENSIONS_KEY} and (config_value -> ${input.userId}::text) is not null
    returning config_key`);
  return { userId: input.userId, lifted: rowsOf(r).length > 0 };
}
