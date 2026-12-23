/** Win Lines: lines from finished weeks in leagues like this one, against the team's live week. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { appendStatEvents } from "./scoring/ledger";
import { resetDayTotalsCache } from "./seasonEngine";
import { winLinesView, resetWinLinesCache } from "./winLines";
import { etDate } from "./scoring/statSync";
import { resetSchemaProbe } from "./schemaProbe";

let uniq = 9400;
const shift = (iso: string, days: number) => { const t = new Date(`${iso}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + days); return t.toISOString().slice(0, 10); };
const SETTINGS = { scoring: { format: "h2h_categories", categories: ["SB", "HR"] }, roster: { slots: { OF: 1, BN: 1 } } };

async function league(db: any, name: string, extra: any = {}) {
  const today = etDate(Date.now());
  const [l] = await db.insert(hostedLeagues).values({ name, commissionerUserId: "c", teamCount: 2, seasonYear: Number(today.slice(0, 4)), inviteCode: `wl-${uniq++}`, state: "in_season", kind: "dynasty", settings: SETTINGS, ...extra }).returning();
  const fs: any[] = [];
  for (let i = 0; i < 2; i++) fs.push((await db.insert(hostedFranchises).values({ leagueId: l.id, name: `${name}${i}`, userId: `${name}u${i}`, claimToken: `wl-${uniq}-${i}`, draftPosition: i + 1 }).returning())[0]);
  return { l, fs };
}

test("head to head: lines from finished seven-day weeks, today's pace, the closest call", async () => {
  resetSchemaProbe(); resetDayTotalsCache(); resetWinLinesCache();
  const { db, client } = await createTestDb();
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('wl-1','Speed Guy','AZ','{OF}'), ('wl-2','Power Guy','NYY','{OF}')`);
  const today = etDate(Date.now());
  // A peer league with 25 finished weeks: SB totals 0..49 and HR 10..59 across both sides.
  const peer = await league(db, "P");
  for (let w = 0; w < 25; w++) {
    const s = shift("2020-03-30", w * 7);
    await db.insert(hostedMatchups).values({ leagueId: peer.l.id, week: w + 1, franchiseA: peer.fs[0].id, franchiseB: peer.fs[1].id, startsOn: s, endsOn: shift(s, 6), status: "final",
      result: { kind: "h2h_categories", wins: 1, losses: 1, ties: 0, perCategory: [{ cat: "SB", a: 2 * w, b: 2 * w + 1, winner: "b" }, { cat: "HR", a: 10 + 2 * w, b: 11 + 2 * w, winner: "b" }] } });
  }
  // A sample league never feeds the lines, and neither does a three-day week.
  const sample = await league(db, "S", { visibility: "sample" });
  await db.insert(hostedMatchups).values({ leagueId: sample.l.id, week: 1, franchiseA: sample.fs[0].id, franchiseB: sample.fs[1].id, startsOn: "2020-03-30", endsOn: "2020-04-05", status: "final", result: { kind: "h2h_categories", perCategory: [{ cat: "SB", a: 999, b: 999 }] } });
  await db.insert(hostedMatchups).values({ leagueId: peer.l.id, week: 30, franchiseA: peer.fs[0].id, franchiseB: peer.fs[1].id, startsOn: "2020-09-01", endsOn: "2020-09-03", status: "final", result: { kind: "h2h_categories", perCategory: [{ cat: "SB", a: 999, b: 999 }] } });

  const me = await league(db, "M");
  const [A, B] = me.fs;
  await db.insert(hostedRosters).values([
    { leagueId: me.l.id, franchiseId: A.id, playerId: "wl-1", slot: "OF", acquiredVia: "draft" },
    { leagueId: me.l.id, franchiseId: B.id, playerId: "wl-2", slot: "OF", acquiredVia: "draft" },
  ]);
  const startsOn = shift(today, -2);
  await db.insert(hostedMatchups).values({ leagueId: me.l.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn, endsOn: shift(startsOn, 6), status: "scheduled" });
  await appendStatEvents(db, [
    { sourceEventKey: "wl:1", gameDate: shift(today, -1), playerId: "wl-1", stat: "SB", value: 3 },
    { sourceEventKey: "wl:2", gameDate: shift(today, -1), playerId: "wl-2", stat: "HR", value: 6 },
  ]);
  const v = await winLinesView(db, me.l, A.id);
  assert.equal(v.kind, "h2h");
  assert.deepEqual(v.shares, [50, 75, 90]);
  assert.deepEqual(v.week, { week: 1, startsOn, endsOn: shift(startsOn, 6), day: 3, days: 7 });
  assert.equal(v.opponentId, B.id);
  assert.equal(v.basis, "2-team head-to-head leagues with these categories");
  assert.equal(v.samples, 50);
  const sb = v.rows.find((r) => r.cat === "SB")!;
  assert.deepEqual(sb.lines.map((x) => Math.round(x * 100) / 100), [24.5, 36.75, 44.1]);
  assert.equal(sb.now, 3);
  assert.equal(sb.pace, 7);
  assert.equal(sb.oppPace, 0);
  assert.equal(sb.cleared, -1);
  const hr = v.rows.find((r) => r.cat === "HR")!;
  assert.equal(hr.oppPace, 14);
  assert.equal(hr.now, 0);
  // SB is 17.5 short of 24.5 over a 19.6 spread; HR is 34.5 short over the same: SB is the closest call.
  assert.deepEqual(v.closest, { cat: "SB", more: 22, line: 24.5, lineIndex: 0 });
  // Points leagues get none.
  const pts = await winLinesView(db, { ...me.l, settings: { ...SETTINGS, scoring: { format: "h2h_points" } } }, A.id);
  assert.equal(pts.kind, "none");
});

test("head to head: no lines until enough weeks have finished; a bye says so", async () => {
  resetSchemaProbe(); resetDayTotalsCache(); resetWinLinesCache();
  const { db } = await createTestDb();
  const today = etDate(Date.now());
  const me = await league(db, "N");
  await db.insert(hostedMatchups).values({ leagueId: me.l.id, week: 1, franchiseA: me.fs[0].id, franchiseB: me.fs[1].id, startsOn: shift(today, -1), endsOn: shift(today, 5), status: "scheduled" });
  const v = await winLinesView(db, me.l, me.fs[0].id);
  assert.equal(v.rows.length, 0);
  assert.match(v.note!, /Not enough finished weeks/);
  await db.insert(hostedMatchups).values({ leagueId: me.l.id, week: 2, franchiseA: me.fs[0].id, franchiseB: null, startsOn: shift(today, 6), endsOn: shift(today, 12), status: "scheduled" });
  const bye = await winLinesView(db, me.l, me.fs[0].id, Date.parse(`${shift(today, 7)}T18:00:00Z`));
  assert.equal(bye.note, "You have the bye this week.");
});

test("roto: season lines from today's standings in leagues like this one, this league included", async () => {
  resetSchemaProbe(); resetDayTotalsCache(); resetWinLinesCache();
  const { db, client } = await createTestDb();
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('wr-1','One','AZ','{OF}'), ('wr-2','Two','NYY','{OF}')`);
  const today = etDate(Date.now());
  const me = await league(db, "R", { settings: { scoring: { format: "roto_5x5", categories: ["SB"] }, roster: { slots: { OF: 1, BN: 1 } }, calendar: { openingDay: shift(today, -30), seasonEnd: shift(today, 30) } } });
  await db.insert(hostedRosters).values([
    { leagueId: me.l.id, franchiseId: me.fs[0].id, playerId: "wr-1", slot: "OF", acquiredVia: "draft" },
    { leagueId: me.l.id, franchiseId: me.fs[1].id, playerId: "wr-2", slot: "OF", acquiredVia: "draft" },
  ]);
  await appendStatEvents(db, [
    { sourceEventKey: "wr:1", gameDate: shift(today, -1), playerId: "wr-1", stat: "SB", value: 4 },
    { sourceEventKey: "wr:2", gameDate: shift(today, -1), playerId: "wr-2", stat: "SB", value: 10 },
  ]);
  const v = await winLinesView(db, me.l, me.fs[0].id);
  assert.equal(v.kind, "roto");
  assert.deepEqual(v.shares, [50, 70, 90]);
  assert.equal(v.basis, "2-team roto leagues with these categories", "this league counts among the leagues like it");
  const sb = v.rows[0];
  assert.deepEqual(sb.lines, [7, 8.2, 9.4]);
  assert.equal(sb.now, 4);
  assert.equal(sb.pace, 4, "roto lines are today's, so the pace is today's total");
  assert.deepEqual(v.closest, { cat: "SB", more: 3, line: 7, lineIndex: 0 });
});

test("several opponents a week: a team-week enters the sample once, and matchupId picks the game", async () => {
  resetSchemaProbe(); resetDayTotalsCache(); resetWinLinesCache();
  const { db } = await createTestDb();
  const today = etDate(Date.now());
  // The same 25 weeks as the one-game test, but each team plays twice a week (A-B and B-A): the sample must stay 50 values, not 100.
  const peer = await league(db, "P");
  for (let w = 0; w < 25; w++) {
    const s = shift("2020-03-30", w * 7);
    const per = [{ cat: "SB", a: 2 * w, b: 2 * w + 1, winner: "b" }, { cat: "HR", a: 10 + 2 * w, b: 11 + 2 * w, winner: "b" }];
    await db.insert(hostedMatchups).values([
      { leagueId: peer.l.id, week: w + 1, franchiseA: peer.fs[0].id, franchiseB: peer.fs[1].id, startsOn: s, endsOn: shift(s, 6), status: "final", result: { kind: "h2h_categories", wins: 1, losses: 1, ties: 0, perCategory: per } },
      { leagueId: peer.l.id, week: w + 1, franchiseA: peer.fs[1].id, franchiseB: peer.fs[0].id, startsOn: s, endsOn: shift(s, 6), status: "final", result: { kind: "h2h_categories", wins: 1, losses: 1, ties: 0, perCategory: per.map((c) => ({ ...c, a: c.b, b: c.a })) } },
    ]);
  }
  const me = await league(db, "M");
  const [A, B] = me.fs;
  const [C] = await db.insert(hostedFranchises).values({ leagueId: me.l.id, name: "M2", userId: "Mu2", claimToken: `wl-c-${uniq++}`, draftPosition: 3 }).returning();
  const startsOn = shift(today, -2);
  const [g1, g2] = await db.insert(hostedMatchups).values([
    { leagueId: me.l.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn, endsOn: shift(startsOn, 6), status: "scheduled" },
    { leagueId: me.l.id, week: 1, franchiseA: A.id, franchiseB: C.id, startsOn, endsOn: shift(startsOn, 6), status: "scheduled" },
  ]).returning();
  const first = await winLinesView(db, me.l, A.id);
  assert.equal(first.samples, 50);
  const second = await winLinesView(db, me.l, A.id, undefined, g2.id);
  assert.equal(second.opponentId, C.id);
  assert.ok(first.opponentId === B.id || first.opponentId === C.id);
  void g1;
});
