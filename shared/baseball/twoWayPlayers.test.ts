/**
 * Whether a host's record names one side of a two-way player (namesTwoWaySide): one such roster row or pick means the
 * league lists his sides apart. Prod roster names, Nov 10 2026: Yahoo "(Batter)" / "(Pitcher)" everywhere, a Fantrax
 * league either "Ohtani-H" / "Ohtani-P" or one "Shohei Ohtani".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { TWO_WAY_PLAYERS } from "./twoWayPlayers";
import {
  namesTwoWaySide, oneRowTwoWayPartners, teamsWithTwoWayPartners, twoWayRowDollars, twoWayListing, twoWayPartnerRows,
  twoWaySideName,
} from "./twoWayListings";

test("namesTwoWaySide: a side-pinned name on a registry player; a combined name, another player or no player is not", () => {
  const [ohtani] = TWO_WAY_PLAYERS;
  assert.equal(namesTwoWaySide(ohtani.hitterId, "Shohei Ohtani (Batter)"), true);
  assert.equal(namesTwoWaySide(ohtani.pitcherId, "Shohei Ohtani (Pitcher)"), true);
  assert.equal(namesTwoWaySide(ohtani.hitterId, "Shohei Ohtani-H"), true);
  assert.equal(namesTwoWaySide(ohtani.pitcherId, "Ohtani-P, Shohei"), true);
  assert.equal(namesTwoWaySide(ohtani.pitcherId, "Shohei Ohtani"), false, "a league that lists him once");
  assert.equal(namesTwoWaySide("someone-else", "Shohei Ohtani-H"), false);
  assert.equal(namesTwoWaySide(null, "Shohei Ohtani-H"), false);
  assert.equal(namesTwoWaySide(ohtani.hitterId, null), false);
});

test("twoWayListing: one side-pinned row anywhere in the league is \"two\"; combined names, other players or none are \"one\"", () => {
  const [ohtani] = TWO_WAY_PLAYERS;
  assert.equal(twoWayListing([{ playerId: ohtani.pitcherId, playerName: "Shohei Ohtani" }, { playerId: "judge", playerName: "Aaron Judge" }]), "one");
  assert.equal(twoWayListing([{ playerId: "judge", playerName: "Aaron Judge" }, { playerId: ohtani.hitterId, playerName: "Ohtani-H, Shohei" }]), "two");
  assert.equal(twoWayListing([{ playerId: null, playerName: "Ohtani-P, Shohei" }]), "one", "an unlinked row says nothing");
  assert.equal(twoWayListing([]), "one");
});

test("twoWayPartnerRows: each row holding one side gets the other side's id, unless a row already holds it", () => {
  const [ohtani] = TWO_WAY_PLAYERS;
  type Row = { team: string; id: string | null; name: string };
  const once: Row[] = [{ team: "X", id: ohtani.pitcherId, name: "Ohtani, Shohei" }, { team: "Y", id: "judge", name: "Aaron Judge" }, { team: "Y", id: null, name: "Nobody" }];
  assert.deepEqual(twoWayPartnerRows(once, (r) => r.id).map(({ row, partnerId }) => [row.team, partnerId]), [["X", ohtani.hitterId]]);

  const apart: Row[] = [{ team: "X", id: ohtani.hitterId, name: "Ohtani-H, Shohei" }, { team: "Y", id: ohtani.pitcherId, name: "Ohtani-P, Shohei" }];
  assert.deepEqual(twoWayPartnerRows(apart, (r) => r.id), [], "both sides held: nothing added");

  // A doubled row gives a doubled partner; a row left out by `mirrors` still counts as held.
  const doubled: Row[] = [{ team: "X", id: ohtani.hitterId, name: "Shohei Ohtani" }, { team: "X", id: ohtani.hitterId, name: "Shohei Ohtani" }];
  assert.equal(twoWayPartnerRows(doubled, (r) => r.id).length, 2);
  const pinnedElsewhere: Row[] = [{ team: "X", id: ohtani.hitterId, name: "Shohei Ohtani DH" }, { team: "Y", id: "judge", name: "Aaron Judge" }];
  assert.deepEqual(twoWayPartnerRows(pinnedElsewhere, (r) => r.id, (r) => !/DH$/.test(r.name)), []);

  // Plain ids work too (the free-agent and waiver reads pass a list of ids).
  assert.deepEqual(twoWayPartnerRows([ohtani.hitterId, "judge"], (id) => id).map((p) => p.partnerId), [ohtani.pitcherId]);
});

test("teamsWithTwoWayPartners: listed once, the other side joins the holder's team; listed apart (here or elsewhere), nothing moves", () => {
  const [ohtani] = TWO_WAY_PLAYERS;
  type Row = { playerId: string | null; playerName: string | null; added?: true };
  const add = (row: Row, partnerId: string): Row => ({ playerId: partnerId, playerName: twoWaySideName(partnerId), added: true });
  const once = teamsWithTwoWayPartners<Row>([[{ playerId: ohtani.pitcherId, playerName: "Ohtani, Shohei" }], [{ playerId: "soto", playerName: "Juan Soto" }]], add);
  assert.deepEqual(once, [[{ playerId: ohtani.pitcherId, playerName: "Ohtani, Shohei" }, { playerId: ohtani.hitterId, playerName: "Shohei Ohtani DH", added: true }], [{ playerId: "soto", playerName: "Juan Soto" }]]);
  const apart = teamsWithTwoWayPartners<Row>([[{ playerId: ohtani.hitterId, playerName: "Ohtani-H, Shohei" }]], add, [{ playerId: ohtani.pitcherId, playerName: "Ohtani-P, Shohei" }]);
  assert.deepEqual(apart, [[{ playerId: ohtani.hitterId, playerName: "Ohtani-H, Shohei" }]]);
  assert.equal(twoWaySideName(ohtani.pitcherId), "Shohei Ohtani SP");
  assert.equal(twoWaySideName(ohtani.mlbamId), null);
  assert.equal(twoWaySideName("judge"), null);
});

test("one row's dollars: listed once, Ohtani's one row is DH $ + SP $; listed twice, each side keeps its own", () => {
  const [ohtani] = TWO_WAY_PLAYERS;
  const usd: Record<string, number> = { [ohtani.hitterId]: 30, [ohtani.pitcherId]: 12.6, judge: 40 };
  const dollarsOf = (id: string) => usd[id] ?? null;
  const row = (id: string, rows: Map<string, string>) => twoWayRowDollars(id, dollarsOf(id), rows, dollarsOf);

  const once = oneRowTwoWayPartners([{ playerId: ohtani.pitcherId, playerName: "Ohtani, Shohei" }, { playerId: "judge", playerName: "Aaron Judge" }]);
  assert.deepEqual([...once], [[ohtani.pitcherId, ohtani.hitterId], [ohtani.hitterId, ohtani.pitcherId]], "either record stands for both");
  assert.equal(row(ohtani.hitterId, once), 42.6, "his hitter record (the Players board's row) too");
  assert.equal(row(ohtani.pitcherId, once), 42.6, "30 + 12.6");
  assert.equal(row("judge", once), 40);

  const twice = oneRowTwoWayPartners([{ playerId: ohtani.hitterId, playerName: "Ohtani-H, Shohei" }, { playerId: ohtani.pitcherId, playerName: "Ohtani-P, Shohei" }]);
  assert.equal(twice.size, 0);
  assert.deepEqual([row(ohtani.hitterId, twice), row(ohtani.pitcherId, twice)], [30, 12.6]);

  assert.equal(twoWayRowDollars(ohtani.pitcherId, null, once, () => null), null, "neither side priced");
  assert.equal(twoWayRowDollars(ohtani.pitcherId, null, once, dollarsOf), 30, "one side priced");
});
