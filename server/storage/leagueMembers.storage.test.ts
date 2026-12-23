import { test } from "node:test";
import assert from "node:assert/strict";
import { inviteAvailability, roleAtLeast, isLeagueRole, isInviteRole } from "@shared/schema";
import {
  getMembership,
  listMembers,
  claimedTeamIds,
  upsertMember,
  createInvite,
  newInviteToken,
  isUndefinedMembersTable,
  resetMembersWarn,
  SharingNotEnabledError,
  copyMembersToConnection,
  type MembersDb,
} from "./leagueMembers.storage";

test("roles: rank order and validators", () => {
  assert.equal(roleAtLeast("commissioner", "member"), true);
  assert.equal(roleAtLeast("co_commissioner", "commissioner"), false);
  assert.equal(roleAtLeast("member", "member"), true);
  assert.equal(isLeagueRole("commissioner"), true);
  assert.equal(isLeagueRole("owner"), false);
  assert.equal(isInviteRole("commissioner"), false); // nobody becomes commissioner through a link
  assert.equal(isInviteRole("co_commissioner"), true);
});

test("inviteAvailability: revoked, expired, used up, live, missing", () => {
  const now = new Date("2026-08-18T20:00:00Z");
  const base = { expiresAt: null, revokedAt: null, maxUses: null, uses: 0 };
  assert.equal(inviteAvailability(base, now), null);
  assert.equal(inviteAvailability({ ...base, revokedAt: now }, now), "revoked");
  assert.equal(inviteAvailability({ ...base, expiresAt: new Date("2026-08-18T19:59:59Z") }, now), "expired");
  assert.equal(inviteAvailability({ ...base, expiresAt: new Date("2026-08-19T00:00:00Z") }, now), null);
  assert.equal(inviteAvailability({ ...base, maxUses: 2, uses: 2 }, now), "used_up");
  assert.equal(inviteAvailability({ ...base, maxUses: 2, uses: 1 }, now), null);
  assert.equal(inviteAvailability(null, now), "not_found");
  // revoked wins over expired wins over used up
  assert.equal(inviteAvailability({ expiresAt: new Date(0), revokedAt: now, maxUses: 1, uses: 1 }, now), "revoked");
});

test("newInviteToken: url-safe, long enough, unique", () => {
  const a = newInviteToken();
  const b = newInviteToken();
  assert.match(a, /^[A-Za-z0-9_-]{32}$/);
  assert.notEqual(a, b);
});

test("isUndefinedMembersTable: pg code and message forms", () => {
  assert.equal(isUndefinedMembersTable({ code: "42P01" }), true);
  assert.equal(isUndefinedMembersTable(new Error('relation "league_members" does not exist')), true);
  assert.equal(isUndefinedMembersTable(new Error('relation "league_invites" does not exist')), true);
  assert.equal(isUndefinedMembersTable(new Error('relation "league_connections" does not exist')), false);
  assert.equal(isUndefinedMembersTable({ code: "23505" }), false);
});

/** A db whose every query rejects with 42P01: the state before migration 0054. */
function missingTablesDb(): MembersDb {
  const err = Object.assign(new Error('relation "league_members" does not exist'), { code: "42P01" });
  const chain: any = new Proxy({}, {
    get: (_t, prop) => {
      if (prop === "then") return (resolve: any, reject: any) => Promise.reject(err).then(resolve, reject);
      return () => chain;
    },
  });
  return { select: () => chain, insert: () => chain, update: () => chain, delete: () => chain } as unknown as MembersDb;
}

test("before migration 0054: reads degrade to empty, writes throw SharingNotEnabledError", async () => {
  resetMembersWarn();
  const origWarn = console.warn;
  const warnings: string[] = [];
  console.warn = (msg: string) => { warnings.push(String(msg)); };
  try {
    const db = missingTablesDb();
    assert.equal(await getMembership("c1", "u1", db), undefined);
    assert.deepEqual(await listMembers("c1", db), []);
    const claimed = await claimedTeamIds({ id: "c1", providerTeamId: "7" }, db);
    assert.deepEqual([...claimed], ["7"]); // the owner's team is still known
    await assert.rejects(() => upsertMember({ connectionId: "c1", userId: "u2", role: "member" }, db), SharingNotEnabledError);
    await assert.rejects(() => createInvite({ connectionId: "c1", createdBy: "u1" }, db), SharingNotEnabledError);
    // logged once, not once per call
    assert.equal(warnings.filter((w) => w.includes("[league-members]")).length, 1);
  } finally {
    console.warn = origWarn;
  }
});

/** A db that rejects with something else: must propagate untouched. */
test("other db errors propagate", async () => {
  const err = Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" });
  const chain: any = new Proxy({}, {
    get: (_t, prop) => {
      if (prop === "then") return (resolve: any, reject: any) => Promise.reject(err).then(resolve, reject);
      return () => chain;
    },
  });
  const db = { select: () => chain, insert: () => chain, update: () => chain } as unknown as MembersDb;
  await assert.rejects(() => getMembership("c1", "u1", db), /connection refused/);
  await assert.rejects(() => upsertMember({ connectionId: "c1", userId: "u2", role: "member" }, db), /connection refused/);
});

/** A db that answers selects in order and records inserts, for the copy below. */
function scriptedDb(selects: unknown[][]): { db: MembersDb; inserted: Record<string, unknown>[] } {
  const inserted: Record<string, unknown>[] = [];
  const queue = [...selects];
  const db = {
    select: () => ({ from: () => ({ where: async () => queue.shift() ?? [] }) }),
    insert: () => ({ values: (v: Record<string, unknown>) => ({ onConflictDoNothing: async () => { inserted.push(v); } }) }),
  } as unknown as MembersDb;
  return { db, inserted };
}

test("copyMembersToConnection: copies last season's members, keeps seats and claims already in the next season", async () => {
  const there = [{ userId: "already", teamId: "t.9" }];
  const from = [
    { userId: "a", role: "member", teamId: "old.t.1", invitedBy: "owner", inviteId: "i1" },
    { userId: "already", role: "member", teamId: "old.t.2", invitedBy: null, inviteId: null },
    { userId: "b", role: "co_commissioner", teamId: "old.t.9", invitedBy: null, inviteId: null },
    { userId: "c", role: "member", teamId: null, invitedBy: null, inviteId: null },
  ];
  const { db, inserted } = scriptedDb([there, from]);
  const carry = (t: string | null) => (t ? t.replace("old.", "") : null);
  const copied = await copyMembersToConnection("from", "to", carry, db);
  assert.equal(copied, 3, "the member already seated there is skipped");
  assert.deepEqual(inserted.map((r) => [r.userId, r.teamId, r.role, r.leagueConnectionId]), [
    ["a", "t.1", "member", "to"],
    ["b", null, "co_commissioner", "to"],
    ["c", null, "member", "to"],
  ], "b's carried team t.9 is held there already: the claim drops, the seat stays");
});
