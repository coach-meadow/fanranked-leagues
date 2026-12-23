import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_APP_PREFERENCES, appPreferencesOf, cleanAppPreferencesPatch } from "./appPreferences";

test("saved switches sit over the defaults; a stray key or a non-boolean falls back", () => {
  assert.deepEqual(appPreferencesOf(null), DEFAULT_APP_PREFERENCES);
  assert.deepEqual(appPreferencesOf("junk"), DEFAULT_APP_PREFERENCES);
  assert.deepEqual(
    appPreferencesOf({ alerts: { trades: false, chat: "no", bombs: false }, display: { scorebug: false }, other: 1 }),
    { alerts: { ...DEFAULT_APP_PREFERENCES.alerts, trades: false }, display: { scorebug: false } },
  );
});

test("a change keeps only known keys with boolean values, and is null when it names none", () => {
  assert.equal(cleanAppPreferencesPatch({}), null);
  assert.equal(cleanAppPreferencesPatch({ alerts: { bombs: false } as any }), null);
  assert.deepEqual(cleanAppPreferencesPatch({ alerts: { draft: false, lineup: undefined } }), { alerts: { draft: false } });
  assert.deepEqual(cleanAppPreferencesPatch({ display: { scorebug: true } }), { display: { scorebug: true } });
});
