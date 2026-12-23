import { test } from "node:test";
import assert from "node:assert/strict";
import { isTitleCase } from "./titleCase";
import { WHATS_NEW, whatsNewFor, whatsNewKindOf, latestWhatsNewDate, settingsHref, IMPORT_PAST_SEASONS_HREF, FANTRAX_HELPER_STEP_HREF, TEAM_LOG_HREF, PICK_FIXES_HREF, type WhatsNewItem } from "./whatsNew";

const ids = (xs: WhatsNewItem[]) => xs.map((x) => x.id);

test("whatsNew: every item is well formed", () => {
  const seen = new Set<string>();
  for (const i of WHATS_NEW) {
    assert.ok(!seen.has(i.id), `duplicate id ${i.id}`); seen.add(i.id);
    assert.match(i.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(i.kinds.length > 0);
    assert.ok(!/[—–]/.test(i.title + i.body), `${i.id} has a dash`);
    // X06: contracts, re-signing and arbitration are retired; promise none of them.
    assert.ok(!/arbitration|contract|re-sign/i.test(i.title + i.body), `${i.id} promises a retired contract feature`);
    assert.ok(!/…|\.\.\./.test(i.body), `${i.id} has an ellipsis`);
    assert.ok(/[.!?]$/.test(i.body), `${i.id} body is a sentence`);
    assert.ok(isTitleCase(i.title), `${i.id}: "${i.title}" is not Title Case`);
  }
});

test("whatsNew: filters by league kind", () => {
  const redraft = ids(whatsNewFor({ leagueType: "redraft", backupsOn: true }));
  assert.ok(!redraft.includes("reserve-draft"));
  assert.ok(redraft.includes("median-game"));
  const dyn = ids(whatsNewFor({ leagueType: "dynasty", backupsOn: true }));
  assert.ok(dyn.includes("reserve-draft"));
  assert.equal(dyn.length, WHATS_NEW.length);
  assert.ok(ids(whatsNewFor({ leagueType: "keeper", backupsOn: true })).includes("reserve-draft"));
  assert.equal(whatsNewKindOf(null), "dynasty");
  assert.equal(whatsNewKindOf("playoff_draft"), "dynasty");
});

test("whatsNew: hides items dated on or before the last dismissal", () => {
  const items: WhatsNewItem[] = [
    { id: "a", date: "2026-09-20", title: "Old Thing", body: "Old.", settingsAnchor: "scoring", kinds: ["dynasty"] },
    { id: "b", date: "2026-09-26", title: "New Thing", body: "New.", settingsAnchor: "rosters", kinds: ["dynasty"] },
  ];
  assert.deepEqual(ids(whatsNewFor({ leagueType: "dynasty", items })), ["a", "b"]);
  assert.deepEqual(ids(whatsNewFor({ leagueType: "dynasty", items, dismissedAt: "2026-09-20" })), ["b"]);
  assert.deepEqual(ids(whatsNewFor({ leagueType: "dynasty", items, dismissedAt: latestWhatsNewDate(items) })), []);
  assert.equal(whatsNewFor({ leagueType: "dynasty", dismissedAt: latestWhatsNewDate() }).length, 0);
});

test("whatsNew: backups only once the server has them on", () => {
  assert.ok(!ids(whatsNewFor({ leagueType: "dynasty" })).includes("backups"));
  assert.ok(!ids(whatsNewFor({ leagueType: "dynasty", backupsOn: false })).includes("backups"));
  assert.ok(ids(whatsNewFor({ leagueType: "dynasty", backupsOn: true })).includes("backups"));
});

test("whatsNew: links open the settings group", () => {
  assert.equal(settingsHref("money"), "?tab=settings&settings=league&group=money");
});

test("whatsNew: a link can open one section of the group, and the history screens open Import Past Seasons (Oct 14 2026)", () => {
  assert.equal(settingsHref("offseason", "history"), "?tab=settings&settings=league&group=offseason&section=history");
  // History Tools: Import Past Seasons moved there from Offseason, beside the Team Log and the pick fixes.
  assert.equal(IMPORT_PAST_SEASONS_HREF, "?tab=settings&settings=league&group=history&section=history");
  // The Fantrax Helper runs on the League tab's import card, so its link is that card's step, not Settings.
  assert.equal(FANTRAX_HELPER_STEP_HREF, "?tab=league&step=fantrax-helper");
  assert.equal(TEAM_LOG_HREF, "?tab=settings&settings=league&group=history&section=teamLog");
  assert.equal(PICK_FIXES_HREF, "?tab=settings&settings=league&group=history&section=pickFixes");
});
