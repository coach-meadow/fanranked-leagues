/**
 * The Propose Trade builder's checks (trade flow respec, Dec 14 2026, board D-Build): blockers hold Send and say the
 * fix, warnings and OK lines never hold it, and the send button reads "Fix N Problems to Send" until they clear.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { builderChecks, problemCount, sendButtonLabel, salaryNumber, type CheckInput } from "./tradeBuilderChecks";

const names: Record<string, string> = { A: "Riverside Rockets", B: "Harbor Hawks" };
const base = (over: Partial<CheckInput> = {}): CheckInput => ({
  preview: null, teams: ["A", "B"], me: "A", fname: (id) => names[id] ?? id, season: 2027, settings: {}, window: { open: true },
  forOthers: false, editing: false, noManager: new Set(), hasAssets: true, receivesNothing: [], givesNothing: [], ...over,
});
const byTone = (checks: ReturnType<typeof builderChecks>, tone: string) => checks.filter((c) => c.tone === tone);

test("a team over the cap is a blocker with the fix, and it names the team whose roster holds the fix", () => {
  const checks = builderChecks(base({ preview: { problems: ["Harbor Hawks would be $31 over the cap"], after: [], rosters: [] } }));
  const [cap] = byTone(checks, "block");
  assert.equal(cap.title, "Harbor Hawks would be $31 over the 2027 cap.");
  assert.equal(cap.text, "Take back $31 or more of their salary, or send less.");
  assert.equal(cap.fixTeam, "B");
  assert.equal(problemCount(checks), 1);
  const mine = byTone(builderChecks(base({ preview: { problems: ["Riverside Rockets would be $5 over the cap"] } })), "block")[0];
  assert.equal(mine.text, "Send $5 or more of your salary, or take back less.");
  assert.equal(mine.fixTeam, "A");
});

test("the server's own blocker list wins when the preview sends one (the engine slice): its sentence, its fix, the team", () => {
  const checks = builderChecks(base({
    preview: { problems: ["Harbor Hawks would be $31 over the cap"], blockers: [{ kind: "cap", message: "Harbor Hawks would be $31 over the cap", fix: "Take back $31 or more of their salary, or send less.", franchiseId: "B" }, { kind: "faab", message: "Riverside Rockets has $50 FAAB left, not the $60 FAAB this trade sends.", franchiseId: "A" }] },
    window: { open: false, message: "Trades are closed." },
  }));
  const blocks = byTone(checks, "block");
  assert.deepEqual(blocks.map((b) => b.title), ["Harbor Hawks would be $31 over the 2027 cap.", "Riverside Rockets has $50 FAAB left, not the $60 FAAB this trade sends."]);
  assert.equal(blocks[0].text, "Take back $31 or more of their salary, or send less.");
  assert.equal(blocks[0].fixTeam, "B");
  assert.equal(blocks[1].fixTeam, undefined);
  const roster = byTone(builderChecks(base({ preview: { blockers: [{ kind: "roster", message: "You would be over the roster limit", franchiseId: "A" }], rosters: [{ franchiseId: "A", active: 23, max: 23, after: 25, dropsNeeded: 2 }] } })), "block")[0];
  assert.equal(roster.pickDrops, 2, "your own roster blocker opens the drop list");
  assert.equal(problemCount(builderChecks(base({ editing: true, preview: { blockers: [{ kind: "deadline", message: "Trades are closed" }] } }))), 0);
});

test("any other refusal the preview names blocks as written", () => {
  const [p] = byTone(builderChecks(base({ preview: { problems: ["Retained salary can run 2 seasons at most"] } })), "block");
  assert.equal(p.title, "Retained salary can run 2 seasons at most.");
  assert.equal(p.fixTeam, undefined);
});

test("going over your own roster limit blocks until the drops are picked; the other team picks theirs on accepting", () => {
  const over = builderChecks(base({ preview: { rosters: [{ franchiseId: "A", active: 23, max: 23, after: 24, dropsNeeded: 1 }, { franchiseId: "B", active: 23, max: 23, after: 22 }] } }));
  const [drop] = byTone(over, "block");
  assert.equal(drop.pickDrops, 1);
  assert.equal(drop.title, "You would have 24 of 23 active.");
  assert.equal(drop.text, "Pick 1 player to drop.");
  const theirs = builderChecks(base({ preview: { rosters: [{ franchiseId: "A", active: 23, max: 23, after: 22 }, { franchiseId: "B", active: 23, max: 23, after: 24, dropsNeeded: 1 }] } }));
  assert.equal(problemCount(theirs), 0, "the other team's drop never holds the offer");
  assert.ok(theirs.some((c) => c.tone === "ok" && c.text === "Harbor Hawks goes to 24 of 23 and picks a drop on accepting."));
});

test("OK lines: the cap room before and after, and both rosters the same size", () => {
  const checks = builderChecks(base({
    preview: { after: [{ franchiseId: "A", room: 13 }, { franchiseId: "B", room: 2 }], rosters: [{ franchiseId: "A", active: 23, max: 23, after: 23 }, { franchiseId: "B", active: 23, max: 23, after: 23 }] },
    capBefore: (id) => (id === "A" ? -9 : null),
  }));
  assert.deepEqual(byTone(checks, "ok").map((c) => c.text), ["Your cap room: −$9 → +$13", "Both rosters stay at 23 of 23. No drops."]);
  assert.equal(problemCount(checks), 0);
});

test("a team with no manager is a warning, never a blocker", () => {
  const [w] = byTone(builderChecks(base({ noManager: new Set(["B"]) })), "warn");
  assert.equal(w.title, "Harbor Hawks has no manager yet.");
  assert.match(w.text ?? "", /^Nobody can answer this offer until someone claims the team/);
});

test("trading closed or a locked team blocks a manager's offer; the commissioner between other teams is only told", () => {
  const closed = { open: false, message: "Trades are closed until the season starts." };
  assert.equal(byTone(builderChecks(base({ window: closed })), "block")[0].title, "Trades are closed until the season starts.");
  const forOthers = builderChecks(base({ me: null, window: closed, forOthers: true }));
  assert.equal(problemCount(forOthers), 0);
  assert.equal(byTone(forOthers, "warn").length, 1);
  const locked = builderChecks(base({ settings: { teamLocks: { B: { by: "commissioner" } } } }));
  assert.match(byTone(locked, "block")[0]?.title ?? "", /^Harbor Hawks is locked by the commissioner/);
  assert.equal(problemCount(builderChecks(base({ window: closed, editing: true }))), 0, "an edit of a sent offer is not held by the window");
});

test("the send button: held with the count while a blocker stands, else the act in Title Case", () => {
  const label = (o: Partial<Parameters<typeof sendButtonLabel>[0]>) => sendButtonLabel({ problems: 0, busy: false, confirm: false, counter: false, edit: false, teamsToAsk: 1, ...o });
  assert.equal(label({ problems: 1 }), "Fix 1 Problem to Send");
  assert.equal(label({ problems: 2, counter: true }), "Fix 2 Problems to Send");
  assert.equal(label({}), "Send Offer");
  assert.equal(label({ counter: true }), "Send Counter");
  assert.equal(label({ edit: true }), "Save Changes");
  assert.equal(label({ teamsToAsk: 2 }), "Send to 2 Teams");
  assert.equal(label({ confirm: true }), "Send Anyway");
});

test("a salary cell reads as a number; a keeper pick has none", () => {
  assert.equal(salaryNumber({ kind: "salary", cell: "$1,250" }), 1250);
  assert.equal(salaryNumber({ kind: "salary", cell: "$32" }), 32);
  assert.equal(salaryNumber({ kind: "pick", cell: "Rd 14" }), null);
  assert.equal(salaryNumber(null), null);
});
