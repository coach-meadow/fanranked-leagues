/**
 * The app's account-wide preferences (GET and PATCH /api/app/v1/me/preferences): switches that follow the account
 * across every league and every phone, apart from the per-league alerts (shared/hosted/notifyDefaults.ts).
 *
 * `alerts` are master switches for phone pushes: one turned off stops that kind of push in every league, whatever the
 * league's own switches say (which types each one holds back: server/hosted/fun/notifyPrefs.ts `accountAlertOf`). The
 * inbox, email, web push and Discord do not read them. `display` holds how the app draws things; the server only keeps it.
 *
 * Stored in user_prefs.app_prefs (migration 0132) as only the switches the member set, so a key added later, or a
 * default changed, reaches everyone who never touched it. Pure: the reads and writes are server/storage/appPrefs.storage.ts.
 */

export const APP_ALERT_KEYS = ["lineup", "trades", "waivers", "draft", "chat"] as const;
export type AppAlertKey = (typeof APP_ALERT_KEYS)[number];

export const APP_DISPLAY_KEYS = ["scorebug"] as const;
export type AppDisplayKey = (typeof APP_DISPLAY_KEYS)[number];

export interface AppPreferences {
  alerts: Record<AppAlertKey, boolean>;
  display: Record<AppDisplayKey, boolean>;
}

/** What a member who saved nothing gets: every alert on, the scorebug shown. */
export const DEFAULT_APP_PREFERENCES: AppPreferences = {
  alerts: { lineup: true, trades: true, waivers: true, draft: true, chat: true },
  display: { scorebug: true },
};

/** A change: only the switches named move. */
export interface AppPreferencesPatch {
  alerts?: Partial<Record<AppAlertKey, boolean>>;
  display?: Partial<Record<AppDisplayKey, boolean>>;
}

/** The booleans `src` holds under the known keys; anything else is left out. */
function pick<K extends string>(keys: readonly K[], src: unknown): Partial<Record<K, boolean>> {
  const out: Partial<Record<K, boolean>> = {};
  if (!src || typeof src !== "object") return out;
  for (const k of keys) {
    const v = (src as Record<string, unknown>)[k];
    if (typeof v === "boolean") out[k] = v;
  }
  return out;
}

/** The saved switches (the column's JSON, or null) over the defaults. A stray key or a non-boolean falls back. */
export function appPreferencesOf(saved: unknown): AppPreferences {
  const s = (saved && typeof saved === "object" ? saved : {}) as { alerts?: unknown; display?: unknown };
  return {
    alerts: { ...DEFAULT_APP_PREFERENCES.alerts, ...pick(APP_ALERT_KEYS, s.alerts) },
    display: { ...DEFAULT_APP_PREFERENCES.display, ...pick(APP_DISPLAY_KEYS, s.display) },
  };
}

/** The part of a change worth writing: known keys with boolean values, and only the groups that name one. Null when nothing. */
export function cleanAppPreferencesPatch(patch: AppPreferencesPatch): { alerts?: Partial<Record<AppAlertKey, boolean>>; display?: Partial<Record<AppDisplayKey, boolean>> } | null {
  const alerts = pick(APP_ALERT_KEYS, patch.alerts);
  const display = pick(APP_DISPLAY_KEYS, patch.display);
  const out: { alerts?: typeof alerts; display?: typeof display } = {};
  if (Object.keys(alerts).length) out.alerts = alerts;
  if (Object.keys(display).length) out.display = display;
  return out.alerts || out.display ? out : null;
}
