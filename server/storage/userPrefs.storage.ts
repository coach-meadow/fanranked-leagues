/**
 * user_prefs storage: one row per user. Two independent facts live on it:
 * - `trade_defaults`: the trade calculator's saved valuation model, keyed by calculator.
 * - `setup_draft` (migrations/0103, applied Oct 7 2026): the signed-in commissioner's
 *   unfinished Start a League setup, `{ state, savedAt }`, so it follows them across
 *   devices. NULL when there is none, or `{ clearedAt }` once a setup was finished or
 *   cleared (W126).
 *
 * Callers (server/routes/userProfile.routes.ts) handle a missing table themselves.
 */
import { db } from "../db";
import { userPrefs } from "@shared/schema";
import { eq, sql } from "drizzle-orm";

// ── Trade calculator defaults ──

export async function getTradeDefaults(userId: string): Promise<unknown | null> {
  const [row] = await db
    .select({ tradeDefaults: userPrefs.tradeDefaults })
    .from(userPrefs)
    .where(eq(userPrefs.userId, userId));
  return row?.tradeDefaults ?? null;
}

/** Merges one calculator's model into the saved defaults; other calculators' saved models survive. */
export async function mergeTradeDefaults(userId: string, patch: Record<string, unknown>): Promise<void> {
  await db
    .insert(userPrefs)
    .values({ userId, tradeDefaults: patch, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: userPrefs.userId,
      set: {
        tradeDefaults: sql`${userPrefs.tradeDefaults} || ${JSON.stringify(patch)}::jsonb`,
        updatedAt: new Date(),
      },
    });
}

// ── Start a League setup draft ──

/** The saved setup as the wizard sent it: its state (WizardState, v 1) and when it was saved (epoch ms). */
export interface SetupDraft { state: Record<string, unknown>; savedAt: number }
/** What the column holds: a saved setup, or the clear marker a finished or cleared setup leaves (epoch ms, W126). */
export type SetupDraftSlot = SetupDraft | { clearedAt: number };

const asDraft = (v: unknown): SetupDraftSlot | null => (v && typeof v === "object" ? (v as SetupDraftSlot) : null);

export async function getSetupDraft(userId: string): Promise<SetupDraftSlot | null> {
  const [row] = await db
    .select({ setupDraft: userPrefs.setupDraft })
    .from(userPrefs)
    .where(eq(userPrefs.userId, userId));
  return asDraft(row?.setupDraft);
}

/**
 * Stores the setup unless the stored one is newer: a slow save from another device
 * (or a retried request) never overwrites a later one, and a save older than the clear
 * marker is refused, so the marker comes back. One statement, so two devices racing
 * cannot both win. Returns whichever copy is stored afterwards and whether it is the
 * one passed in.
 */
export async function putSetupDraft(userId: string, draft: SetupDraft): Promise<{ saved: boolean; draft: SetupDraftSlot | null }> {
  const written = await db
    .insert(userPrefs)
    .values({ userId, setupDraft: draft, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: userPrefs.userId,
      set: { setupDraft: sql`excluded.setup_draft`, updatedAt: new Date() },
      setWhere: sql`${userPrefs.setupDraft} is null
        or coalesce((${userPrefs.setupDraft}->>'savedAt')::float8, (${userPrefs.setupDraft}->>'clearedAt')::float8, 0) <= (excluded.setup_draft->>'savedAt')::float8`,
    })
    .returning({ setupDraft: userPrefs.setupDraft });
  if (written.length) return { saved: true, draft: asDraft(written[0].setupDraft) };
  return { saved: false, draft: await getSetupDraft(userId) };
}

/**
 * Leaves the clear marker `{ clearedAt }` in place of the saved setup (W126). An upsert, so a
 * user who never saved still gets the marker and another device's older copy is not taken.
 */
export async function clearSetupDraft(userId: string, clearedAt: number): Promise<void> {
  await db
    .insert(userPrefs)
    .values({ userId, setupDraft: { clearedAt }, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: userPrefs.userId,
      set: { setupDraft: { clearedAt }, updatedAt: new Date() },
    });
}
