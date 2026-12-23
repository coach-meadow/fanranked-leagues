/**
 * A placeholder where a manager's name goes. League History shows no name for it, on the website and in the app alike (both read
 * franchiseHistoryOf), so the row falls back to its team's name, as a row whose seasons name no manager always has.
 * Who is one manager does not change: the rows, their keys and their seasons are what they were.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { franchiseHistoryOf, managerNameOf, teamsList, type FranchiseSeasonInput } from "./franchiseHistory";

test("managerNameOf: blanks, hidden values, Unknown and placeholders name nobody; a real name stays as written", () => {
  for (const v of [null, undefined, "", "  ", "none", "None", "NONE", "(none)", "null", "NULL", "n/a", "N/A", "undefined", "-", "--", "---", "--hidden--", "Unknown"]) {
    assert.equal(managerNameOf(v), null, JSON.stringify(v));
  }
  for (const v of ["Ann", "Nonesuch", "Noneya", "Nala", "N/A Bombers", "Al-Rashid", "D.J."]) assert.equal(managerNameOf(v), v);
  assert.equal(managerNameOf("  Ann "), "Ann", "trimmed, as the import's cleaner trims");
});

const al = (rank: number, name: string, franchiseId: string | null, manager: string | null) => ({ rank, name, franchiseId, line: "6-6", manager });
const season = (y: number, standings: ReturnType<typeof al>[]): FranchiseSeasonInput => ({
  season: y, source: "yahoo", archive: { standings, awards: { champion: null, championName: standings[0].name, imported: true, source: "yahoo" } },
  detail: [], standings: null, finals: [], finalsFrom: null, unlinked: new Map(),
});

test("a former manager stored as \"none\" reads as their team, with the same row, key and seasons as before", () => {
  const current = [{ id: "X", name: "Xmen" }, { id: "Y", name: "Yaks", manager: "none" }];
  const seasons = [2020, 2021, 2022].map((y) => season(y, [al(1, "Xmen", "X", "Ann"), al(2, "Yaks", "Y", "Cy"), al(3, y === 2020 ? "Kitty Kats" : "KittyCat Thunder", null, "none")]));
  const h = franchiseHistoryOf({ current, aliases: {}, playoffTeams: null, seasons });
  const list = teamsList(h, true);
  assert.equal(list.former.length, 1, "one former manager, as before: the stored nickname still joins the seasons");
  const kit = list.former[0];
  assert.deepEqual([kit.key, kit.name, kit.teamName, kit.seasons, kit.teamNames.map((t) => t.name)], ["m:none", "KittyCat Thunder", "KittyCat Thunder", 3, ["KittyCat Thunder", "KittyCat Thunder", "Kitty Kats"]]);
  assert.deepEqual(h.seasons[kit.key].map((l) => l.manager), [null, null, null], "no season line names \"none\" either");
  assert.ok(!h.teams.some((t) => t.name === "none"));
  // A current franchise whose seat says "none" reads its seasons' nickname instead; a real seat name still leads.
  assert.deepEqual(list.teams.map((t) => [t.key, t.name]), [["X", "Ann"], ["Y", "Cy"]]);
});

test("who is one manager is unchanged: imported teams under their own ids still join on the stored nickname", () => {
  // Each season's team carries its provider id ("yh:<team key>"), so only the nickname can join them, as it did before.
  const seasons = [2020, 2021, 2022].map((y) => season(y, [al(1, "Xmen", "X", "Ann"), al(2, "KittyCat Thunder", `yh:${y}.l.1.t.2`, "none")]));
  const former = teamsList(franchiseHistoryOf({ current: [{ id: "X", name: "Xmen" }], aliases: {}, playoffTeams: null, seasons }), true).former;
  assert.deepEqual(former.map((r) => [r.key, r.name, r.seasons]), [["m:none", "KittyCat Thunder", 3]]);
});

test("each placeholder spelling, and a team whose seasons name nobody, falls back to the team name", () => {
  for (const manager of ["null", "N/A", "-", "(none)", null]) {
    const h = franchiseHistoryOf({ current: [{ id: "X", name: "Xmen" }], aliases: {}, playoffTeams: null, seasons: [season(2021, [al(1, "Xmen", "X", "Ann"), al(2, "Green Monster Inc.", null, manager)])] });
    const former = teamsList(h, true).former;
    assert.deepEqual(former.map((r) => [r.name, r.teamName, r.seasons]), [["Green Monster Inc.", "Green Monster Inc.", 1]], String(manager));
    assert.equal(h.seasons[former[0].key][0].manager, null);
  }
});

test("a real nickname still names its row and its season lines", () => {
  const h = franchiseHistoryOf({ current: [{ id: "X", name: "Xmen" }], aliases: {}, playoffTeams: null, seasons: [season(2021, [al(1, "Xmen", "X", "Ann"), al(2, "Old Club", null, "Gus")])] });
  const gus = teamsList(h, true).former[0];
  assert.deepEqual([gus.key, gus.name, h.seasons[gus.key][0].manager], ["m:gus", "Gus", "Gus"]);
});
