/** Last and Next (shared/hosted/lastNextDraft.ts): the League tab's Draft card. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { lastAndNextDraft } from "./lastNextDraft";
import { fmtWhen, type DraftHubRow } from "./draftHub";

const NOW = Date.parse("2026-07-10T16:00:00Z");
const when = (iso: string) => fmtWhen(iso, "UTC");
const row = (over: Partial<DraftHubRow> = {}): DraftHubRow => ({ id: "d1", type: "startup", mode: "live", status: "complete", rounds: 25, format: "snake", scheduledAt: "2026-03-15T23:00:00Z", currentPickNo: null, ...over });
const league = (over: Record<string, unknown> = {}) => ({ kind: "dynasty", leagueType: "dynasty", state: "in_season", seasonYear: 2026, settings: {}, ...over });

test("a league in season with no draft made here reads its draft day, with no results to open", () => {
  const r = lastAndNextDraft({ league: league(), drafts: [], draftDate: "2026-03-15", nowMs: NOW, when });
  assert.deepEqual(r.last, { row: null, name: "2026 Draft", status: "Complete", detail: "Mar 15, 2026" });
  assert.deepEqual(r.next, { name: "2027 Rookie Draft", status: "Not Scheduled", detail: "Worst record first" });
});

test("rounds print only where the league set them, and a keeper league's next draft is not a rookie draft", () => {
  assert.equal(lastAndNextDraft({ league: league({ settings: { draft: { rookieRounds: 3 } } }), drafts: [], nowMs: NOW }).next?.detail, "3 rounds, worst record first");
  assert.deepEqual(lastAndNextDraft({ league: league({ leagueType: "redraft", settings: { draft: { rounds: 23 } } }), drafts: [], nowMs: NOW }).next, { name: "2027 Draft", status: "Not Scheduled", detail: "23 rounds" });
});

test("before the first draft the next one is this season's and nothing is behind", () => {
  const r = lastAndNextDraft({ league: league({ state: "predraft" }), drafts: [], draftDate: "2026-03-15", nowMs: NOW });
  assert.equal(r.last, null);
  assert.equal(r.next?.name, "2026 Draft");
});

test("a scheduled draft takes the next place, counted in days, and finished ones sit behind it newest first", () => {
  const r = lastAndNextDraft({ league: league({ state: "offseason" }), nowMs: NOW, when, drafts: [row({ id: "n", type: "rookie", status: "scheduled", rounds: 3, scheduledAt: "2026-07-13T23:00:00Z" }), row({ id: "r", type: "rookie", rounds: 5 }), row({ id: "s" })] });
  assert.equal(r.next, null);
  assert.deepEqual(r.open.map((o) => [o.row.id, o.name, o.status, o.detail]), [["n", "Rookie Draft · Snake · Live", "In 3 Days", "Starts Mon, Jul 13, 11:00 PM · 3 Rounds"]]);
  assert.deepEqual([r.last?.row?.id, r.last?.name, r.last?.detail], ["r", "Rookie Draft", "Mar 15, 2026, 5 rounds"]);
  assert.deepEqual(r.older.map((d) => d.id), ["s"]);
});

test("a running, paused, untimed and overdue draft each say so", () => {
  const status = (over: Partial<DraftHubRow>) => lastAndNextDraft({ league: league(), drafts: [row(over)], nowMs: NOW }).open[0].status;
  assert.equal(status({ status: "active" }), "In Progress");
  assert.equal(status({ status: "paused" }), "Paused");
  assert.equal(status({ status: "scheduled", scheduledAt: null }), "Not Started");
  assert.equal(status({ status: "scheduled", scheduledAt: "2026-07-10T23:00:00Z" }), "Today");
  assert.equal(status({ status: "scheduled", scheduledAt: "2026-07-01T23:00:00Z" }), "Scheduled");
});

test("an archived league has no next draft", () => {
  assert.equal(lastAndNextDraft({ league: league({ state: "complete" }), drafts: [], nowMs: NOW }).next, null);
});
