/**
 * A site with many leagues, through its own routes on a new site's database (PGlite): who may start one, the link that
 * invites someone to, the owner's list, and the email about a new version.
 */
import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { TestPg } from "../../server/hosted/testDb";
import { drizzle } from "drizzle-orm/pglite";
import { buildNewDatabase } from "../../server/setup/newDatabase";
import * as schema from "../../shared/schema";

process.env.PUBLIC_SITE_URL = "https://league.example";
process.env.SUPABASE_URL = "https://auth.example";
process.env.SUPABASE_ANON_KEY = "anon";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test";
process.env.TOKEN_ENCRYPTION_KEY = "0".repeat(64);
for (const name of ["ADMIN_EMAILS", "RESEND_API_KEY", "EMAIL_FROM"]) delete process.env[name];

const pg = new TestPg();
await buildNewDatabase({ exec: (q) => pg.exec(q), rows: async (q) => (await pg.query<Record<string, unknown>>(q)).rows });
const db = drizzle(pg, { schema });
mock.module("../../server/db.ts", { namedExports: { db } });
const mails: { to: string[]; subject: string; text: string }[] = [];
const latest = "v900.0.0";
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url) === "https://api.resend.com/emails") { mails.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ id: "m" })); }
  if (String(url).startsWith("https://api.github.com/")) return new Response(JSON.stringify({ tag_name: latest }));
  return realFetch(url, init);
};

const { default: routes } = await import("../../league-site/server/hosts/routes");
const { default: healthRoutes } = await import("../../league-site/server/health/routes");
const { whyMayNotStart } = await import("../../league-site/server/hosts/hosts");
const { inviteStands } = await import("../../league-site/server/accounts/invites");
const { saveSiteSettings, siteFacts } = await import("../../league-site/server/settings");
const { emailUpdateNews } = await import("../../league-site/server/health/updateNews");
const { hostingOpenFor, hostingStatusFor, setHostingRule } = await import("../../server/hosted/hostingGate");
const { createHostedLeague } = await import("../../server/hosted/leagueCreate");
const express = (await import("express")).default;

const PEOPLE = { owner: "owner@example.com", pat: "pat@example.com", kim: "kim@example.com" } as const;
await db.insert(schema.users).values(Object.entries(PEOPLE).map(([id, email]) => ({ id, email, firstName: id })));
await saveSiteSettings({ adminEmails: [PEOPLE.owner] });
setHostingRule(whyMayNotStart);
const app = express();
app.use(express.json(), (req, _res, next) => {
  const id = String(req.headers["x-user"] ?? "") as keyof typeof PEOPLE;
  if (PEOPLE[id]) req.user = { id, email: PEOPLE[id] } as typeof req.user;
  next();
}, routes, healthRoutes);
const server: Server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(async () => { globalThis.fetch = realFetch; await new Promise((r) => server.close(r)); await pg.close(); });
async function ask(user: string | null, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(user && { "x-user": user }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
const start = (id: keyof typeof PEOPLE, name: string) => createHostedLeague(db as never, { id, email: PEOPLE[id] } as never, { name, leagueType: "dynasty", teamCount: 12 });
const mayStart = (id: keyof typeof PEOPLE) => hostingOpenFor("dynasty", { id, email: PEOPLE[id] }).open;

test("only the owner sees the leagues and the hosting choices", async () => {
  for (const [method, path] of [["GET", "/api/admin/site-leagues"], ["GET", "/api/admin/hosting"], ["PUT", "/api/admin/hosting"], ["POST", "/api/admin/hosting/link"], ["DELETE", "/api/admin/hosting/link"], ["DELETE", "/api/admin/hosting/people/kim"], ["GET", "/api/admin/update"], ["PUT", "/api/admin/version"]]) {
    assert.equal((await ask("pat", method, path, method === "GET" ? undefined : {})).status, 403, `${method} ${path}`);
    assert.equal((await ask(null, method, path, method === "GET" ? undefined : {})).status, 401, `${method} ${path}`);
  }
});

test("starting a league can be kept to the people the owner invites", async () => {
  assert.deepEqual([mayStart("pat"), siteFacts().anyoneStarts], [true, true], "open until the owner says otherwise");
  assert.equal((await ask("owner", "PUT", "/api/admin/hosting", { whoStarts: "nobody" })).status, 400);
  assert.equal((await ask("owner", "PUT", "/api/admin/hosting", { whoStarts: "invited" })).body.whoStarts, "invited");
  assert.deepEqual([mayStart("pat"), mayStart("owner"), siteFacts().anyoneStarts], [false, true, false]);
  assert.deepEqual(hostingStatusFor({ id: "pat", email: PEOPLE.pat }).openKinds, []);
  await assert.rejects(start("pat", "Not Yet"), /invited/);

  const link = (await ask("owner", "POST", "/api/admin/hosting/link")).body.link as string;
  const path = new URL(link).pathname, token = path.split("/").pop();
  assert.equal(await inviteStands(db as never, path), true, "it lets a new person make an account");
  assert.deepEqual((await ask(null, "GET", `/api/site/start/${token}`)).body, { works: true });
  assert.equal((await ask(null, "POST", `/api/site/start/${token}`)).status, 401);
  // Two people at once both get their place.
  assert.deepEqual((await Promise.all([ask("pat", "POST", `/api/site/start/${token}`), ask("kim", "POST", `/api/site/start/${token}`)])).map((r) => r.status), [200, 200]);
  assert.deepEqual([mayStart("pat"), mayStart("kim")], [true, true]);
  await start("pat", "Pats League");

  assert.deepEqual((await ask("owner", "DELETE", "/api/admin/hosting/people/kim")).body.hosts.map((h: { id: string }) => h.id), ["pat"]);
  assert.equal(mayStart("kim"), false);
  await ask("owner", "POST", "/api/admin/hosting/link");
  assert.equal(await inviteStands(db as never, path), false, "a new link ends the one before");
  assert.equal((await ask("kim", "POST", `/api/site/start/${token}`)).status, 404);
  await ask("owner", "DELETE", "/api/admin/hosting/link");
  for (const gone of ["null", "undefined", "none"]) assert.equal((await ask("kim", "POST", `/api/site/start/${gone}`)).status, 404, "nothing opens a link that is off");
  assert.deepEqual([mayStart("kim"), mayStart("pat")], [false, true]);
});

test("the owner's list has every league, its commissioner and how full it is", async () => {
  await start("owner", "House League");
  const { body } = await ask("owner", "GET", "/api/admin/site-leagues");
  const row = (name: string) => body.find((l: { name: string }) => l.name === name);
  assert.equal(body.length, 2);
  assert.deepEqual(row("Pats League").commissioner, { name: "pat", email: PEOPLE.pat, you: false });
  assert.deepEqual([row("House League").commissioner.you, row("House League").teams.total, row("House League").type], [true, 12, "dynasty"]);
  assert.match(row("House League").key, /^\d{7}$|^[0-9a-f-]{36}$/);
});

test("a changed copy links its own code and still hears about new versions", async () => {
  for (const bad of ["javascript:alert(1)", "http://example.com", "my repo"]) assert.equal((await ask("owner", "PUT", "/api/admin/version", { sourceUrl: bad })).status, 400, bad);
  await ask("owner", "PUT", "/api/admin/version", { sourceUrl: "https://github.com/pat/leagues" });
  assert.equal(siteFacts().source, "https://github.com/pat/leagues");
  const { body } = await ask("owner", "GET", "/api/admin/update");
  assert.equal(body.number, "900.0.0");
  assert.match(body.url, /fanranked-leagues\/releases/);
  await ask("owner", "PUT", "/api/admin/version", { sourceUrl: "" });
  assert.match(siteFacts().source, /fanranked-leagues$/);
});

test("the owner is emailed once about a version, and not when they turned it off or the site sends no email", async () => {
  assert.equal(await emailUpdateNews("1.0.0"), null, "no email set up");
  await saveSiteSettings({ secrets: { RESEND_API_KEY: "re_x", EMAIL_FROM: "leagues@league.example" } });
  await ask("owner", "PUT", "/api/admin/version", { updateEmail: false });
  assert.equal(await emailUpdateNews("1.0.0"), null);
  await ask("owner", "PUT", "/api/admin/version", { updateEmail: true });
  assert.equal(await emailUpdateNews("900.0.0"), null, "already has it");
  assert.equal(await emailUpdateNews("1.0.0"), "900.0.0");
  assert.equal(await emailUpdateNews("1.0.0"), null);
  assert.equal(mails.length, 1);
  assert.deepEqual(mails[0].to, [PEOPLE.owner]);
  assert.match(mails[0].text, /What changed: https:.*v900\.0\.0\nHow to update: https:/);
});
