import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { assistantContext, askAssistant } from "./assistant";
import { saveConstitution } from "./constitution";
import { resetSchemaProbe } from "./schemaProbe";
import { DraftEngineError } from "./core/errors";
import { eq } from "drizzle-orm";

let uniq = 9995;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

test("assistant: the league context carries settings, constitution and dates; a fake model's draft comes back parsed and audited", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Assist League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `asst-${uniq++}`, state: "in_season", settings: { scoring: { format: "roto_5x5", categories: ["HR", "SB"] }, roster: { slots: { OF: 3, BN: 4 } }, cap: { enabled: true, capAmount: 260, enforcement: { mode: "hard" } }, keepers: { count: 5 }, calendar: { tradeDeadline: "2027-07-31" } } }).returning();
  await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `asst-a-${uniq}`, draftPosition: 1 }, { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `asst-b-${uniq}`, draftPosition: 2 }]);
  await saveConstitution(d, league.id, { userId: "c", name: "Commissioner" }, { body: "Article 4. Trades close at the trade deadline; picks may still be dealt in the offseason.", summary: "first" });
  const lg = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  const ctx = await assistantContext(d, lg, "2027-06-15");
  assert.equal(ctx.teams, 2);
  assert.match(ctx.settingsSummary, /scoring roto_5x5 \(HR, SB\)/);
  assert.match(ctx.settingsSummary, /\$260 team salary cap, over the cap blocked/);
  assert.match(ctx.settingsSummary, /keepers 5/);
  assert.equal(ctx.constitutionVersion, 1);
  assert.match(ctx.constitution ?? "", /Article 4/);
  assert.ok(ctx.keyDates.some((k) => /Trade deadline 2027-07-31/i.test(k)));
  assert.equal(ctx.pendingTrades, 0);

  let seen: any = null;
  const fake = async (system: string, messages: any[]) => { seen = { system, messages }; return 'Here you go. {"answer":"Picks can be traded in the offseason per Article 4.","citations":["Article 4"],"suggestion":{"kind":"note","label":"Pin a deadline reminder","text":"Trades close July 31."}}'; };
  const r = await askAssistant(d, lg, { question: "Can we trade picks after the deadline?", history: [{ role: "user", text: "hi" }, { role: "assistant", text: "hello" }] }, fake);
  assert.match(r.answer, /Article 4/);
  assert.deepEqual(r.citations, ["Article 4"]);
  assert.equal(r.suggestion!.kind, "note"); assert.equal(r.suggestion!.text, "Trades close July 31.");
  assert.match(seen.system, /never apply/); assert.match(seen.system, /Constitution \(version 1\)/);
  assert.equal(seen.messages.length, 3); assert.equal(seen.messages[2].content, "Can we trade picks after the deadline?");
  const audit = await d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id));
  assert.ok(audit.some((a: any) => a.action === "assistant_asked" && a.payload.suggestion === "note"));
  assert.equal(await code(askAssistant(d, lg, { question: "" }, fake)), "bad_question");
  const plain = await askAssistant(d, lg, { question: "Thoughts?" }, async () => "Just a sentence with no JSON.");
  assert.equal(plain.answer, "Just a sentence with no JSON."); assert.equal(plain.suggestion, null);
});
