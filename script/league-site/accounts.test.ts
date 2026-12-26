/**
 * The league site's accounts, through its own routes on a new site's database (PGlite), with a stand-in for Supabase:
 * who may make an account, the one-time reset link, a member's own password change, and what only an admin may do.
 */
import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { TestPg } from "../../server/hosted/testDb";
import { drizzle } from "drizzle-orm/pglite";
import { buildNewDatabase } from "../../server/setup/newDatabase";
import * as schema from "../../shared/schema";

process.env.ADMIN_EMAILS = "owner@example.com";
process.env.PUBLIC_SITE_URL = "https://league.example";
process.env.SUPABASE_URL = "https://auth.example";
process.env.SUPABASE_ANON_KEY = "anon";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test";
for (const name of ["RESEND_API_KEY", "EMAIL_FROM"]) delete process.env[name];

const pg = new TestPg();
await buildNewDatabase({ exec: (q) => pg.exec(q), rows: async (q) => (await pg.query<Record<string, unknown>>(q)).rows });
const db = drizzle(pg, { schema });
const accounts = new Map<string, { id: string; email: string; password: string }>();
let changeFails = false;
const supabaseAdmin = { auth: { admin: {
  async createUser({ email, password }: { email: string; password: string }) {
    if ([...accounts.values()].some((a) => a.email === email)) return { data: { user: null }, error: { code: "email_exists" } };
    const user = { id: `u${accounts.size + 1}`, email, password };
    accounts.set(user.id, user);
    return { data: { user }, error: null };
  },
  async updateUserById(id: string, { password }: { password: string }) {
    if (changeFails) return { data: { user: null }, error: { code: "weak_password" } };
    const user = accounts.get(id)!;
    user.password = password;
    return { data: { user }, error: null };
  },
} } };
/** What Resend was asked to send. */
interface Mail { to: string[]; subject: string; text: string; html: string }
const mails: Mail[] = [];
mock.module("../../server/db.ts", { namedExports: { db } });
mock.module("../../server/auth/supabaseAdmin.ts", { namedExports: { supabaseAdmin } });
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url) === "https://api.resend.com/emails") { mails.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ id: "m" })); }
  if (!String(url).startsWith("https://auth.example/")) return realFetch(url, init);
  const { email, password } = JSON.parse(String(init?.body));
  const user = [...accounts.values()].find((a) => a.email === email && a.password === password);
  return new Response(JSON.stringify(user ? { user: { id: user.id } } : {}), { status: user ? 200 : 400 });
};

const { default: routes } = await import("../../league-site/server/accounts/routes");
const { ownerAccount } = await import("../../league-site/server/accounts/accounts");
const { inviteStands } = await import("../../league-site/server/accounts/invites");
const { createCoManagerInvite, revokeCoManagerInvite } = await import("../../server/hosted/coManagers");
const { loadMembership } = await import("../../server/hosted/membership");
const { makeHandoffLink, cancelHandoffLink } = await import("../../server/hosted/leagueHandoff");
const express = (await import("express")).default;
const app = express();
app.use(express.json(), (req, _res, next) => {
  const a = accounts.get(String(req.headers["x-user"]));
  if (a) req.user = { id: a.id, email: a.email } as typeof req.user;
  next();
}, routes);
const server: Server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(async () => { globalThis.fetch = realFetch; await new Promise((r) => server.close(r)); await pg.close(); });

async function ask(method: string, path: string, body?: unknown, user?: string) {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(user && { "x-user": user }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
const { hostedLeagues, hostedFranchises, users } = schema;
const OWNER = "u1", PAT = "u2";
accounts.set(OWNER, { id: OWNER, email: "owner@example.com", password: "owner pass" });
await db.insert(users).values({ id: OWNER, email: "owner@example.com", firstName: "Sam" });
const [league] = await db.insert(hostedLeagues).values({ name: "Elm Street", kind: "dynasty", leagueType: "dynasty", mode: "season", commissionerUserId: OWNER,
  teamCount: 2, seasonYear: 2027, inviteCode: "elmstreet1", state: "setup", settings: {} }).returning();
const [taken, open] = await db.insert(hostedFranchises).values([
  { leagueId: league.id, name: "Sams", userId: OWNER, claimToken: "claim-taken", draftPosition: 1 },
  { leagueId: league.id, name: "Open", userId: null, claimToken: "claim-open", draftPosition: 2 },
]).returning();
const JOIN = "/leagues/join/elmstreet1";
const pat = { name: "Pat Lee", email: "Pat@Example.com", password: "pats first" };

test("an account needs an invite that still stands", async () => {
  for (const invite of [undefined, "/leagues", "/leagues/join/nothere1", "/leagues/claim/claim-taken"]) {
    assert.equal((await ask("POST", "/api/site/sign-up", { ...pat, invite })).status, 403, String(invite));
  }
  assert.equal((await ask("POST", "/api/site/sign-up", { ...pat, email: "owner@example.com" })).status, 403, "says nothing about who has an account");
  assert.equal(accounts.size, 1);
  assert.equal((await ask("POST", "/api/site/sign-up", { ...pat, password: "short", invite: JOIN })).status, 400);
  assert.equal((await ask("POST", "/api/site/sign-up", { ...pat, invite: JOIN })).status, 200);
  assert.equal((await ask("POST", "/api/site/sign-up", { ...pat, invite: JOIN })).status, 409);
  assert.equal(accounts.get(PAT)?.email, "pat@example.com");
});

test("each kind of invite stands only while it would seat someone", async () => {
  assert.equal(await inviteStands(db, "/leagues/claim/claim-open"), true);
  const m = (await loadMembership(db, league.id, OWNER))!;
  const { path } = await createCoManagerInvite(db, m, taken.id, OWNER);
  assert.equal(await inviteStands(db, path), true);
  await revokeCoManagerInvite(db, m, taken.id, OWNER);
  assert.equal(await inviteStands(db, path), false, "a link turned off");

  const actor = { id: OWNER, email: "owner@example.com" };
  const handoff = (await makeHandoffLink(db, league, actor)).path;
  assert.equal(await inviteStands(db, handoff), true);
  await cancelHandoffLink(db, league, actor);
  assert.equal(await inviteStands(db, handoff), false, "a hand-off taken back");

  assert.equal(await inviteStands(db, JOIN), true);
  await pg.query("update hosted_franchises set user_id = $1 where id = $2", [PAT, open.id]);
  assert.equal(await inviteStands(db, JOIN), false, "a full league");
});

test("only a site admin lists members and makes reset links", async () => {
  for (const [user, status] of [[undefined, 401], [PAT, 403]] as const) {
    assert.equal((await ask("GET", "/api/admin/members", undefined, user)).status, status);
    assert.equal((await ask("POST", `/api/admin/members/${OWNER}/reset-link`, {}, user)).status, status);
  }
  const { body } = await ask("GET", "/api/admin/members", undefined, OWNER);
  assert.deepEqual(body, [
    { id: PAT, name: "Pat Lee", email: "pat@example.com", admin: false, canReset: true, teams: [{ league: "Elm Street", team: "Open" }] },
    { id: OWNER, name: "Sam", email: "owner@example.com", admin: true, canReset: true, teams: [{ league: "Elm Street", team: "Sams" }] },
  ]);
  assert.equal((await ask("POST", "/api/admin/members/nobody/reset-link", {}, OWNER)).status, 404);
});

const newLink = async () => {
  const { body } = await ask("POST", `/api/admin/members/${PAT}/reset-link`, {}, OWNER);
  assert.match(body.url, /^https:\/\/league\.example\/reset\/[\w-]{32}$/);
  return body.url.split("/").pop() as string;
};
const spend = (token: string, password: string) => ask("POST", `/api/site/reset/${token}`, { password });

test("a reset link works once, and only the newest one", async () => {
  const older = await newLink();
  const token = await newLink();
  assert.equal((await spend(older, "from the old one")).status, 404);
  const { rows } = await pg.query<{ token_hash: string }>("select token_hash from league_site_reset_links");
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].token_hash, token, "the link itself is not kept");
  assert.deepEqual((await ask("GET", `/api/site/reset/${token}`)).body, { email: "pat@example.com" });

  assert.equal((await spend(token, "short")).status, 400);
  changeFails = true;
  assert.equal((await spend(token, "refused by supabase")).status, 400);
  changeFails = false;
  assert.deepEqual(await spend(token, "pats second"), { status: 200, body: { email: "pat@example.com" } }, "a change that failed left the link good");
  assert.equal(accounts.get(PAT)?.password, "pats second");
  assert.equal((await spend(token, "pats third")).status, 404);
  assert.equal((await ask("GET", `/api/site/reset/${token}`)).status, 404);
});

test("a reset link ends after a day", async () => {
  const token = await newLink();
  const { rows } = await pg.query<{ h: string }>("select extract(epoch from expires_at - now()) / 3600 as h from league_site_reset_links");
  assert.equal(Math.round(Number(rows[0].h)), 24);
  await pg.query("update league_site_reset_links set expires_at = now() - interval '1 second'");
  assert.equal((await spend(token, "too late now")).status, 404);
});

test("an owner resets their own password and any member's, never another owner's", async () => {
  process.env.ADMIN_EMAILS = "owner@example.com,pat@example.com";
  try {
    const refused = await ask("POST", `/api/admin/members/${PAT}/reset-link`, {}, OWNER);
    assert.equal(refused.status, 403);
    assert.match(refused.body.error, /only they can reset/);
    assert.equal((await ask("POST", `/api/admin/members/${OWNER}/reset-link`, {}, OWNER)).status, 200);
    const { body } = await ask("GET", "/api/admin/members", undefined, OWNER);
    assert.deepEqual(body.map((m: { id: string; canReset: boolean }) => [m.id, m.canReset]), [[PAT, false], [OWNER, true]]);
  } finally { process.env.ADMIN_EMAILS = "owner@example.com"; }
});

const forgot = async (email: unknown) => {
  const r = await ask("POST", "/api/site/forgot", { email });
  // The email goes out behind the answer.
  await new Promise((done) => setTimeout(done, 60));
  return r;
};
const emailed = (m: Mail) => /https:\/\/league\.example\/reset\/([\w-]{32})\n/.exec(m.text)![1];

test("a forgotten password: no email sent where the site has none", async () => {
  assert.equal((await forgot("pat@example.com")).status, 409);
  assert.equal(mails.length, 0);
});

test("a forgotten password by email: the same answer for anyone, a link for one hour, and a stranger's asking ends nobody's link", async () => {
  Object.assign(process.env, { EMAIL_FROM: '"Elm" <league@elm.example>' });
  const { env } = await import("../../server/config");
  Object.assign(env, { RESEND_API_KEY: "re_1", EMAIL_FROM: process.env.EMAIL_FROM });
  process.env.RESEND_API_KEY = "re_1";
  const fromAdmin = await newLink();
  const none = await forgot("nobody@example.com");
  assert.equal(mails.length, 0);
  assert.deepEqual(await forgot(" PAT@example.com "), none);
  assert.deepEqual(mails.map((m) => m.to), [["pat@example.com"]]);
  assert.equal((await ask("GET", `/api/site/reset/${fromAdmin}`)).status, 200, "the admin's link still works");
  await forgot("pat@example.com");
  await forgot("pat@example.com");
  assert.deepEqual(await forgot("pat@example.com"), none, "a fourth in the hour is answered the same");
  assert.equal(mails.length, 3, "and not sent");
  const { rows } = await pg.query<{ h: number }>("select round(extract(epoch from expires_at - now()) / 3600)::int as h from league_site_reset_links where user_id = $1 order by 1", [PAT]);
  assert.deepEqual(rows.map((r) => r.h), [1, 1, 1, 24]);

  assert.equal((await spend(emailed(mails[1]), "pats second")).status, 200);
  for (const token of [fromAdmin, emailed(mails[0]), emailed(mails[2])]) assert.equal((await ask("GET", `/api/site/reset/${token}`)).status, 404, "using one ends the rest");
  assert.equal((await forgot({ $ne: 1 })).status, 200);
});

test("a member changes their own password by giving the one they have, and other sessions end", async () => {
  await pg.exec(`create schema auth; create table auth.sessions (id text, user_id text); insert into auth.sessions values ('here', '${PAT}'), ('phone', '${PAT}'), ('owner', '${OWNER}')`);
  const change = (body: unknown, user?: string) => ask("POST", "/api/site/password", body, user);
  assert.equal((await change({ current: "pats second", password: "pats fourth" })).status, 401);
  assert.equal((await change({ current: "a guess", password: "pats fourth" }, PAT)).status, 403);
  assert.equal(accounts.get(PAT)?.password, "pats second");
  const jwt = `x.${Buffer.from(JSON.stringify({ session_id: "here" })).toString("base64url")}.x`;
  const r = await fetch(`${base}/api/site/password`, { method: "POST", headers: { "Content-Type": "application/json", "x-user": PAT, authorization: `Bearer ${jwt}` }, body: JSON.stringify({ current: "pats second", password: "pats fourth" }) });
  assert.equal(r.status, 200);
  assert.equal(accounts.get(PAT)?.password, "pats fourth");
  assert.deepEqual((await pg.query("select id from auth.sessions order by id")).rows, [{ id: "here" }, { id: "owner" }]);
});

test("an owner step that made the account and then stopped: a retry with the same password takes the account back", async () => {
  const left = { name: "Robin Hood", email: "robin@example.com", password: "robins pass" };
  const id = await ownerAccount(left);
  await pg.query("delete from users where id = $1", [id]);
  await assert.rejects(ownerAccount({ ...left, password: "not the one" }), /Type its password/, "a wrong password takes nothing");
  assert.equal(await ownerAccount(left), id);
  assert.deepEqual((await pg.query("select first_name, last_name from users where id = $1", [id])).rows, [{ first_name: "Robin", last_name: "Hood" }]);
});
