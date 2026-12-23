/** Co-managers' rules (shared/hosted/coManagers.ts), and the one owner function every membership check reads. */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  coManagerInviteCode, coManagerJoinRefusal, coManagersLine, coManagersOf, isCoManager, isTeamManager, isTeamOwner, MAX_CO_MANAGERS,
  mayEditCoManagers, noticeReachesCoManagers, teamManagerIds, CO_MANAGER_CODE_RE,
} from "./coManagers";

const team = { id: "t1", userId: "sam", coManagerUserIds: ["cal", "dee"] };
const plain = { id: "t2", userId: "bob" };
const open = { id: "t3", userId: null, coManagerUserIds: ["ghost"] };

test("isTeamManager: the owner and each co-manager; nobody manages an open team; a row without the field reads as before", () => {
  assert.equal(isTeamManager(team, "sam"), true);
  assert.equal(isTeamManager(team, "cal"), true);
  assert.equal(isTeamManager(team, "dee"), true);
  assert.equal(isTeamManager(team, "bob"), false);
  assert.equal(isTeamManager(plain, "bob"), true);
  assert.equal(isTeamManager(plain, "sam"), false);
  assert.equal(isTeamManager(open, "ghost"), false, "an open team has no managers, whatever rows are left");
  assert.equal(isTeamManager(team, null), false);
  assert.deepEqual(teamManagerIds(team), ["sam", "cal", "dee"]);
  assert.deepEqual(teamManagerIds(open), []);
  assert.deepEqual(coManagersOf({ userId: "sam", coManagerUserIds: ["sam", "cal"] }), ["cal"], "the owner is never their own co-manager");
});

test("owner and co-manager are told apart; only the owner or the commissioner edits", () => {
  assert.equal(isTeamOwner(team, "sam"), true);
  assert.equal(isTeamOwner(team, "cal"), false);
  assert.equal(isCoManager(team, "cal"), true);
  assert.equal(isCoManager(team, "sam"), false);
  assert.equal(mayEditCoManagers({ isOwner: true, isCommissioner: false }), true);
  assert.equal(mayEditCoManagers({ isOwner: false, isCommissioner: true }), true);
  assert.equal(mayEditCoManagers({ isOwner: false, isCommissioner: false }), false);
});

test("joining: an open team, the owner, a full team and someone with another team are refused; multiTeam lets the last one in", () => {
  const franchises = [{ id: "a", userId: "sam" }, { id: "b", userId: "bob" }, { id: "c", userId: null }];
  const join = (t: any, userId: string, multiTeam = false, list: any[] = franchises) => coManagerJoinRefusal({ team: t, franchises: list, userId, multiTeam })?.code ?? null;
  assert.equal(join(franchises[0], "cal"), null);
  assert.equal(join(franchises[2], "cal"), "team_open");
  assert.equal(join(franchises[0], "sam"), "already_owner");
  assert.equal(join(franchises[0], "bob"), "has_team");
  assert.equal(join(franchises[0], "bob", true), null);
  const full = { id: "a", userId: "sam", coManagerUserIds: Array.from({ length: MAX_CO_MANAGERS }, (_, i) => `co${i}`) };
  assert.equal(join(full, "cal", false, [full]), "team_full");
  assert.equal(join(full, "co0", false, [full]), null, "already on the team is not a refusal: the accept answers it as done");
  const coElsewhere = [{ id: "a", userId: "sam" }, { id: "b", userId: "bob", coManagerUserIds: ["cal"] }];
  assert.equal(join(coElsewhere[0], "cal", false, coElsewhere), "has_team", "co-managing another team counts as running one");
});

test("alerts: tagged team notices and team-wide types reach co-managers; commissioner notices, personal ones and copies never do", () => {
  assert.equal(noticeReachesCoManagers("trade_offered", { forFranchiseId: "a" }), true);
  assert.equal(noticeReachesCoManagers("on_the_clock", {}), true);
  assert.equal(noticeReachesCoManagers("dues_paid", { forFranchiseId: "a", forCommissioner: true }), false);
  assert.equal(noticeReachesCoManagers("seat_opened", {}), false);
  assert.equal(noticeReachesCoManagers("co_commissioner_named", {}), false);
  assert.equal(noticeReachesCoManagers("rollover_failed", {}), false);
  assert.equal(noticeReachesCoManagers("on_the_clock", { coManagerCopyOf: "n1" }), false);
});

test("invite codes and the co-managers line", () => {
  const code = coManagerInviteCode("0123456789ABCDEFFF");
  assert.equal(code, "cm0123456789abcd");
  assert.match(code, CO_MANAGER_CODE_RE);
  assert.equal(coManagersLine([]), null);
  assert.equal(coManagersLine(["Ann"]), "With Ann");
  assert.equal(coManagersLine(["Ann", "Bo"]), "With Ann and Bo");
});
