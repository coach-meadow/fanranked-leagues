/**
 * An AI agent's whole setup, from an empty database to a league, through the official MCP client against the built site.
 *
 *   DATABASE_URL=postgres://<an empty database> npx tsx script/league-site/agentCheck.ts     (once it is built)
 *
 * The jobs stay off and the player load is not started, so nothing outside this machine is read.
 */
import assert from "node:assert/strict";
import { spawn } from "child_process";
import pg from "pg";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { fakeSupabase } from "./fakeSupabase";

const PORT = Number(process.env.CHECK_PORT) || 5097, AUTH_PORT = PORT - 1, CODE = "the/code+from=Render";
const BASE = `http://127.0.0.1:${PORT}`, AUTH = `http://127.0.0.1:${AUTH_PORT}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function connect(key: string): Promise<Client> {
  const client = new Client({ name: "agent-check", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  return client;
}
/** The tool's words, and whether it refused. */
async function use(client: Client, name: string, input: Record<string, unknown> = {}): Promise<{ refused: boolean; text: string; json: () => any }> {
  const r = await client.callTool({ name, arguments: input }) as { isError?: boolean; content: { text: string }[] };
  const text = r.content[0].text;
  console.log(`${r.isError ? "refused" : "ok"} ${name}${r.isError ? `: ${text}` : ""}`);
  return { refused: Boolean(r.isError), text, json: () => JSON.parse(text) };
}
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

/** Enough of a player pool to draft from, in place of MLB's own list, whose ids would have the site ask MLB about them. */
async function addPlayers(databaseUrl: string): Promise<void> {
  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    await db.query(`insert into players (name, team, positions, age, level, is_prospect)
      select 'Player ' || n, 'NYY', array[(array['C','1B','2B','3B','SS','OF','SP','RP'])[1 + n % 8]], 25, case when n % 3 = 0 then 'AA' else 'MLB' end, n % 3 = 0 from generate_series(1, 1500) n`);
  } finally { await db.end(); }
}

async function check(databaseUrl: string): Promise<void> {
  const ping = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  assert.equal((await post("/mcp", ping)).status, 401, "a call with no key was answered");
  assert.equal((await post("/mcp", ping, { Authorization: "Bearer a-guess" })).status, 401, "a wrong key was taken");
  assert.equal((await fetch(`${BASE}/mcp`, { headers: { Authorization: `Bearer ${CODE}` } })).status, 405);
  // As curl sends it: any kind of answer, no session, no protocol header.
  const listed = await (await post("/mcp", ping, { Authorization: `Bearer ${CODE}`, Accept: "*/*" })).json();
  assert.ok(listed.result.tools.length > 12);

  const agent = await connect(CODE);
  const status = async () => (await use(agent, "setup_status")).json();
  assert.match(JSON.stringify((await status()).next[0]), /build_database/);
  assert.ok((await use(agent, "create_owner", { name: "Sam Host", email: "sam@example.com" })).refused, "an owner was made with no database");
  assert.ok(!(await use(agent, "build_database")).refused);
  assert.ok((await use(agent, "name_site", { name: "Elm Street" })).refused, "the site was named before it had an owner");
  const first = (await use(agent, "create_owner", { name: "Sam Host", email: "sam@example.com" })).json();
  const second = (await use(agent, "create_owner", { name: "Sam Host", email: "sam@example.com" })).json();
  assert.equal((await fetch(`${BASE}/api/site/reset/${first.choosePasswordLink.split("/").pop()}`)).status, 404, "the first link still works");
  assert.equal((await use(agent, "name_site", { name: "Elm Street", color: "#1d4ed8" })).json().name, "Elm Street");
  assert.ok(!(await use(agent, "choose_values", { source: "none" })).refused);
  assert.ok((await use(agent, "choose_values", { source: "fanranked", fanrankedKey: "nope" })).refused);
  assert.ok((await use(agent, "connect_discord", { clientId: "x", clientSecret: "y", botToken: "z" })).refused);
  assert.ok(!(await use(agent, "keep_suggested_notices")).refused);
  assert.match((await use(agent, "league_options")).text, /h2h_points/);
  const asked = { name: "Elm Street Dynasty", leagueType: "dynasty", teamCount: 12, scoringFormat: "h2h_points", playoffTeams: 6, faabBudget: 100, waiverMode: "faab", weeksPerRound: 9 };
  const preview = (await use(agent, "start_league", { ...asked, preview: true })).json();
  assert.ok(preview.filled.length >= 5 && preview.skipped.length === 1, JSON.stringify(preview));
  assert.ok((await use(agent, "start_league", asked)).refused, "a league was started with no players");
  await addPlayers(databaseUrl);
  const league = (await use(agent, "start_league", asked)).json();
  console.log(league);
  assert.ok((await use(agent, "finish_setup")).refused, "the setup was closed on an owner with no password");

  const link = `/api/site/reset/${second.choosePasswordLink.split("/").pop()}`, password = "a long password";
  assert.equal((await post(link, { password })).status, 200, "the owner could not choose a password");
  assert.ok((await use(agent, "create_owner", { name: "Sam Host", email: "sam@example.com" })).refused, "a link was handed out after the owner had a password");
  const { access_token } = await (await fetch(`${AUTH}/auth/v1/token?grant_type=password`, { method: "POST", body: JSON.stringify({ email: "sam@example.com", password }) })).json() as any;
  const owner = { Authorization: `Bearer ${access_token}` };
  const view = async () => (await fetch(`${BASE}/api/setup`, { headers: owner })).json();
  assert.ok((await view()).agent.until, "the owner is not told an agent is at work");
  const mine = await (await fetch(`${BASE}/api/hosted/leagues`, { headers: owner })).json();
  assert.deepEqual(mine.leagues.map((l: any) => [l.name, l.teamCount]), [["Elm Street Dynasty", 12]]);
  assert.ok(league.page.endsWith(`/leagues/fun/${mine.leagues[0].number}`) && league.inviteLink.endsWith(mine.leagues[0].inviteCode), "the league's links are not its own");
  assert.ok((await use(agent, "site_health")).json().database.size.used > 0);
  console.log((await status()).next);

  assert.equal((await post("/api/setup/agent", { on: true })).status, 401);
  assert.equal((await post("/api/setup/agent", { on: false }, owner)).status, 200);
  assert.equal((await view()).agent, null);
  await assert.rejects(use(agent, "setup_status"), "the agent went on after the owner took over");
  const { key } = await (await post("/api/setup/agent", { on: true }, owner)).json();
  const again = await connect(key);
  assert.ok(!(await use(again, "finish_setup")).refused);
  await assert.rejects(use(again, "setup_status"), "the agent went on after the setup was closed");
  assert.equal((await view()).finished, true);
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("Set DATABASE_URL to an empty database.");
  const auth = await fakeSupabase(AUTH_PORT);
  const site = spawn(process.execPath, ["dist/league-site/index.cjs"], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: databaseUrl, NODE_ENV: "production", PORT: String(PORT), SUPABASE_URL: AUTH, SUPABASE_SECRET_KEY: "placeholder", SUPABASE_PUBLISHABLE_KEY: "placeholder", TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), SETUP_CODE: CODE, RENDER_EXTERNAL_URL: BASE, RAILWAY_ENVIRONMENT_NAME: "agent-check" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  for (const out of [site.stdout, site.stderr]) out.on("data", (d) => { log += d; });
  try {
    for (let i = 0; i < 60 && !(await fetch(`${BASE}/healthz`).then((r) => r.ok, () => false)); i++) await sleep(500);
    await check(databaseUrl);
    console.log("An agent can set the site up from nothing.");
  } catch (e) {
    console.error(log.slice(-5_000));
    throw e;
  } finally {
    site.kill();
    auth.server.close();
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
