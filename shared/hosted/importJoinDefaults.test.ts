/**
 * A league brought over from another host WITH its rosters starts claim link only: Open Join off, so nobody holding one shared link can take another manager's loaded team.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { seatAnswer, withImportedJoinDefaults } from "./join";
import { withImportedKeeperDefaults } from "./keeperCost";

test("an import with rosters saves Open Join off; the rest of the settings stay as they were", () => {
  const s = withImportedJoinDefaults(withImportedKeeperDefaults({ scoring: { format: "h2h_points" }, keepers: { count: 3 } }, "keeper"), true);
  assert.deepEqual(s.membership, { openJoin: false });
  assert.deepEqual(s.scoring, { format: "h2h_points" });
  assert.equal((s as any).keepers.late, "keep_top", "the keeper default still lands beside it");
  // Other membership keys an import carries are kept.
  assert.deepEqual(withImportedJoinDefaults({ membership: { multiTeam: true } }, true).membership, { multiTeam: true, openJoin: false });
  // The invite link then seats nobody; each team's claim link does.
  const facts = { kind: "dynasty", state: "setup", openJoin: s.membership!.openJoin !== false, draftStatuses: [], openSeats: 10 } as any;
  assert.equal(seatAnswer("join", facts).ok, false);
  assert.equal(seatAnswer("claim", facts).ok, true);
});

test("no rosters, or a choice already in the settings, is left alone", () => {
  const empty = { scoring: { format: "roto_5x5" } };
  assert.equal(withImportedJoinDefaults(empty, false), empty, "a league that drafts fresh rosters keeps the shared link");
  const chosen = { membership: { openJoin: true } };
  assert.equal(withImportedJoinDefaults(chosen, true), chosen);
  const off = { membership: { openJoin: false, maxMembers: 12 } };
  assert.equal(withImportedJoinDefaults(off, true), off);
});
