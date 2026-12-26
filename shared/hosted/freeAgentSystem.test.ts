/**
 * Free agents on their own system, and open pickups after the run: the pure rules in waivers.ts.
 *
 * The first block is the promise to every league that exists: stored settings with none of the new keys resolve to
 * what they resolved to before, and every question an add path asks gets the answer it got before. The expected
 * values are written out by hand from the rules as they stood, not computed from the new code.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  acquisitionOf, claimHasBid, claimPoolFor, claimPoolLabel, claimPoolOf, claimRowNote, claimRunsAt, claimSheetMode, claimSystemOf, claimSystems, faabPoolClaims,
  freeAgentSystemOf, freeAgentsOpen, highBidsShown, instantAdds, moveTiming, nextRunAt, openPickupsOn, openPickupsRuleText, openPickupsStart, openPickupsStatusLine,
  openPickupsWindow, pickupWaitProblem, resolveWaiverSettings, rowClaimSystem, runDue, splitSystems, usesClaims, usesFaab, usesRolling, validateWaiverSettings,
  waiverSystemsLine, weekMoveTiming, FREE_AGENT_NOTE, FREE_AGENT_PLAY_OFF, INSTANT_NOTE, RUN_PENDING_MESSAGE, WAIVER_MODES, type WaiverMode, type WaiverSettings,
} from "./waivers";
import { SETTING_FIELDS, checkSettingChanges, settingsCatalog, settingsFacts, type SettingsLeague } from "./settingsFields";
import { SETTINGS_HELP } from "./settingsHelp";
import { rulesSummary } from "./rulesSummary";

/** An Eastern clock time in June 2026 (daylight time). Jun 7 and Jun 14 are Sundays. */
const et = (stamp: string) => Date.parse(`${stamp}:00-04:00`);
const HOUR = 3_600_000;
const NOW = et("2026-06-10T12:00"); // a Wednesday

// ── A league that stores none of the new keys ───────────────────────────────────────────────────────────────

/** What each mode with each Players Not on Waivers choice did before this change. */
const BEFORE: { mode: WaiverMode; freeAgents: "claim" | "instant"; freeAgentAdd: "claim" | "now"; freeAgentSystem: WaiverMode }[] = [
  { mode: "faab", freeAgents: "claim", freeAgentAdd: "claim", freeAgentSystem: "faab" },
  { mode: "faab", freeAgents: "instant", freeAgentAdd: "now", freeAgentSystem: "continual" },
  { mode: "rolling", freeAgents: "claim", freeAgentAdd: "claim", freeAgentSystem: "rolling" },
  { mode: "rolling", freeAgents: "instant", freeAgentAdd: "now", freeAgentSystem: "continual" },
  { mode: "reverse_standings", freeAgents: "claim", freeAgentAdd: "claim", freeAgentSystem: "reverse_standings" },
  { mode: "reverse_standings", freeAgents: "instant", freeAgentAdd: "now", freeAgentSystem: "continual" },
  { mode: "continual", freeAgents: "claim", freeAgentAdd: "now", freeAgentSystem: "continual" },
  { mode: "continual", freeAgents: "instant", freeAgentAdd: "now", freeAgentSystem: "continual" },
];
/** The league's stored waivers section as a league made before this change holds it: no new key. */
const stored = (mode: WaiverMode, freeAgents: "claim" | "instant") => ({ waivers: { mode, freeAgents, addEffective: "same_day", runDays: [0, 3], runTime: "03:00", postDropDays: 2, minBid: 1, lastRunAt: "2026-06-07T07:00:00.000Z", showHighBids: true } });

test("a league with none of the new keys resolves every old setting to what it was, and the new ones to off", () => {
  assert.equal(BEFORE.length, WAIVER_MODES.length * 2, "every mode, with free agents as claims and as instant adds");
  for (const b of BEFORE) {
    const ws = resolveWaiverSettings(stored(b.mode, b.freeAgents), "dynasty");
    const { freeAgentSystem, openPickups, openAfterRunDay, openUntil, openUntilDay, openUntilTime, ...old } = ws;
    assert.deepEqual(old, {
      mode: b.mode, freeAgents: b.freeAgents, addEffective: "same_day", runDays: [0, 3], runTime: "03:00", postDropDays: 2, minBid: 1, lastRunAt: "2026-06-07T07:00:00.000Z",
      pendingVisibleTo: "own", showHighBids: true, winnerPays: "bid", bidTieBreak: "budget_left", groupOrder: "bid", blockInjured: "off", blockMinors: "off", requireDrop: false, requireAdd: false, preventChurn: false,
    }, `${b.mode} / ${b.freeAgents}`);
    // The new settings are off: one system, no open window. The open day rides on the run days and reads nothing while off.
    assert.deepEqual({ freeAgentSystem, openPickups, openUntil, openUntilDay, openUntilTime }, { freeAgentSystem: "same", openPickups: false, openUntil: "lineup_lock", openUntilDay: 1, openUntilTime: "12:00" });
    assert.equal(openAfterRunDay, 0);
  }
  // No stored section at all: the kind's defaults, as before, and the new settings off.
  const none = resolveWaiverSettings({}, "dynasty");
  assert.deepEqual({ mode: none.mode, freeAgents: none.freeAgents, runDays: none.runDays, runTime: none.runTime, postDropDays: none.postDropDays }, { mode: "faab", freeAgents: "claim", runDays: [], runTime: "03:00", postDropDays: 2 });
  assert.deepEqual(Object.fromEntries(Object.keys(FREE_AGENT_PLAY_OFF).map((k) => [k, (none as any)[k]])), FREE_AGENT_PLAY_OFF);
  assert.equal(resolveWaiverSettings({}, "playoff_draft").mode, "continual");
});

test("a league with none of the new keys acquires every player as it did: add, claim and its system, with a clock or without", () => {
  const heldUntil = NOW + 30 * HOUR;
  for (const b of BEFORE) {
    const ws = resolveWaiverSettings(stored(b.mode, b.freeAgents), "dynasty");
    const label = `${b.mode} / ${b.freeAgents}`;
    assert.equal(usesClaims(ws), b.mode !== "continual", label);
    assert.equal(instantAdds(ws), b.freeAgentAdd === "now", label);
    assert.equal(freeAgentSystemOf(ws), b.freeAgentSystem, label);
    // One system: nothing splits, no marker is written, FAAB is the mode's alone, and no window ever opens.
    assert.equal(splitSystems(ws), false, label);
    assert.deepEqual(claimSystems(ws), [b.mode], label);
    assert.equal(claimSystemOf(ws, "waivers"), b.mode, label);
    assert.equal(claimSystemOf(ws, "free_agents"), b.mode, label);
    assert.equal(claimRowNote(ws, "free_agents"), null, label);
    assert.equal(claimRowNote(ws, "waivers"), null, label);
    assert.equal(claimRowNote(ws, "free_agents", INSTANT_NOTE), INSTANT_NOTE, label);
    assert.equal(usesFaab(ws), b.mode === "faab", label);
    assert.equal(usesRolling(ws), b.mode === "rolling", label);
    assert.equal(highBidsShown(ws), b.mode === "faab", label);
    assert.equal(claimHasBid(ws, { status: "pending", bid: 5 }), b.mode === "faab", label);
    assert.equal(claimHasBid(ws, { status: "won", bid: 0 }), b.mode === "faab", label);
    assert.equal(claimPoolLabel(ws, null), null, label);
    assert.equal(openPickupsOn(ws), false, label);
    assert.equal(openPickupsStart(ws, NOW), null, label);
    assert.equal(openPickupsWindow(ws, { nowMs: NOW, lockAfterOpenMs: NOW + HOUR }), null, label);
    assert.equal(openPickupsStatusLine(ws, { nowMs: NOW }), null, label);
    assert.equal(openPickupsRuleText(ws), null, label);
    assert.equal(pickupWaitProblem(ws, {}, { nowMs: NOW, runPending: true }), null, label);
    // The move's timing, every way a caller can ask: a clock changes nothing.
    for (const clock of [undefined, null, { nowMs: NOW }, { nowMs: NOW, lockAfterOpenMs: NOW + HOUR, runPending: false }]) {
      assert.equal(moveTiming(ws, { add: "p", held: false, clock }), b.freeAgentAdd, label);
      assert.equal(moveTiming(ws, { add: "p", held: true, clock }), "claim", `${label}: a player on waivers is a claim in every mode`);
      assert.equal(moveTiming(ws, { add: null, held: false, clock }), "now", label);
      assert.equal(moveTiming(ws, { add: "p", held: true, isCommissioner: true, clock }), "now", label);
      // LU5: a locked week holds an add for next week, but an add that is a claim stays a claim, bid and hold and all.
      assert.equal(weekMoveTiming(ws, { locked: true }, { add: "p", held: false, clock }), b.freeAgentAdd === "claim" ? "claim" : "deferred", label);
      assert.equal(weekMoveTiming(ws, { locked: true }, { add: "p", held: true, clock }), "claim", `${label}: a player on waivers is a claim in a locked week too`);
      assert.equal(weekMoveTiming(ws, { locked: true }, { add: null, held: false, clock }), "deferred", `${label}: a drop on its own waits for next week`);
      assert.equal(weekMoveTiming(ws, { locked: true }, { add: "p", held: true, isCommissioner: true, clock }), "now", label);
      assert.equal(weekMoveTiming(ws, { locked: false }, { add: "p", held: false, clock }), b.freeAgentAdd, label);
      assert.equal(freeAgentsOpen(ws, clock), b.freeAgentAdd === "now", label);
    }
    // The one answer: a free agent, and a player on waivers until `heldUntil`.
    const free = acquisitionOf(ws, {}, { nowMs: NOW });
    if (b.freeAgentAdd === "now") assert.deepEqual(free, { how: "add", until: null }, label);
    else assert.deepEqual(free, { how: "claim", pool: "free_agents", system: b.mode, runsAt: nextRunAt(ws, NOW), waiversUntil: null }, label);
    assert.deepEqual(acquisitionOf(ws, { heldUntilMs: heldUntil }, { nowMs: NOW }), { how: "claim", pool: "waivers", system: b.mode, runsAt: claimRunsAt(ws, NOW, heldUntil), waiversUntil: heldUntil }, label);
    // What the Players list and the claim sheets pick from.
    const read = { how: free.how, system: claimSystemOf(ws, "free_agents") };
    assert.equal(rowClaimSystem(ws.mode, read, null), b.freeAgentAdd === "now" ? null : b.mode, label);
    assert.equal(rowClaimSystem(ws.mode, read, "2026-06-12T00:00:00.000Z"), b.mode, label);
    // A free agent added at once is an add on the Waivers panel's sheet too, since the server
    // adds him at once (WA9); the sheet once offered a blind bid there and the add went through with it.
    assert.equal(claimSheetMode(ws.mode, read, false, null), b.freeAgentAdd === "now" ? "continual" : b.mode, `${label}: the Waivers panel's sheet says what the server does`);
    assert.equal(claimSheetMode(ws.mode, read, false, "2026-06-12T00:00:00.000Z"), b.mode, `${label}: a player on waivers is a claim on the sheet`);
  }
});

test("a league with none of the new keys runs on the same schedule", () => {
  for (const b of BEFORE) {
    const ws = resolveWaiverSettings(stored(b.mode, b.freeAgents), "dynasty");
    const next = b.mode === "continual" ? null : et("2026-06-14T03:00"); // Sun and Wed runs: the next after Wed noon is Sunday
    assert.equal(nextRunAt(ws, NOW), next, b.mode);
    assert.equal(runDue(ws, "2026-06-07T07:00:00.000Z", NOW), b.mode !== "continual", `${b.mode}: Wednesday's 3 AM run has passed`);
    assert.equal(runDue(ws, "2026-06-10T07:00:00.000Z", NOW), false, b.mode);
  }
});

test("saving a league's resolved settings does not pin a system: a later mode change still moves free agents with it", () => {
  const saved = resolveWaiverSettings(stored("faab", "claim"), "dynasty");
  // League Settings saves the resolved section whole; the commissioner then changes the mode alone.
  const later = resolveWaiverSettings({ waivers: { ...saved, mode: "rolling" } }, "dynasty");
  assert.equal(freeAgentSystemOf(later), "rolling");
  assert.equal(splitSystems(later), false);
  assert.deepEqual(resolveWaiverSettings({ waivers: saved }, "dynasty"), saved, "resolving twice changes nothing");
});

// ── Two systems ─────────────────────────────────────────────────────────────────────────────────────────────

const league = (waivers: Record<string, unknown>): WaiverSettings => resolveWaiverSettings({ waivers: { runDays: [0], runTime: "03:00", postDropDays: 2, ...waivers } }, "dynasty");

test("free agents on their own system: FAAB for free agents, a priority order for players on waivers, and the reverse", () => {
  const a = league({ mode: "rolling", freeAgents: "claim", freeAgentSystem: "faab" });
  assert.equal(freeAgentSystemOf(a), "faab");
  assert.equal(splitSystems(a), true);
  assert.deepEqual(claimSystems(a), ["rolling", "faab"]);
  assert.equal(claimSystemOf(a, "waivers"), "rolling");
  assert.equal(claimSystemOf(a, "free_agents"), "faab");
  assert.equal(usesFaab(a), true);
  assert.equal(usesRolling(a), true);
  assert.equal(waiverSystemsLine(a), "Waivers: Rolling priority · Free agents: FAAB");
  // The row carries the pool, so the run knows which system decides it.
  assert.equal(claimRowNote(a, "free_agents"), FREE_AGENT_NOTE);
  assert.equal(claimRowNote(a, "waivers"), null);
  assert.equal(claimPoolOf(FREE_AGENT_NOTE), "free_agents");
  assert.equal(claimPoolOf(null), "waivers");
  assert.equal(claimPoolLabel(a, FREE_AGENT_NOTE), "Free agent claim, FAAB");
  assert.equal(claimPoolLabel(a, null), "Waiver claim, Rolling priority");
  assert.equal(claimPoolLabel(a, INSTANT_NOTE), null, "a queued add is not a claim");
  // A bid prints on the claims FAAB decides, and only those.
  assert.equal(claimHasBid(a, { status: "pending", note: FREE_AGENT_NOTE, bid: 7 }), true);
  assert.equal(claimHasBid(a, { status: "pending", note: null, bid: 0 }), false);
  assert.equal(claimHasBid(a, { status: "pending", note: INSTANT_NOTE, bid: 0 }), false);
  assert.equal(claimHasBid(a, { status: "won", note: null, bid: 7 }), true, "decided: the bid it carried");
  assert.equal(claimHasBid(a, { status: "lost", note: null, bid: 0 }), false);
  assert.deepEqual(faabPoolClaims(a, [{ note: FREE_AGENT_NOTE, id: 1 }, { note: null, id: 2 }]).map((c) => c.id), [1]);
  assert.equal(highBidsShown({ ...a, showHighBids: true }), true, "the league bids, on free agents");
  // The one answer names the system for each player.
  const free = acquisitionOf(a, {}, { nowMs: NOW });
  assert.deepEqual(free, { how: "claim", pool: "free_agents", system: "faab", runsAt: et("2026-06-14T03:00"), waiversUntil: null });
  const held = acquisitionOf(a, { heldUntilMs: NOW + HOUR }, { nowMs: NOW });
  assert.equal(held.how === "claim" && held.system, "rolling");
  assert.equal(held.how === "claim" && held.pool, "waivers");
  assert.equal(rowClaimSystem(a.mode, { how: "claim", system: "faab" }, null), "faab");
  assert.equal(rowClaimSystem(a.mode, { how: "claim", system: "faab" }, "2026-06-12T00:00:00.000Z"), "rolling");

  const b = league({ mode: "faab", freeAgents: "claim", freeAgentSystem: "reverse_standings" });
  assert.equal(claimSystemOf(b, "waivers"), "faab");
  assert.equal(claimSystemOf(b, "free_agents"), "reverse_standings");
  assert.equal(usesFaab(b), true);
  assert.equal(usesRolling(b), false);
  assert.equal(waiverSystemsLine(b), "Waivers: FAAB · Free agents: Reverse standings");
  assert.equal(claimHasBid(b, { status: "pending", note: FREE_AGENT_NOTE, bid: 0 }), false);
  assert.equal(claimHasBid(b, { status: "pending", note: null, bid: 3 }), true);

  // Two priority systems are two systems too.
  assert.equal(splitSystems(league({ mode: "rolling", freeAgents: "claim", freeAgentSystem: "reverse_standings" })), true);
});

test("the free agent system reads nothing where it cannot apply", () => {
  // The same system as the waiver mode is one system.
  const same = league({ mode: "faab", freeAgents: "claim", freeAgentSystem: "faab" });
  assert.equal(splitSystems(same), false);
  assert.equal(claimRowNote(same, "free_agents"), null);
  // Free agents add at once: there is no free agent run for a system to decide, and a claim made by hand goes by the mode.
  const instant = league({ mode: "rolling", freeAgents: "instant", freeAgentSystem: "faab" });
  assert.equal(freeAgentSystemOf(instant), "continual");
  assert.equal(claimSystemOf(instant, "free_agents"), "rolling");
  assert.equal(splitSystems(instant), false);
  assert.equal(usesFaab(instant), false);
  assert.equal(moveTiming(instant, { add: "p", held: false, clock: { nowMs: NOW } }), "now");
  // First come, first served for everything.
  const first = league({ mode: "continual", freeAgents: "claim", freeAgentSystem: "faab", openPickups: true });
  assert.equal(freeAgentSystemOf(first), "continual");
  assert.equal(splitSystems(first), false);
  assert.equal(usesFaab(first), false);
  assert.equal(openPickupsOn(first), false);
  // A settings object from before the choice existed (a cached answer) reads as one system.
  assert.equal(freeAgentSystemOf({ mode: "faab", freeAgents: "claim" } as any), "faab");
  assert.equal(splitSystems({ mode: "rolling", freeAgents: "claim" } as any), false);
  // A stored value the list does not know is the default.
  assert.equal(league({ mode: "faab", freeAgentSystem: "lottery" }).freeAgentSystem, "same");
});

test("claimPoolFor: a hold still running is waivers; a cleared one, or none, is a free agent", () => {
  assert.equal(claimPoolFor(NOW + 1, NOW), "waivers");
  assert.equal(claimPoolFor(NOW, NOW), "free_agents");
  assert.equal(claimPoolFor(null, NOW), "free_agents");
  assert.equal(claimPoolFor(undefined, NOW), "free_agents");
});

// ── Open pickups after the run ──────────────────────────────────────────────────────────────────────────────

const SUN_RUN = et("2026-06-14T03:00");
const weekdayEnd = league({ mode: "faab", freeAgents: "claim", openPickups: true, openUntil: "weekday", openUntilDay: 2, openUntilTime: "12:00" });
const lockEnd = league({ mode: "faab", freeAgents: "claim", openPickups: true });

test("open pickups: the window opens at the chosen day's run and closes on the set day and time", () => {
  assert.equal(openPickupsOn(weekdayEnd), true);
  assert.equal(weekdayEnd.openAfterRunDay, 0, "the league runs on Sunday only, so that is the run");
  // Saturday: last week's window closed on Tuesday.
  const sat = openPickupsWindow(weekdayEnd, { nowMs: et("2026-06-13T12:00") })!;
  assert.deepEqual(sat, { opensAt: et("2026-06-07T03:00"), closesAt: et("2026-06-09T12:00"), open: false, nextOpensAt: SUN_RUN });
  assert.equal(acquisitionOf(weekdayEnd, {}, { nowMs: et("2026-06-13T12:00") }).how, "claim");
  // One minute before the run: still claims. At the run: open.
  assert.equal(freeAgentsOpen(weekdayEnd, { nowMs: SUN_RUN - 60_000 }), false);
  assert.equal(freeAgentsOpen(weekdayEnd, { nowMs: SUN_RUN }), true);
  const sun = openPickupsWindow(weekdayEnd, { nowMs: et("2026-06-14T10:00") })!;
  assert.deepEqual(sun, { opensAt: SUN_RUN, closesAt: et("2026-06-16T12:00"), open: true, nextOpensAt: et("2026-06-21T03:00") });
  assert.deepEqual(acquisitionOf(weekdayEnd, {}, { nowMs: et("2026-06-14T10:00") }), { how: "add", until: et("2026-06-16T12:00") });
  assert.equal(moveTiming(weekdayEnd, { add: "p", held: false, clock: { nowMs: et("2026-06-14T10:00") } }), "now");
  // Tuesday noon on the dot: back to claims at the run.
  assert.equal(freeAgentsOpen(weekdayEnd, { nowMs: et("2026-06-16T11:59") }), true);
  assert.equal(freeAgentsOpen(weekdayEnd, { nowMs: et("2026-06-16T12:00") }), false);
  const wed = acquisitionOf(weekdayEnd, {}, { nowMs: et("2026-06-17T09:00") });
  assert.deepEqual(wed, { how: "claim", pool: "free_agents", system: "faab", runsAt: et("2026-06-21T03:00"), waiversUntil: null });
  assert.equal(moveTiming(weekdayEnd, { add: "p", held: false, clock: { nowMs: et("2026-06-17T09:00") } }), "claim");
  // A caller with no clock never opens the window.
  assert.equal(moveTiming(weekdayEnd, { add: "p", held: false }), "claim");
});

test("open pickups: a player on waivers stays a claim while the window is open, and next-day leagues still queue the add", () => {
  const open = { nowMs: et("2026-06-14T10:00") };
  const held = acquisitionOf(weekdayEnd, { heldUntilMs: et("2026-06-15T09:00") }, open);
  assert.equal(held.how, "claim");
  assert.equal(held.how === "claim" && held.pool, "waivers");
  assert.equal(moveTiming(weekdayEnd, { add: "p", held: true, clock: open }), "claim");
  assert.equal(moveTiming({ ...weekdayEnd, addEffective: "next_day" }, { add: "p", held: false, clock: open }), "deferred");
  assert.equal(weekMoveTiming(weekdayEnd, { locked: true }, { add: "p", held: false, clock: open }), "deferred", "a locked week still holds the move for next week");
});

test("open pickups: ending at the next lineup lock, with the lock the server read", () => {
  const lock = et("2026-06-15T13:05"); // Monday's first pitch
  const win = openPickupsWindow(lockEnd, { nowMs: et("2026-06-14T10:00"), lockAfterOpenMs: lock })!;
  assert.deepEqual(win, { opensAt: SUN_RUN, closesAt: lock, open: true, nextOpensAt: et("2026-06-21T03:00") });
  assert.equal(freeAgentsOpen(lockEnd, { nowMs: lock - 1, lockAfterOpenMs: lock }), true);
  assert.equal(freeAgentsOpen(lockEnd, { nowMs: lock, lockAfterOpenMs: lock }), false);
  // No lock to read (no games on the schedule): the window closes at the end of the run's day, Eastern.
  const none = openPickupsWindow(lockEnd, { nowMs: et("2026-06-14T10:00"), lockAfterOpenMs: null })!;
  assert.equal(none.closesAt, et("2026-06-15T00:00"));
  assert.equal(freeAgentsOpen(lockEnd, { nowMs: et("2026-06-14T23:59") }), true);
  assert.equal(freeAgentsOpen(lockEnd, { nowMs: et("2026-06-15T00:00") }), false);
  // A lock a week away never outlasts the run that opens the next window.
  assert.equal(openPickupsWindow(lockEnd, { nowMs: et("2026-06-14T10:00"), lockAfterOpenMs: et("2026-06-29T13:05") })!.closesAt, et("2026-06-21T03:00"));
});

test("open pickups wait for the run to decide its claims", () => {
  const justAfter = { nowMs: SUN_RUN + 30_000, runPending: true };
  assert.equal(openPickupsWindow(weekdayEnd, justAfter)!.open, false);
  assert.equal(freeAgentsOpen(weekdayEnd, justAfter), false);
  // The add is refused for that minute rather than left as a claim for next week's run.
  assert.equal(pickupWaitProblem(weekdayEnd, {}, justAfter), RUN_PENDING_MESSAGE);
  assert.equal(pickupWaitProblem(weekdayEnd, { heldUntilMs: SUN_RUN + HOUR }, justAfter), null, "a player on waivers is a claim either way");
  assert.equal(pickupWaitProblem(weekdayEnd, {}, { nowMs: SUN_RUN + 30_000, runPending: false }), null);
  assert.equal(pickupWaitProblem(weekdayEnd, {}, { nowMs: et("2026-06-17T09:00"), runPending: true }), null, "outside the window a pending run changes nothing");
  assert.equal(openPickupsStatusLine(weekdayEnd, justAfter), "Open pickups start once this run's claims are decided.");
});

test("open pickups: the day follows the run days, and the switch does nothing where free agents never wait for a run", () => {
  // The stored day is not a run day any more: the first run day takes over, so the window never goes quiet.
  assert.equal(league({ mode: "faab", runDays: [1, 4], openPickups: true, openAfterRunDay: 0 }).openAfterRunDay, 1);
  assert.equal(league({ mode: "faab", runDays: [1, 4], openPickups: true, openAfterRunDay: 4 }).openAfterRunDay, 4);
  // A league that runs every day keeps the day it picked.
  const daily = league({ mode: "faab", runDays: [], openPickups: true, openAfterRunDay: 3, openUntil: "weekday", openUntilDay: 5, openUntilTime: "18:00" });
  assert.equal(daily.openAfterRunDay, 3);
  // Wednesday's run opens it; Thursday's and Friday's runs come and go inside the window.
  assert.deepEqual(openPickupsWindow(daily, { nowMs: et("2026-06-11T09:00") }), { opensAt: et("2026-06-10T03:00"), closesAt: et("2026-06-12T18:00"), open: true, nextOpensAt: et("2026-06-17T03:00") });
  assert.equal(openPickupsOn(league({ mode: "faab", freeAgents: "instant", openPickups: true })), false);
  assert.equal(openPickupsOn(league({ mode: "continual", openPickups: true })), false);
  // With two systems, the window opens the free agent system's pool and no other.
  const split = league({ mode: "rolling", freeAgents: "claim", freeAgentSystem: "faab", openPickups: true, openUntil: "weekday", openUntilDay: 2, openUntilTime: "12:00" });
  assert.deepEqual(acquisitionOf(split, {}, { nowMs: et("2026-06-14T10:00") }), { how: "add", until: et("2026-06-16T12:00") });
  assert.equal(claimSheetMode(split.mode, { how: "add", system: "faab" }, true, null), "continual", "the panel's sheet adds at once while the window is open");
  assert.equal(claimSheetMode(split.mode, { how: "add", system: "faab" }, true, "2026-06-15T00:00:00.000Z"), "rolling");
  assert.equal(claimSheetMode(split.mode, { how: "claim", system: "faab" }, false, null), "faab");
});

test("open pickups in words: the rule, and where the window stands", () => {
  assert.equal(openPickupsRuleText(weekdayEnd), "After the Sun run, free agents are first come, first served until Tue at 12:00 PM Eastern. Then they go back to claims at the run.");
  assert.equal(openPickupsRuleText(lockEnd), "After the Sun run, free agents are first come, first served until the next lineup lock. Then they go back to claims at the run.");
  assert.equal(openPickupsStatusLine(weekdayEnd, { nowMs: et("2026-06-14T10:00") }), "Open pickups: free agents are first come, first served until Tue 12:00 PM ET.");
  assert.equal(openPickupsStatusLine(weekdayEnd, { nowMs: et("2026-06-17T09:00") }), "Free agents are claims at the run. Open pickups start after the run Sun 3:00 AM ET.");
  for (const line of [openPickupsRuleText(weekdayEnd)!, openPickupsRuleText(lockEnd)!, RUN_PENDING_MESSAGE]) assert.ok(!line.includes("—"), "no em-dash");
  // The waiver job ticks every 15 minutes, so the wait is never promised as a minute.
  assert.ok(!RUN_PENDING_MESSAGE.includes("a minute") && RUN_PENDING_MESSAGE.includes("15 minutes"), RUN_PENDING_MESSAGE);
});

test("validateWaiverSettings checks each new setting, and still takes a section with none of them", () => {
  assert.equal(validateWaiverSettings(stored("faab", "claim").waivers), null);
  assert.equal(validateWaiverSettings({ freeAgentSystem: "rolling", openPickups: true, openAfterRunDay: 0, openUntil: "weekday", openUntilDay: 2, openUntilTime: "12:00" }), null);
  assert.match(String(validateWaiverSettings({ freeAgentSystem: "continual" })), /Free Agent System/);
  assert.match(String(validateWaiverSettings({ openPickups: "yes" })), /Open Pickups After the Run/);
  assert.match(String(validateWaiverSettings({ openAfterRunDay: 7 })), /Open Pickups Start After/);
  assert.match(String(validateWaiverSettings({ openUntil: "never" })), /Open Pickups End/);
  assert.match(String(validateWaiverSettings({ openUntilDay: -1 })), /Open Pickups End Day/);
  assert.match(String(validateWaiverSettings({ openUntilTime: "noon" })), /Open Pickups End Time/);
});

// ── League Settings one setting at a time, and the rules a manager reads ────────────────────────────────────

const settingsLeague = (waivers: Record<string, unknown>): SettingsLeague => ({ kind: "dynasty", leagueType: "dynasty", state: "in_season", teamCount: 12, settings: { waivers } });
const settingKeys = (waivers: Record<string, unknown>) => settingsCatalog(settingsFacts(settingsLeague(waivers))).flatMap((g) => g.sections.flatMap((s) => s.fields.map((f) => f.key)));
const NEW_KEYS = ["waivers.freeAgentSystem", "waivers.openPickups", "waivers.openAfterRunDay", "waivers.openUntil", "waivers.openUntilDay", "waivers.openUntilTime"];

test("League Settings offers the free agent system and open pickups only where free agents wait for the run", () => {
  for (const key of NEW_KEYS) assert.ok(SETTING_FIELDS.some((f) => f.key === key), key);
  const claim = settingKeys({ mode: "faab", freeAgents: "claim" });
  assert.ok(claim.includes("waivers.freeAgentSystem") && claim.includes("waivers.openPickups"));
  assert.ok(!claim.includes("waivers.openAfterRunDay") && !claim.includes("waivers.openUntil") && !claim.includes("waivers.addEffective"), "the window's own settings wait for the switch");
  for (const w of [{ mode: "faab", freeAgents: "instant" }, { mode: "continual" }]) for (const key of NEW_KEYS) assert.ok(!settingKeys(w).includes(key), `${w.mode}: ${key}`);
  const open = settingKeys({ mode: "faab", freeAgents: "claim", openPickups: true });
  assert.ok(open.includes("waivers.openAfterRunDay") && open.includes("waivers.openUntil") && open.includes("waivers.addEffective"), "an open pickup is an instant add, so when it lands is offered");
  assert.ok(!open.includes("waivers.openUntilDay") && !open.includes("waivers.openUntilTime"));
  const weekday = settingKeys({ mode: "faab", freeAgents: "claim", openPickups: true, openUntil: "weekday" });
  assert.ok(weekday.includes("waivers.openUntilDay") && weekday.includes("waivers.openUntilTime"));
  // FAAB's own settings show when either system bids.
  const faabForFreeAgents = settingKeys({ mode: "rolling", freeAgents: "claim", freeAgentSystem: "faab" });
  assert.ok(faabForFreeAgents.includes("faab.budget") && faabForFreeAgents.includes("waivers.minBid") && faabForFreeAgents.includes("waivers.showHighBids"));
  assert.ok(!settingKeys({ mode: "rolling", freeAgents: "claim" }).includes("faab.budget"));
});

test("League Settings takes each new setting's value, and the open day is one of the run days", () => {
  const f = settingsFacts(settingsLeague({ mode: "rolling", freeAgents: "claim", openPickups: true, runDays: [0, 3] }));
  assert.deepEqual(checkSettingChanges([{ key: "waivers.freeAgentSystem", value: "faab" }], f), { changes: [{ key: "waivers.freeAgentSystem", value: "faab" }] });
  assert.deepEqual(checkSettingChanges([{ key: "waivers.openAfterRunDay", value: 3 }], f), { changes: [{ key: "waivers.openAfterRunDay", value: 3 }] });
  assert.ok("problems" in checkSettingChanges([{ key: "waivers.openAfterRunDay", value: 5 }], f) || !("changes" in checkSettingChanges([{ key: "waivers.openAfterRunDay", value: 5 }], f)), "Friday is not a run day");
  assert.ok(!("changes" in checkSettingChanges([{ key: "waivers.freeAgentSystem", value: "continual" }], f)));
  assert.deepEqual(checkSettingChanges([{ key: "waivers.openUntilTime", value: "18:30" }], settingsFacts(settingsLeague({ mode: "faab", freeAgents: "claim", openPickups: true, openUntil: "weekday" }))), { changes: [{ key: "waivers.openUntilTime", value: "18:30" }] });
});

test("the rules summary says nothing new for a league on one system, and one line each for the free agent system and open pickups", () => {
  const opts = { leagueType: "dynasty", teamCount: 12 };
  const labels = (waivers: Record<string, unknown>) => rulesSummary({ waivers }, opts).map((l) => l.label);
  for (const b of BEFORE) {
    const got = labels(stored(b.mode, b.freeAgents).waivers);
    assert.ok(!got.includes(SETTINGS_HELP.freeAgentSystem.label) && !got.includes(SETTINGS_HELP.openPickups.label), `${b.mode} / ${b.freeAgents}`);
  }
  const lines = rulesSummary({ waivers: { mode: "rolling", freeAgents: "claim", freeAgentSystem: "faab", runDays: [0], openPickups: true, openUntil: "weekday", openUntilDay: 2, openUntilTime: "12:00" } }, opts);
  const fa = lines.find((l) => l.label === SETTINGS_HELP.freeAgentSystem.label)!;
  assert.equal(fa.value, "FAAB, $100");
  assert.match(String(fa.detail), /players on waivers go by the waiver mode/);
  const open = lines.find((l) => l.label === SETTINGS_HELP.openPickups.label)!;
  assert.equal(open.detail, "After the Sun run, free agents are first come, first served until Tue at 12:00 PM Eastern. Then they go back to claims at the run");
  assert.equal(lines.find((l) => l.label === "Waiver Mode")!.value, "Rolling Priority");
});

test("moveBidSystem: only a claim carries a bid; an add at once or a queued move asks for none (waivers audit, Dec 26 2026)", async () => {
  const { moveBidSystem } = await import("./waivers");
  const instantFaab = resolveWaiverSettings({ waivers: { mode: "faab", freeAgents: "instant" } }, "dynasty");
  assert.equal(moveBidSystem(instantFaab, "now", "free_agents"), "continual", "Discord's card asked for a bid before an add at once");
  assert.equal(moveBidSystem(instantFaab, "deferred", "free_agents"), "continual");
  assert.equal(moveBidSystem(instantFaab, "claim", "waivers"), "faab", "a player on waivers is still a FAAB claim");
  const split = resolveWaiverSettings({ waivers: { mode: "rolling", freeAgentSystem: "faab" } }, "dynasty");
  assert.equal(moveBidSystem(split, "claim", "free_agents"), "faab");
  assert.equal(moveBidSystem(split, "claim", "waivers"), "rolling");
});
