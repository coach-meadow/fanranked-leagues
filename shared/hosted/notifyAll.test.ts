/**
 * My Team A: the All Notifications switch and the switch lists each member sees. "one button at the
 * top that can turn all of them on or all of them off".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_EMAIL, DEFAULT_PUSH, NOTIFY_TIPS, NOTIFY_TOP_KEYS, alertRowsFor, allNotificationsPatch, allNotificationsState,
  defaultPrefsFor, emailRowsFor, notifySwitchesFor, resolvedPrefs, switchOn,
} from "./notifyDefaults";

const KINDS = [null, "dynasty", "playoff_draft", "long_ball", "one_and_done", "fb_playoff_draft"];

test("All Notifications: on only when every switch is on; flipping turns every switch on, or every switch off", () => {
  for (const kind of KINDS) {
    for (const commissioner of [false, true]) {
      const who = { commissioner };
      const start = defaultPrefsFor(kind);
      const before = allNotificationsState(kind, start, who);
      // Email starts mostly off, so All Notifications starts off.
      assert.equal(before.allOn, false, `${kind}`);
      assert.equal(before.total, notifySwitchesFor(kind, who).length);
      assert.equal(before.label, `${before.on} of ${before.total} On`);
      assert.equal(before.lists.alerts.total + before.lists.email.total + before.lists.push.total, before.total);
      // Off while any is off: the flip turns every switch on, in one save.
      const onPatch = allNotificationsPatch(kind, true, who);
      const allOn = resolvedPrefs(kind, { ...start, ...onPatch, push: { ...start.push, ...onPatch.push }, email: { ...start.email, ...onPatch.email } } as any);
      const s1 = allNotificationsState(kind, allOn, who);
      assert.equal(s1.allOn, true);
      assert.equal(s1.on, s1.total);
      // On: the flip turns every switch off; quiet hours are not touched.
      const offPatch = allNotificationsPatch(kind, false, who);
      assert.ok(!("quietFrom" in offPatch.push) && !("quietTo" in offPatch.push));
      const allOff = resolvedPrefs(kind, { ...allOn, ...offPatch, push: { ...allOn.push, quietFrom: "22:00", ...offPatch.push }, email: { ...allOn.email, ...offPatch.email } } as any);
      const s2 = allNotificationsState(kind, allOff, who);
      assert.equal(s2.on, 0);
      assert.equal(s2.allOn, false);
      assert.equal(allOff.push.quietFrom, "22:00");
      for (const s of notifySwitchesFor(kind, who)) assert.equal(switchOn(allOff, s), false, `${kind} ${s.list}:${s.key}`);
    }
  }
});

test("switchOn reads each list the way its sender does: email only when true, push and the top list unless false", () => {
  const p = resolvedPrefs("playoff_draft", { email: { trades: undefined as any }, push: {} as any, trades: undefined as any } as any);
  assert.equal(switchOn(p, { list: "email", key: "trades" }), false);
  assert.equal(switchOn(p, { list: "alerts", key: "trades" }), true);
  assert.equal(switchOn(p, { list: "push", key: "trades" }), true);
  assert.equal(switchOn(p, { list: "email", key: "commish" }), true, "Commissioner Messages email starts on");
});

test("My Team reads the prefs the senders read: a member who turned the old League Email switch off keeps the draft reminder off", () => {
  const p = resolvedPrefs("dynasty", { leagueEmail: false } as any);
  assert.equal(p.draftReminder, false);
  assert.equal(switchOn(p, { list: "alerts", key: "draftReminder" }), false);
  assert.equal(allNotificationsState("dynasty", p).allOn, false);
  assert.equal(resolvedPrefs("dynasty", { leagueEmail: false, draftReminder: true } as any).draftReminder, true);
});
