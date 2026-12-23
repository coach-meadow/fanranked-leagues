/**
 * Catching up after the server slept or was restarted: every piece of clock work it missed, played back in time order,
 * each with the clock set to the moment it was due. A claim is judged as of its deadline, a slow draft's pick goes in
 * when its clock ran out, a week closes on the night it ended, and what one step does is there for the next, as it
 * would have been on a server that never slept.
 */
import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { hostedNotifications } from "../../../shared/models/hostedLeagues";
import { etDate } from "../../../shared/hosted/etTime";
import { sweepDaySnapshots } from "../../../server/hosted/dayLineups";
import type { HostedDb } from "../../../server/hosted/core/db";
import { runWithClock } from "../../../server/lib/clock";
import { rowsOf, seatsNeeded, type ClockWork } from "./due";

const DAY = 86_400_000;
/** Work older than this is not played back: a site nobody opened for six weeks starts from there. */
export const MAX_LOOK_BACK_MS = 45 * DAY;

export interface CatchUpInput {
  db: HostedDb;
  works: readonly ClockWork[];
  /** When the server was last known to be up. Null: it has never run, so nothing was missed but what the rows say. */
  lastUpMs: number | null;
  /** Each job's last good run: one cut off by the stop is run again. */
  lastOk: ReadonlyMap<string, number>;
  /** The game results the missed days need, read before anything is judged. */
  loadResults: (sinceMs: number) => Promise<unknown>;
  /** Kept as it goes: everything due before this instant is done. A restart in the middle carries on from there. */
  doneBefore: (ms: number) => Promise<unknown>;
  now?: () => number;
}

export interface CatchUpStep { at: number; name: string; error?: string }

export async function catchUp(input: CatchUpInput): Promise<CatchUpStep[]> {
  const { db, works } = input;
  const now = input.now ?? Date.now;
  const lastUp = Math.max(input.lastUpMs ?? now(), now() - MAX_LOOK_BACK_MS);
  // Where each work stands: it has done everything due up to here.
  const done = new Map(works.map((w) => [w.name, Math.max(Math.min(input.lastOk.get(w.name) ?? lastUp, lastUp), now() - MAX_LOOK_BACK_MS)]));
  const steps: CatchUpStep[] = [];
  let resultsLoaded = false;
  let reached = lastUp;
  for (;;) {
    let first: { at: number; work: ClockWork } | null = null;
    for (const work of works) {
      const at = await work.next(done.get(work.name)!, now());
      if (at != null && at <= now() && (!first || at < first.at)) first = { at, work };
    }
    if (!first) break;
    if (!resultsLoaded) {
      resultsLoaded = true;
      const since = await dbNow(db);
      await input.loadResults(lastUp).catch((e) => console.error("[catch-up] game results did not load:", e));
      await dateResultsAt(db, since, lastUp);
    }
    const { at, work } = first;
    if (at > reached) {
      await input.doneBefore(at);
      reached = at;
    }
    done.set(work.name, at);
    const step: CatchUpStep = { at, name: work.name };
    steps.push(step);
    const since = await dbNow(db);
    // asOf: a read sees the games as they stood then, not the days played since.
    await runWithClock(at, async () => {
      try {
        await work.run(at);
        // A job that failed before the site went down is tried again from then. The seats of those days are taken already,
        // and taking them again would put today's rosters in them.
        if (at > lastUp && (await seatsNeeded(db))) await sweepDaySnapshots(db, at);
      } catch (e) {
        step.error = e instanceof Error ? e.message : String(e);
        console.error(`[catch-up] ${work.name} as of ${new Date(at).toISOString()} failed:`, e);
      }
    }, { asOf: true });
    await dateRowsAt(db, since, at);
  }
  if (steps.length) {
    const dropped = await dropPassedReminders(db, now());
    console.log(`[catch-up] ${steps.length} step(s) from ${new Date(steps[0].at).toISOString()}: ${summary(steps)}${dropped ? `; ${dropped} reminder(s) no longer needed` : ""}`);
  }
  return steps;
}

const summary = (steps: readonly CatchUpStep[]): string => {
  const n = new Map<string, number>();
  for (const s of steps) n.set(s.name, (n.get(s.name) ?? 0) + 1);
  return Array.from(n, ([name, count]) => `${name} x${count}`).join(", ");
};

// ── Row times ────────────────────────────────────────────────────────────────

const dbNow = async (db: HostedDb): Promise<string> => String(rowsOf(await db.execute(sql`select clock_timestamp()::text as t`))[0].t);

/** Tables whose rows are the feed's, not the league's: when they were read is their real time. */
const FEED_TABLES = ["hosted_scoring_events", "hosted_ingest_log", "hosted_day_schedule"];
const dated = new WeakMap<object, { table: string; column: string }[]>();

async function datedColumns(db: HostedDb): Promise<{ table: string; column: string }[]> {
  let cols = dated.get(db);
  if (!cols) {
    cols = rowsOf(await db.execute(sql`select table_name as t, column_name as c from information_schema.columns
      where table_schema = 'public' and table_name like 'hosted\\_%' and data_type = 'timestamp with time zone' and column_default like '%now()%'
      order by 1, 2`)).map((r) => ({ table: String(r.t), column: String(r.c) })).filter((x) => !FEED_TABLES.includes(x.table));
    dated.set(db, cols);
  }
  return cols;
}

/**
 * Rows the step wrote with the database's own now() (a drop's log line, a pick, a chat line) are moved to the step's
 * time, in the order they were written. A dropped player's waiver hold counts from that time, so it has to be right.
 * Nobody else writes while the site catches up (ready.ts).
 */
async function dateRowsAt(db: HostedDb, since: string, atMs: number): Promise<void> {
  const at = `'${new Date(atMs).toISOString()}'::timestamptz`;
  const updates = (await datedColumns(db)).map(({ table, column }) =>
    `update public."${table}" set "${column}" = ${at} + ("${column}" - since) where "${column}" >= since and "${column}" <= until;`);
  // A pick's event carries its row, time included; a room still open patches its board from it.
  updates.push(`update public.hosted_draft_events set payload = jsonb_set(payload, '{createdAt}', to_jsonb(to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
    where type = 'pick_made' and payload ? 'createdAt' and (payload->>'createdAt')::timestamptz between since - interval '1 millisecond' and until;`);
  await db.execute(sql.raw(`do $$ declare since timestamptz := '${since}'; until timestamptz := clock_timestamp(); begin ${updates.join("\n")} end $$`));
}

/**
 * The box scores just read are dated to the end of their game's night, when a server that was up would have had them: a
 * closed season's standings count only what was in when it closed. Never before the site went down, which is as far as
 * anything already judged could have seen.
 */
const dateResultsAt = (db: HostedDb, since: string, lastUpMs: number): Promise<unknown> => db.execute(sql`update hosted_scoring_events
  set created_at = least(created_at, greatest(${new Date(lastUpMs).toISOString()}::timestamptz, (game_date + 1)::timestamp at time zone 'UTC' + interval '6 hours'))
  where created_at >= ${since}::timestamptz`);

// ── Notices ──────────────────────────────────────────────────────────────────

/** Reminders that say something is about to happen, and the payload key with when. */
const REMINDERS: Readonly<Record<string, string>> = {
  draft_reminder: "scheduledAt", clock_warning: "deadline", lineup_reminder: "lockAt", lock_alert: "lockAt",
  pick_reminder: "lockAt", pick_tomorrow: "lockAt", trade_expiring: "expiresAt", trade_review_closing: "closesAt",
};

/** A reminder for a moment that has passed is not sent, nor a roster problem report from a day before today. */
async function dropPassedReminders(db: HostedDb, nowMs: number): Promise<number> {
  const rows: { id: string; type: string; payload: unknown; scheduledAt: Date }[] = await db
    .select({ id: hostedNotifications.id, type: hostedNotifications.type, payload: hostedNotifications.payload, scheduledAt: hostedNotifications.scheduledAt })
    .from(hostedNotifications)
    .where(and(eq(hostedNotifications.status, "pending"), lte(hostedNotifications.scheduledAt, new Date(nowMs)), inArray(hostedNotifications.type, [...Object.keys(REMINDERS), "legality_issue"])));
  const passed = rows.filter((n) => {
    if (n.type === "legality_issue") return etDate(new Date(n.scheduledAt).getTime()) < etDate(nowMs);
    return Date.parse(String((n.payload as Record<string, unknown> | null)?.[REMINDERS[n.type]] ?? "")) <= nowMs;
  });
  if (passed.length) await db.update(hostedNotifications).set({ status: "superseded" }).where(inArray(hostedNotifications.id, passed.map((n) => n.id)));
  return passed.length;
}
