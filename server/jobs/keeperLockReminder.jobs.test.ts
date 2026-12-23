/**
 * Keeper-lock reminder job (shared league access Phase 2, item 5):
 * registration through the shared job registry, the reminder-window math
 * (LA calendar days, fixed -07:00, boundaries), dedupe,
 * and recipient handling — all against fakes, no database.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { stopAllJobs } from "./registry";
import { runKeeperLockReminder, laDateString, daysBetween, inReminderWindow, type ReminderCandidate } from "./keeperLockReminder.jobs";

afterEach(() => {
  stopAllJobs();
});

// ─── Window math ────────────────────────────────────────────────────────────

test("laDateString: fixed -07:00 offset, boundary near UTC midnight", () => {
  assert.equal(laDateString(new Date("2026-08-20T12:00:00Z")), "2026-08-20");
  // 06:59 UTC is still 2026-08-19 23:59 at -07:00.
  assert.equal(laDateString(new Date("2026-08-20T06:59:00Z")), "2026-08-19");
  // 07:00 UTC rolls to 2026-08-20 00:00 at -07:00.
  assert.equal(laDateString(new Date("2026-08-20T07:00:00Z")), "2026-08-20");
});

test("daysBetween: whole days, past is negative", () => {
  assert.equal(daysBetween("2026-08-23", "2026-08-20"), 3);
  assert.equal(daysBetween("2026-08-20", "2026-08-20"), 0);
  assert.equal(daysBetween("2026-08-19", "2026-08-20"), -1);
});

test("inReminderWindow: 1-3 LA-days out is in, 0 and 4 are out", () => {
  const now = new Date("2026-08-20T18:00:00Z"); // 11:00 LA (-07:00), still 08-20
  assert.equal(inReminderWindow("2026-08-20", now), false, "today (0 days) is not a reminder day");
  assert.equal(inReminderWindow("2026-08-21", now), true);
  assert.equal(inReminderWindow("2026-08-22", now), true);
  assert.equal(inReminderWindow("2026-08-23", now), true);
  assert.equal(inReminderWindow("2026-08-24", now), false, "4 days out is too early");
  assert.equal(inReminderWindow("2026-08-19", now), false, "past deadline");
});

// ─── Pass behavior ──────────────────────────────────────────────────────────

const NOW = new Date("2026-08-20T18:00:00Z");
const CANDIDATE: ReminderCandidate = { connectionId: "conn-1", leagueName: "The Big League", ownerUserId: "user-owner", deadline: "2026-08-22", daysUntil: 2 };

function harness(overrides: Partial<{
  candidates: ReminderCandidate[];
  auditRows: Record<string, Array<{ action: "keeper_reminder_sent"; payload: Record<string, unknown> }>>;
  recordResult: boolean | ((entry: { connectionId: string; payload: Record<string, unknown> }) => boolean);
  recipients: Record<string, string[]>;
  sendFails: Set<string>;
}> = {}) {
  const candidates = overrides.candidates ?? [CANDIDATE];
  const auditRows = overrides.auditRows ?? {};
  const recipients = overrides.recipients ?? { [CANDIDATE.connectionId]: ["owner@example.com", "member@example.com"] };
  const sendFails = overrides.sendFails ?? new Set<string>();
  const sent: Array<{ to: string; leagueId: string; deadline: string }> = [];
  const recorded: Array<{ connectionId: string; payload: Record<string, unknown> }> = [];
  const logs: string[] = [];

  return {
    sent, recorded, logs,
    deps: {
      now: () => NOW,
      findCandidates: async () => candidates,
      listCapAudit: async (connectionId: string) => auditRows[connectionId] ?? [],
      recordCapAudit: async (entry: { connectionId: string; action: "keeper_reminder_sent"; payload: Record<string, unknown> }) => {
        recorded.push({ connectionId: entry.connectionId, payload: entry.payload });
        const result = overrides.recordResult;
        if (typeof result === "function") return result(entry);
        return result ?? true;
      },
      buildRecipients: async (c: ReminderCandidate) => recipients[c.connectionId] ?? [],
      sendReminder: async (input: { to: string; leagueId: string; deadline: string }) => {
        if (sendFails.has(input.to)) throw new Error("Resend HTTP 500");
        sent.push({ to: input.to, leagueId: input.leagueId, deadline: input.deadline });
      },
      siteUrl: "https://league.example.com",
      log: (m: string) => logs.push(m),
    },
  };
}

test("runKeeperLockReminder: sends to every recipient and reserves the dedupe marker first", async () => {
  const h = harness();
  const result = await runKeeperLockReminder(h.deps);
  assert.deepEqual(result, { visited: 1, sent: 2, skippedDedupe: 0, skippedNoRecipients: 0, auditUnavailable: false });
  assert.deepEqual(h.sent.map((s) => s.to).sort(), ["member@example.com", "owner@example.com"]);
  assert.equal(h.recorded.length, 1);
  assert.equal(h.recorded[0].connectionId, CANDIDATE.connectionId);
  assert.deepEqual(h.recorded[0].payload, { deadline: "2026-08-22", sent: 2 });
});

test("runKeeperLockReminder: an existing audit row for this deadline skips — no record, no send", async () => {
  const h = harness({ auditRows: { [CANDIDATE.connectionId]: [{ action: "keeper_reminder_sent", payload: { deadline: "2026-08-22" } }] } });
  const result = await runKeeperLockReminder(h.deps);
  assert.deepEqual(result, { visited: 1, sent: 0, skippedDedupe: 1, skippedNoRecipients: 0, auditUnavailable: false });
  assert.equal(h.sent.length, 0);
  assert.equal(h.recorded.length, 0);
});

test("runKeeperLockReminder: a row for a DIFFERENT deadline does not dedupe (deadline moved)", async () => {
  const h = harness({ auditRows: { [CANDIDATE.connectionId]: [{ action: "keeper_reminder_sent", payload: { deadline: "2026-08-15" } }] } });
  const result = await runKeeperLockReminder(h.deps);
  assert.equal(result.skippedDedupe, 0);
  assert.equal(result.sent, 2);
});

test("runKeeperLockReminder: audit table unavailable (empty read + failed record) skips sending entirely, one log line, marks auditUnavailable", async () => {
  const h = harness({
    candidates: [CANDIDATE, { ...CANDIDATE, connectionId: "conn-2", leagueName: "Other League" }],
    recipients: { [CANDIDATE.connectionId]: ["owner@example.com"], "conn-2": ["owner2@example.com"] },
    recordResult: false,
  });
  const result = await runKeeperLockReminder(h.deps);
  assert.equal(result.sent, 0, "nothing was sent for either league");
  assert.equal(result.auditUnavailable, true);
  assert.equal(h.sent.length, 0);
  const unavailableLines = h.logs.filter((l) => /league_cap_audit unavailable/.test(l));
  assert.equal(unavailableLines.length, 1, "logged exactly once for the whole run, not once per league");
});

test("runKeeperLockReminder: no recipients (no emails found) skips without recording or sending", async () => {
  const h = harness({ recipients: { [CANDIDATE.connectionId]: [] } });
  const result = await runKeeperLockReminder(h.deps);
  assert.deepEqual(result, { visited: 1, sent: 0, skippedDedupe: 0, skippedNoRecipients: 1, auditUnavailable: false });
  assert.equal(h.recorded.length, 0);
});

test("runKeeperLockReminder: one recipient send failure is logged and does not stop the others or fail the pass", async () => {
  const h = harness({ sendFails: new Set(["owner@example.com"]) });
  const result = await runKeeperLockReminder(h.deps);
  assert.equal(result.sent, 1);
  assert.equal(h.sent.length, 1);
  assert.ok(h.logs.some((m) => /owner@example.com/.test(m) && /Resend HTTP 500/.test(m)));
});

test("runKeeperLockReminder: no candidates -> zero pass, no calls", async () => {
  const h = harness({ candidates: [] });
  const result = await runKeeperLockReminder(h.deps);
  assert.deepEqual(result, { visited: 0, sent: 0, skippedDedupe: 0, skippedNoRecipients: 0, auditUnavailable: false });
  assert.equal(h.recorded.length, 0);
});
