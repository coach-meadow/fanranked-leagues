/** The host's own Claude key: tried on a stand-in for Anthropic before it is kept, and used by the league the moment it is. */
import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { TestPg } from "../../server/hosted/testDb";
import { drizzle } from "drizzle-orm/pglite";
import { buildNewDatabase } from "../../server/setup/newDatabase";

process.env.SUPABASE_URL ??= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test";
process.env.TOKEN_ENCRYPTION_KEY = "0".repeat(64);
for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) delete process.env[name];

/** The key each question came with, and what it is answered. */
const asked: string[] = [];
let reply: { status: number; body: unknown };
const says = (text: string) => ({ status: 200, body: { id: "m", type: "message", role: "assistant", model: "m", content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
const refuses = (status: number, type: string, message: string) => ({ status, body: { type: "error", error: { type, message } } });
const anthropic = createServer((req, res) => {
  asked.push(String(req.headers["x-api-key"]));
  req.resume().on("end", () => res.writeHead(reply.status, { "Content-Type": "application/json", "x-should-retry": "false" }).end(JSON.stringify(reply.body)));
});
await new Promise<void>((r) => anthropic.listen(0, "127.0.0.1", () => r()));
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(anthropic.address() as AddressInfo).port}`;

const pg = new TestPg();
await buildNewDatabase({ exec: (q) => pg.exec(q), rows: async (q) => (await pg.query<Record<string, unknown>>(q)).rows });
mock.module("../../server/db.ts", { namedExports: { db: drizzle(pg), pool: {} } });
const { changeAiKey, siteAi } = await import("../../league-site/server/setup/ai");
const { siteFacts } = await import("../../league-site/server/settings");
const { askSetupQuestion } = await import("../../server/hosted/settingsAsk");
after(async () => { anthropic.close(); await pg.close(); });

test("a key that cannot be used is said in plain words and not kept", async () => {
  await assert.rejects(changeAiKey("hello"), /starts with sk-ant-/);
  await assert.rejects(changeAiKey("sk-ant-admin01-x"), /admin key/);
  assert.equal(asked.length, 0, "nothing is asked with those");
  for (const [answer, words] of [
    [refuses(401, "authentication_error", "invalid x-api-key"), /does not accept that key/],
    [refuses(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API."), /no credit/],
    [refuses(403, "permission_error", "no"), /not allowed/],
    [refuses(529, "overloaded_error", "Overloaded"), /having trouble/],
  ] as const) {
    reply = answer;
    await assert.rejects(changeAiKey("sk-ant-1"), words);
  }
  assert.deepEqual(siteAi(), { on: false, onHost: false });
  assert.equal(siteFacts().ai, false);
});

test("a good key works at once, a new one takes its place, and none turns the tools off", async () => {
  const question = () => askSetupQuestion({ question: "How many teams?" });
  await assert.rejects(question(), /not available/);
  for (const key of ["sk-ant-first", "sk-ant-second"]) {
    reply = says("OK");
    assert.deepEqual(await changeAiKey(` ${key} `), { on: true, onHost: false });
    reply = says(JSON.stringify({ answer: "Twelve.", settings: [], sections: [], wantsChange: false }));
    assert.equal((await question()).answer, "Twelve.");
    assert.equal(asked[asked.length - 1], key);
  }
  assert.equal(siteFacts().ai, true);
  const { rows } = await pg.query("select * from league_site_settings");
  assert.ok(!JSON.stringify(rows).includes("sk-ant-"), "saved encrypted");
  assert.deepEqual(await changeAiKey(null), { on: false, onHost: false });
  await assert.rejects(question(), /not available/);
});
