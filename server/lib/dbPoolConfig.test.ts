import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dbPoolBudgetFromEnv,
  isTransientDbError,
  createTickFailureLogger,
  DEFAULT_POOL_MAX,
  DEFAULT_LOCK_POOL_MAX,
} from "./dbPoolConfig";

const SUPAVISOR_SESSION_CAP = 15;

test("default budget: two overlapping instances fit under the Supavisor cap", () => {
  const b = dbPoolBudgetFromEnv({});
  assert.deepEqual(b.main, { max: 6, min: 1, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000, statementTimeoutMillis: 120_000, queryTimeoutMillis: 125_000 });
  assert.equal(b.warm, 2);
  assert.equal(b.lockMax, 1);
  // The job-lock client is checked out of the main pool, so it is inside main.max.
  const perInstance = b.main.max + b.lockMax;
  assert.equal(perInstance, DEFAULT_POOL_MAX + DEFAULT_LOCK_POOL_MAX);
  assert.ok(2 * perInstance < SUPAVISOR_SESSION_CAP, `2 x ${perInstance} must stay under ${SUPAVISOR_SESSION_CAP}`);
});

test("env overrides are read and clamped", () => {
  const b = dbPoolBudgetFromEnv({ DB_POOL_MAX: "12", DB_POOL_MIN: "3", DB_POOL_IDLE_MS: "60000", DB_POOL_WARM: "4", DB_LOCK_POOL_MAX: "2" });
  assert.deepEqual(b.main, { max: 12, min: 3, idleTimeoutMillis: 60_000, connectionTimeoutMillis: 10_000, statementTimeoutMillis: 120_000, queryTimeoutMillis: 125_000 });
  assert.equal(b.warm, 4);
  assert.equal(b.lockMax, 2);

  const c = dbPoolBudgetFromEnv({ DB_POOL_MAX: "0", DB_POOL_MIN: "50", DB_POOL_WARM: "9", DB_LOCK_POOL_MAX: "0", DB_POOL_IDLE_MS: "5" });
  assert.equal(c.main.max, 2); // floor of 2
  assert.equal(c.main.min, 2); // never above max
  assert.equal(c.warm, 1); // leaves one slot free
  assert.equal(c.lockMax, 1);
  assert.equal(c.main.idleTimeoutMillis, 1_000);

  const d = dbPoolBudgetFromEnv({ DB_POOL_MAX: "lots", DB_POOL_MIN: "" });
  assert.equal(d.main.max, 6);
  assert.equal(d.main.min, 1);
});

test("isTransientDbError: pooler-full and dropped connections, not query bugs", () => {
  assert.equal(isTransientDbError(new Error("(EMAXCONNSESSION) max clients reached in session mode - max clients are limited to pool_size: 15")), true);
  assert.equal(isTransientDbError(Object.assign(new Error("sorry, too many clients already"), { code: "53300" })), true);
  assert.equal(isTransientDbError(new Error("Connection terminated unexpectedly")), true);
  // drizzle wraps the driver error and keeps it on .cause
  assert.equal(isTransientDbError(Object.assign(new Error("Failed query: select 1"), { cause: new Error("(EMAXCONNSESSION) max clients reached") })), true);
  assert.equal(isTransientDbError(new Error('relation "hosted_drafts" does not exist')), false);
  assert.equal(isTransientDbError(Object.assign(new Error("duplicate key"), { code: "23505" })), false);
  assert.equal(isTransientDbError(null), false);
});

test("tick failure logger: one warning per label per quiet window for transient errors; others always logged", () => {
  let t = 0;
  const warns: string[] = [];
  const errors: string[] = [];
  const logFailure = createTickFailureLogger({ quietMs: 60_000, now: () => t, warn: (m) => warns.push(String(m)), error: (m) => errors.push(String(m)) });
  const full = new Error("(EMAXCONNSESSION) max clients reached in session mode");

  assert.equal(logFailure("[hosted-stats]", full), true);
  t = 5_000;
  assert.equal(logFailure("[hosted-stats]", full), true);
  assert.equal(warns.length, 1);
  assert.match(warns[0], /\[hosted-stats\] tick failed: database busy/);
  logFailure("[hosted-fun]", full, "step draft reminders failed");
  assert.equal(warns.length, 2);
  t = 61_000;
  logFailure("[hosted-stats]", full);
  assert.equal(warns.length, 3);

  assert.equal(logFailure("[hosted-stats]", new Error("bad column")), false);
  assert.equal(logFailure("[hosted-stats]", new Error("bad column")), false);
  assert.equal(errors.length, 2);
});
