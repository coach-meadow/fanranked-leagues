/**
 * Live Activity tokens, over the rules in shared/hosted/liveActivity.ts: which installs a member has and
 * which drafts each one follows on the Lock Screen. The one module that touches these two tables. The pushes are
 * liveActivityPush.ts.
 *
 * Probed on migration 0119 (hand-applied, like every migration). Until it runs every route here answers 503 not_ready.
 *
 * A token belongs to whoever registered it last: only the device holds it, so seeing it again under another account
 * means the device changed hands (pushChannel's rule). The token moves, and what the last account followed on that
 * device stops. Every write is an upsert or a delete, so a retry changes nothing.
 *
 * A failed write is rethrown bare. A unique violation's `detail` quotes the row, and the error logger prints every
 * field of an error, so the driver's error would put a token in the log.
 */
import { and, asc, desc, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { liveActivityOn, type LiveActivityEnv } from "@shared/hosted/liveActivity";
import type { AppDeviceRegister, AppLiveActivityRegister } from "@shared/mobile/appApi";
import { hostedDraftEvents } from "@shared/models/hostedLeagues";
import { APP_DEVICES_TABLE, LIVE_ACTIVITIES_TABLE, hostedAppDevices, hostedLiveActivities } from "@shared/models/hostedLiveActivity";
import { latestEventSeq } from "./draftEngine";
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";

/** Installs one account keeps. The oldest goes past this, so a loop of fresh ids cannot grow a table. */
export const MAX_DEVICES_PER_USER = 10;

export const liveActivityReady = async (db: HostedDb): Promise<boolean> =>
  (await tableExists(db, APP_DEVICES_TABLE)) && (await tableExists(db, LIVE_ACTIVITIES_TABLE));

/** May a new token be taken right now? The switch and the keys, then the migration. */
export const liveActivityOpen = async (db: HostedDb, env: LiveActivityEnv): Promise<boolean> => liveActivityOn(env) && liveActivityReady(db);

async function bareErrors<T>(what: string, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (e) {
    // eslint-disable-next-line preserve-caught-error -- the cause is what must not reach the log
    throw new Error(`${what} failed (${(e as { code?: unknown })?.code ?? "unknown"})`);
  }
}

// ── Registering, for the routes ──────────────────────────────────────────────

/** Register an install, or say it is still here. Tokens are stored lower case: Apple's are hex, and one token is one row. */
export async function registerDevice(db: HostedDb, userId: string, input: AppDeviceRegister, nowMs: number) {
  // Live Activity is iOS only: an Android install is listed, but never holds a push-to-start token.
  const token = input.platform === "ios" ? input.pushToStartToken?.toLowerCase() ?? null : null;
  const seen = new Date(nowMs);
  const write = () => db.transaction(async (tx) => {
    const [had] = await tx.select({ userId: hostedAppDevices.userId }).from(hostedAppDevices).where(eq(hostedAppDevices.id, input.id)).for("update");
    const newHands = !!had && had.userId !== userId;
    if (newHands) await tx.delete(hostedLiveActivities).where(eq(hostedLiveActivities.deviceId, input.id));
    if (token) await tx.update(hostedAppDevices).set({ pushToStartToken: null }).where(and(eq(hostedAppDevices.pushToStartToken, token), ne(hostedAppDevices.id, input.id)));
    const [row] = await tx.insert(hostedAppDevices)
      .values({ id: input.id, userId, platform: input.platform, pushToStartToken: token, lastSeenAt: seen })
      .onConflictDoUpdate({
        target: hostedAppDevices.id,
        set: { userId, platform: input.platform, lastSeenAt: seen, ...(token || newHands ? { pushToStartToken: token } : {}) },
      })
      .returning();
    const extra = await tx.select({ id: hostedAppDevices.id }).from(hostedAppDevices).where(eq(hostedAppDevices.userId, userId))
      .orderBy(desc(hostedAppDevices.lastSeenAt), desc(hostedAppDevices.id)).offset(MAX_DEVICES_PER_USER);
    if (extra.length) await dropDevices(tx, extra.map((d: { id: string }) => d.id));
    return row as typeof hostedAppDevices.$inferSelect;
  });
  // Two first calls for one new install race on the token's unique index; the loser's retry finds the row.
  return bareErrors("device write", () => write().catch((e) => {
    if ((e as { code?: unknown })?.code !== "23505") throw e;
    return write();
  }));
}

async function dropDevices(tx: any, ids: string[]): Promise<void> {
  await tx.delete(hostedLiveActivities).where(inArray(hostedLiveActivities.deviceId, ids));
  await tx.delete(hostedAppDevices).where(inArray(hostedAppDevices.id, ids));
}

/** Forget an install and what it follows. Another account's install is left alone, and the answer is the same. */
export async function removeDevice(db: HostedDb, userId: string, deviceId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [mine] = await tx.select({ id: hostedAppDevices.id }).from(hostedAppDevices).where(and(eq(hostedAppDevices.id, deviceId), eq(hostedAppDevices.userId, userId)));
    if (mine) await dropDevices(tx, [deviceId]);
  });
}

const notThisRow = (deviceId: string, draftId: string): SQL =>
  or(ne(hostedLiveActivities.deviceId, deviceId), ne(hostedLiveActivities.draftId, draftId)) as SQL;

/**
 * Follow a draft on this device, or hand over a running activity's update token. The cursor starts at the newest event,
 * so nothing old is told; a repeat keeps its cursor and, with no token sent, the token it has. Null when the device is
 * not this member's. The caller has checked they are in the draft's league.
 */
export async function registerActivity(db: HostedDb, userId: string, draftId: string, input: AppLiveActivityRegister, nowMs: number) {
  const token = input.updateToken?.toLowerCase() ?? null;
  const now = new Date(nowMs);
  const lastSeq = await latestEventSeq(db, draftId);
  return bareErrors("activity write", () => db.transaction(async (tx) => {
    const [device] = await tx.select({ id: hostedAppDevices.id }).from(hostedAppDevices).where(and(eq(hostedAppDevices.id, input.deviceId), eq(hostedAppDevices.userId, userId)));
    if (!device) return null;
    if (token) await tx.delete(hostedLiveActivities).where(and(eq(hostedLiveActivities.updateToken, token), notThisRow(input.deviceId, draftId)));
    const [row] = await tx.insert(hostedLiveActivities)
      .values({ userId, deviceId: input.deviceId, draftId, updateToken: token, lastSeq, updatedAt: now })
      .onConflictDoUpdate({
        target: [hostedLiveActivities.deviceId, hostedLiveActivities.draftId],
        set: { userId, updatedAt: now, ...(token ? { updateToken: token } : {}) },
      })
      .returning();
    return row as typeof hostedLiveActivities.$inferSelect;
  }));
}

/** Stop following a draft on this device. Another account's row is left alone, and the answer is the same. */
export async function endActivity(db: HostedDb, userId: string, draftId: string, deviceId: string): Promise<void> {
  await (db as any).delete(hostedLiveActivities).where(and(
    eq(hostedLiveActivities.userId, userId), eq(hostedLiveActivities.deviceId, deviceId), eq(hostedLiveActivities.draftId, draftId),
  ));
}

// ── Reading and moving them, for the push worker ─────────────────────────────

export interface DueActivity {
  id: string;
  userId: string;
  deviceId: string;
  draftId: string;
  updateToken: string | null;
  pushToStartToken: string | null;
  startedAt: Date | null;
  lastSeq: number;
  lastPushedAt: Date | null;
  updatedAt: Date;
}

/**
 * Registrations whose draft has events past their cursor, longest since a push first, so a cap on the batch cannot
 * leave the same rows out twice. An idle draft costs nothing here. No token is ever a query parameter from this side.
 */
export async function dueActivities(db: HostedDb, limit: number): Promise<DueActivity[]> {
  const a = hostedLiveActivities, e = hostedDraftEvents;
  return (db as any).select({
    id: a.id, userId: a.userId, deviceId: a.deviceId, draftId: a.draftId, updateToken: a.updateToken, pushToStartToken: hostedAppDevices.pushToStartToken,
    startedAt: a.startedAt, lastSeq: a.lastSeq, lastPushedAt: a.lastPushedAt, updatedAt: a.updatedAt,
  }).from(a)
    .leftJoin(hostedAppDevices, eq(hostedAppDevices.id, a.deviceId))
    .where(sql`exists (select 1 from ${e} where ${e.draftId} = ${a.draftId} and ${e.seq} > ${a.lastSeq})`)
    .orderBy(sql`${a.lastPushedAt} asc nulls first`, asc(a.id))
    .limit(limit);
}

/** Move these rows' cursors. `pushedAt`: a push went out too, so the gap between updates counts from now. */
export async function moveCursors(db: HostedDb, ids: string[], seq: number, pushedAt?: Date): Promise<void> {
  if (!ids.length) return;
  await (db as any).update(hostedLiveActivities).set({ lastSeq: seq, ...(pushedAt ? { lastPushedAt: pushedAt } : {}) }).where(inArray(hostedLiveActivities.id, ids));
}

export async function markStarted(db: HostedDb, ids: string[], at: Date): Promise<void> {
  if (!ids.length) return;
  await (db as any).update(hostedLiveActivities).set({ startedAt: at, updatedAt: at }).where(inArray(hostedLiveActivities.id, ids));
}

export async function dropActivities(db: HostedDb, ids: string[]): Promise<void> {
  if (!ids.length) return;
  await (db as any).delete(hostedLiveActivities).where(inArray(hostedLiveActivities.id, ids));
}

/** Apple said these devices' start tokens are dead. The rows stay: the app's next launch sends a new token. */
export async function forgetStartTokens(db: HostedDb, deviceIds: string[]): Promise<void> {
  if (!deviceIds.length) return;
  await (db as any).update(hostedAppDevices).set({ pushToStartToken: null }).where(inArray(hostedAppDevices.id, deviceIds));
}
