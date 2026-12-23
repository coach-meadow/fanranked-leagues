/**
 * user_prefs.app_prefs (migration 0132): the app's account-wide preferences (shared/account/appPreferences.ts). This
 * module is the column's only reader and writer.
 *
 Until then `readAppPreferences` answers the defaults and `saveAppPreferences` throws
 * AppPreferencesUnavailable (the route answers 503 not_ready). Takes its database as an argument, so the push sender
 * can read it on the database it was handed.
 */
import { sql } from "drizzle-orm";
import { columnExists } from "../hosted/schemaProbe";
import type { HostedDb } from "../hosted/core/db";
import { appPreferencesOf, cleanAppPreferencesPatch, type AppPreferences, type AppPreferencesPatch } from "@shared/account/appPreferences";

/** The column is not there yet (migration 0132 unapplied). */
export class AppPreferencesUnavailable extends Error {
  constructor() {
    super("Preferences are not available yet. Try again soon.");
    this.name = "AppPreferencesUnavailable";
  }
}

const rowsOf = (r: any): any[] => r?.rows ?? r ?? [];

/** 0132 is applied. Probed once a minute until it is, then cached (schemaProbe). */
export const appPreferencesReady = (db: HostedDb) => columnExists(db, "user_prefs", "app_prefs");

/** The member's preferences over the defaults; the defaults when they saved none or 0132 is unapplied. */
export async function readAppPreferences(db: HostedDb, userId: string): Promise<AppPreferences> {
  if (!(await appPreferencesReady(db))) return appPreferencesOf(null);
  const r = await (db as any).execute(sql`select app_prefs from user_prefs where user_id = ${userId}`);
  return appPreferencesOf(rowsOf(r)[0]?.app_prefs ?? null);
}

/**
 * Merge a change into what is saved and answer the result. One statement, keyed on the user, so two phones saving at
 * once each keep their own switch: the groups merge key by key in sql, never a read-modify-write. A change that names
 * no known switch writes nothing. Throws AppPreferencesUnavailable while 0132 is unapplied.
 */
export async function saveAppPreferences(db: HostedDb, userId: string, patch: AppPreferencesPatch): Promise<AppPreferences> {
  if (!(await appPreferencesReady(db))) throw new AppPreferencesUnavailable();
  const change = cleanAppPreferencesPatch(patch);
  if (!change) return readAppPreferences(db, userId);
  const json = JSON.stringify(change);
  const r = await (db as any).execute(sql`
    insert into user_prefs (user_id, app_prefs, updated_at) values (${userId}, ${json}::jsonb, now())
    on conflict (user_id) do update set
      app_prefs = coalesce(user_prefs.app_prefs, '{}'::jsonb) || jsonb_build_object(
        'alerts', coalesce(user_prefs.app_prefs->'alerts', '{}'::jsonb) || coalesce(excluded.app_prefs->'alerts', '{}'::jsonb),
        'display', coalesce(user_prefs.app_prefs->'display', '{}'::jsonb) || coalesce(excluded.app_prefs->'display', '{}'::jsonb)),
      updated_at = now()
    returning app_prefs`);
  return appPreferencesOf(rowsOf(r)[0]?.app_prefs ?? null);
}
