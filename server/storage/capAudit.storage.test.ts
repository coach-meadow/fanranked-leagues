import { test } from "node:test";
import assert from "node:assert/strict";
import { isCapAuditAction } from "@shared/schema";
import {
  recordCapAudit,
  listCapAudit,
  isUndefinedCapAuditTable,
  resetCapAuditWarn,
  type CapAuditDb,
} from "./capAudit.storage";

test("action validator", () => {
  assert.equal(isCapAuditAction("member_keepers_marked"), true);
  assert.equal(isCapAuditAction("keepers_locked"), true);
  assert.equal(isCapAuditAction("made_up"), false);
});

test("isUndefinedCapAuditTable: code and message forms", () => {
  assert.equal(isUndefinedCapAuditTable({ code: "42P01" }), true);
  assert.equal(isUndefinedCapAuditTable(new Error('relation "league_cap_audit" does not exist')), true);
  assert.equal(isUndefinedCapAuditTable(new Error('relation "league_members" does not exist')), false);
  assert.equal(isUndefinedCapAuditTable({ code: "23505" }), false);
});

function rejectingDb(err: unknown): CapAuditDb {
  const chain: any = new Proxy(function () {}, {
    get(_t, prop) {
      if (prop === "then") return (resolve: any, reject: any) => Promise.reject(err).then(resolve, reject);
      return () => chain;
    },
    apply() { return chain; },
  });
  return { insert: () => chain, select: () => chain } as unknown as CapAuditDb;
}

test("before migration 0055: writes skip silently (log once), reads read empty", async () => {
  resetCapAuditWarn();
  const origWarn = console.warn;
  const warnings: string[] = [];
  console.warn = (msg: string) => { warnings.push(String(msg)); };
  try {
    const db = rejectingDb(Object.assign(new Error('relation "league_cap_audit" does not exist'), { code: "42P01" }));
    assert.equal(await recordCapAudit({ connectionId: "c1", action: "keepers_marked" }, db), false);
    assert.equal(await recordCapAudit({ connectionId: "c1", action: "settings_saved" }, db), false);
    assert.deepEqual(await listCapAudit("c1", 50, db), []);
    assert.equal(warnings.filter((w) => w.includes("[cap-audit]")).length, 1);
  } finally {
    console.warn = origWarn;
  }
});

test("recordCapAudit NEVER throws on other errors; listCapAudit does throw them", async () => {
  const origError = console.error;
  const errors: string[] = [];
  console.error = (msg: string) => { errors.push(String(msg)); };
  try {
    const db = rejectingDb(Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" }));
    assert.equal(await recordCapAudit({ connectionId: "c1", action: "contract_cut", actorUserId: "u1", teamId: "5" }, db), false);
    assert.equal(errors.filter((e) => e.includes("[cap-audit]")).length, 1);
    await assert.rejects(() => listCapAudit("c1", 50, db), /connection refused/);
  } finally {
    console.error = origError;
  }
});
