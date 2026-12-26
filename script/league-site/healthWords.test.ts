import { test } from "node:test";
import assert from "node:assert/strict";
import { statusRows, usageText, whenText } from "../../league-site/client/admin/healthWords";
import { addressProblem, type SiteHealth } from "../../shared/hosted/siteHealth";

const MB = 1024 * 1024;

test("an amount reads in its limit's unit, and alone where no limit is known", () => {
  assert.equal(usageText({ used: 84 * MB, limit: 500 * MB }), "84 of 500 MB");
  assert.equal(usageText({ used: 1.2 * 1024 * MB, limit: null }), "1.2 GB");
  assert.equal(usageText({ used: 512 * MB, limit: 8 * 1024 * MB }), "0.5 of 8 GB");
  assert.equal(usageText({ used: 2_000, limit: null }), "0.1 MB");
  assert.equal(usageText({ used: 0, limit: null }), "0 MB");
});

test("a time today reads as a time, any other as a date", () => {
  const now = new Date(2026, 11, 22, 15, 0);
  assert.equal(whenText(new Date(2026, 11, 22, 1, 30).toISOString(), "Never", now), "Today, 1:30 AM");
  assert.equal(whenText(new Date(2026, 11, 20, 23, 0).toISOString(), "Never", now), "Dec 20, 2026");
  assert.equal(whenText(null, "Never", now), "Never");
});

test("the status rows say what is wrong and never call an unread feed working", () => {
  const h = {
    database: { up: true, size: { used: 1, limit: null } }, memory: { used: 1, limit: null }, traffic: { used: 1, limit: null, month: "2026-12" },
    stats: { lastGoodAt: null, problem: null }, players: { loadedAt: null, count: 0 }, wakeUp: { on: false, reason: "No scheduler.", calls: null },
    backup: { lastAt: null, due: true }, version: { number: "1.0.0", commit: null, newer: null, updateEmail: null, sourceUrl: null }, dailyCount: true, failedJobs: [],
    address: { url: "https://league.example", problem: null },
  } satisfies SiteHealth;
  const read = (x: SiteHealth, problem: string | null = null) => Object.fromEntries(statusRows(x, { problem }).map((r) => [r.label, [r.value, r.note ?? null]]));
  assert.deepEqual(read(h).Stats, ["Not Read Yet", null]);
  assert.deepEqual(read(h).Backups, ["None yet", null]);
  assert.deepEqual(read(h)["Wake-Up Calls"], ["Off", "No scheduler."]);
  assert.deepEqual(read(h, "Fantasy Baseball Leagues did not answer.")["Player Values"], ["Not Working", "Fantasy Baseball Leagues did not answer."]);
  assert.deepEqual(read({ ...h, stats: { lastGoodAt: "2026-12-22T00:00:00Z", problem: "MLB timed out" } }).Stats, ["Not Working", "MLB timed out"]);
  assert.deepEqual(read(h)["Site Address"], ["https://league.example", null]);
  assert.deepEqual(read({ ...h, address: { url: "http://localhost:8080", problem: "Fix it." } })["Site Address"], ["http://localhost:8080", "Fix it."]);
});

test("a site whose own address is this computer or a bare IP address is warned: members' links would not reach it", () => {
  for (const url of ["http://localhost:8080", "http://127.0.0.1:8080", "http://[::1]:8080", "http://app.localhost"]) assert.match(addressProblem(url) ?? "", /only on the computer/, url);
  for (const url of ["http://203.0.113.7:8080", "https://203.0.113.7", "http://[2001:db8::1]"]) assert.match(addressProblem(url) ?? "", /bare IP address/, url);
  for (const url of ["https://league.example", "https://elm.onrender.com", "https://10x.example.com"]) assert.equal(addressProblem(url), null, url);
});
