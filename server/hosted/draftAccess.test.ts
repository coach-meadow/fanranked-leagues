import { test } from "node:test";
import assert from "node:assert/strict";
import { canBypassDraftRoomGate, adminSpectatorMembership, draftAdminContext, withDraftAdmin, isDraftAdmin, draftTicketClaim, streamMembership } from "./draftAccess";
import { withViewAs } from "./viewAs";
import { mintDraftTicket, verifyDraftTicket } from "./liveToken";

process.env.ADMIN_EMAILS = "boss@fanranked.test";
const env = { TOKEN_ENCRYPTION_KEY: "draft-access-test" } as NodeJS.ProcessEnv;
const league = { id: "L1", commissionerUserId: "commish", settings: { commissioners: { co: ["co1"] } } };
const base = { league, isMember: false, isCommissioner: false, mine: null, owned: [] as unknown[] };

test("adminSpectatorMembership: only an admin outside the league, with no team and no powers", () => {
  assert.equal(adminSpectatorMembership(base, "u2"), null);
  assert.equal(withDraftAdmin("admin-1", () => adminSpectatorMembership({ ...base, isMember: true }, "admin-1")), null, "a member keeps their seat");
  const m = withDraftAdmin("admin-1", () => adminSpectatorMembership({ ...base, mine: { id: "x" }, owned: [{ id: "x" }] }, "admin-1"));
  assert.deepEqual({ isMember: m?.isMember, isCommissioner: m?.isCommissioner, mine: m?.mine, owned: m?.owned, adminView: m?.adminView },
    { isMember: true, isCommissioner: false, mine: null, owned: [], adminView: "spectator" });
});

test("draftAdminContext: marks a verified admin only", async () => {
  const mw = draftAdminContext({ resolveUser: async (req) => req.who });
  const seen = async (who: any) => { let out = false; await mw({ who }, {}, () => { out = isDraftAdmin(who?.id); }); return out; };
  assert.equal(await seen({ id: "admin-1", email: "boss@fanranked.test" }), true);
  assert.equal(await seen({ id: "u2", email: "u2@example.test" }), false);
  assert.equal(await seen(null), false);
});

test("draft tickets: the admin claim is signed and survives verification; a tampered claim fails", () => {
  assert.equal(draftTicketClaim({ adminView: "spectator" }), "admin");
  assert.equal(draftTicketClaim({ viewAs: { mode: "commissioner" } }), "commissioner");
  assert.equal(draftTicketClaim({ viewAs: { mode: "manager", franchiseId: "f-9" } }), "f-9");
  assert.equal(draftTicketClaim({ adminView: null }), null);
  const now = Date.now();
  const t = mintDraftTicket("admin-1", "d-1", now, env, "admin").ticket;
  assert.deepEqual(verifyDraftTicket(t, "d-1", now, env), { userId: "admin-1", va: "admin" });
  assert.deepEqual(verifyDraftTicket(mintDraftTicket("u2", "d-1", now, env).ticket, "d-1", now, env), { userId: "u2" });
  const [, payload, sig] = t.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url").toString()), u: "u3" })).toString("base64url");
  assert.equal(verifyDraftTicket(`frl1.${forged}.${sig}`, "d-1", now, env), null);
});

test("streamMembership: a claim runs the check as the admin; no claim, as anyone", async () => {
  const load = async (_d: string, uid: string) => isDraftAdmin(uid);
  assert.equal(await streamMembership(load)("d", "admin-1", { va: "admin" }), true);
  assert.equal(await streamMembership(load)("d", "admin-1"), false);
});
