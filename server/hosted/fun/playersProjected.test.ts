import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { createTestDb } from "../testDb";
import {
  rosAvailable, rosStatus, clearRosStatusCache, projectedHook, applyProjected, indexProjections, PROJ_LABEL,
  projPeriodWindow, clubWindows, gameShare, starterShare, lineShare, scaleLine, projectedWindowLines, projectedTeamWindow,
  projectedSideLine, projectedLeadStats, PROJECTED_LEAD, projectedNextSeason,
} from "./playersProjected";
import { enrichProjected, projectedLedgerLine } from "@shared/hosted/ledgerLines";
import { derivedStat, sumStatLines } from "@shared/hosted/scoringFormats";
import { rowSideTotals } from "@shared/hosted/teamDayTotals";

beforeEach(() => clearRosStatusCache());

// A hitter and a pitcher the way the Player Values "ros" basis hands them over:
// the engine's counting line plus each player's own season mix carried forward.
const HITTER = { playerId: "h1", stats: { pa: 100, avg: 0.28, hr: 6, runs: 15, rbi: 14, sb: 3, games: 23, ab: 88, hits: 24.6, doubles: 5, triples: 0.5, bb: 9, hbp: 1, so: 20 } };
const PITCHER = { playerId: "p1", stats: { ip: 36, era: 3.5, whip: 1.1, so: 40, wins: 3, saves: 0, holds: 0, qs: 3, losses: 2, games: 6 } };
const LINES = { hitters: [HITTER, { playerId: "stale", stats: { pa: 50, avg: 0.3, hr: 3, runs: 5, rbi: 5, sb: 0 } }], pitchers: [PITCHER] };

async function seeded(opts: { live?: boolean; end?: string; staleRow?: boolean } = {}) {
  const { db } = await createTestDb({ projections: true });
  const live = opts.live ?? true;
  await db.execute(sql.raw(`insert into mlb_games (game_pk, season, game_date, game_type) values (1, 2026, '2026-03-25', 'R'), (2, 2026, '${opts.end ?? "2026-09-27"}', 'R'), (3, 2026, '2026-10-20', 'P')`));
  await db.execute(sql.raw(`insert into player_projections (player_id, season, player_type, projected_stats, model_version, updated_at) values
    ('h1', 2026, 'hitter', '{"pa": ${live ? 100 : 0}, "avg": 0.28, "hr": 6}', 'v3.0.0-ros', '2026-09-10 11:00:10'),
    ('p1', 2026, 'pitcher', '{"ip": ${live ? 36 : 0}, "era": 3.5}', 'v3.0.0-ros', '2026-09-10 11:00:14'),
    ('h1', 2026, 'hitter', '{"pa": 500}', '7yr-v3', '2026-09-10 11:00:10'),
    ('stale', 2026, 'hitter', '{"pa": 50}', 'v3.0.0-ros', '2026-08-26 11:00:00')`));
  return db;
}

test("gate: on in season with a fresh run that projects playing time, off otherwise", () => {
  assert.equal(rosAvailable("2026-09-10", "2026-09-27", "2026-09-10", true), true);
  assert.equal(rosAvailable("2026-11-02", "2026-09-27", "2026-09-27", true), false, "off-season");
  assert.equal(rosAvailable("2026-09-27", "2026-09-27", "2026-09-27", false), false, "final day: every line is zero");
  assert.equal(rosAvailable("2026-09-10", "2026-09-27", "2026-09-01", true), false, "the daily run stopped");
  assert.equal(rosAvailable("2026-09-10", null, "2026-09-10", true), false, "no schedule");
  assert.equal(rosAvailable("2026-09-10", "2026-09-27", null, true), false, "no projections for the season");
});

test("status: one query reads the latest run, its ids, and the regular season's end", async () => {
  const db = await seeded();
  const s = await rosStatus(db, 2026, "2026-09-10");
  assert.equal(s.available, true);
  assert.equal(s.to, "2026-09-27", "postseason games are not the regular season");
  assert.equal(s.runDate, "2026-09-10");
  assert.deepEqual(Array.from(s.fresh).sort(), ["h1", "p1"], "a row the engine stopped refreshing is not a projection");
});

test("capability gating: proj offered in season, omitted off-season, on the last day and with no data", async () => {
  const load = async () => LINES;
  const inSeason = await projectedHook(await seeded(), "2026-09-10", undefined, load);
  assert.deepEqual(inSeason.capabilities, ["proj"]);
  assert.equal(inSeason.active, false);
  assert.equal(inSeason.rangeMeta, null);
  clearRosStatusCache();
  assert.deepEqual((await projectedHook(await seeded(), "2026-11-02", "proj", load)).capabilities, [], "off-season");
  clearRosStatusCache();
  assert.deepEqual((await projectedHook(await seeded({ live: false }), "2026-09-27", "proj", load)).capabilities, [], "last day, all zero");
  clearRosStatusCache();
  const { db: empty } = await createTestDb({ projections: true });
  const none = await projectedHook(empty, "2026-09-10", "proj", load);
  assert.deepEqual(none.capabilities, []);
  assert.equal(none.idx.hitters.size, 0, "requested anyway: everyone reads null");
});

test("range=proj: totals and rates from projected components, missing projection null and sorted last", async () => {
  const db = await seeded();
  const hook = await projectedHook(db, "2026-09-10", "proj", async () => LINES);
  assert.equal(hook.active, true);
  assert.deepEqual(hook.rangeMeta, { range: "proj", from: "2026-09-10", to: "2026-09-27", label: PROJ_LABEL });

  const board = [{ id: "nobody" }, { id: "stale" }, { id: "h1" }];
  const cats = ["R", "HR", "RBI", "SB", "AVG", "OBP", "OPS", "1B"];
  const { rows, byId } = applyProjected(board, "H", hook.idx, { cats, weights: { R: 1, HR: 4, RBI: 1, SB: 2, "1B": 1 } });
  assert.deepEqual(rows.map((r) => r.id), ["h1", "nobody", "stale"], "projected first, the rest in board order");
  const h = byId.get("h1")!;
  assert.equal(h.cats!.HR, 6);
  assert.equal(h.cats!.R, 15);
  assert.equal(h.cats!.AVG, Math.round((24.6 / 88) * 1000) / 1000, "AVG = H/AB");
  const obp = (24.6 + 9 + 1) / (88 + 9 + 1);
  const tb = (24.6 - 5 - 0.5 - 6) + 2 * 5 + 3 * 0.5 + 4 * 6;
  assert.equal(h.cats!.OBP, Math.round(obp * 1000) / 1000);
  assert.equal(h.cats!.OPS, Math.round((obp + tb / 88) * 1000) / 1000);
  assert.equal(h.cats!["1B"], 13.1);
  assert.equal(h.ytd!.G, 23);
  assert.equal(h.ytd!.PA, 100);
  assert.equal(h.ytd!.AB, 88);
  assert.equal(h.points, Math.round((15 + 24 + 14 + 6 + 13.1) * 10) / 10);
  assert.deepEqual(byId.get("nobody"), { ytd: null, cats: null, points: null });
  assert.deepEqual(byId.get("stale"), { ytd: null, cats: null, points: null }, "a stale row is not shown as a projection");

  const p = applyProjected([{ id: "p1" }, { id: "h1" }], "P", hook.idx, { cats: ["W", "K", "ERA", "WHIP", "K9", "QS", "SVHD"] });
  const pl = p.byId.get("p1")!;
  assert.deepEqual(pl.cats, { W: 3, K: 40, ERA: 3.5, WHIP: 1.1, K9: 10, QS: 3, SVHD: 0 });
  assert.equal(pl.ytd!.IP, 36);
  assert.equal(pl.ytd!.ER, 14);
  assert.equal(p.byId.get("h1")!.ytd, null, "a hitter has no pitching projection");
  assert.deepEqual(p.rows.map((r) => r.id), ["p1", "h1"]);
});

test("a hitter without a season mix keeps the stated AVG and leaves OBP/SLG blank", () => {
  const s = enrichProjected({ pa: 40, avg: 0.25, hr: 1 }, "H");
  assert.equal(s.avg, 0.25);
  assert.equal(s.obp, null);
  assert.equal(s.slg, null);
  const idx = indexProjections({ hitters: [{ playerId: "x", stats: { pa: 40, avg: 0.25, hr: 1 } }], pitchers: [] }, new Set(["x"]));
  const { byId } = applyProjected([{ id: "x" }], "H", idx, { cats: ["AVG", "OBP", "HR"] });
  assert.deepEqual(byId.get("x")!.cats, { AVG: 0.25, OBP: null, HR: 1 });
});

// ── The My Team page's projected periods (Team Page Views, Oct 29 2026) ─────────────────────────────────────────────

const SEA = 136, ATH = 133;
type G = { gamePk: number; gameDate: string; gameType: string; status: string; homeTeamId: number; awayTeamId: number; homeProbableMlbam: number | null; awayProbableMlbam: number | null };
const game = (gamePk: number, gameDate: string, home: number, away: number, probables: [number | null, number | null] = [null, null], extra: Partial<G> = {}): G =>
  ({ gamePk, gameDate, gameType: "R", status: "Scheduled", homeTeamId: home, awayTeamId: away, homeProbableMlbam: probables[0], awayProbableMlbam: probables[1], ...extra });

test("period windows: today, tomorrow plus six, and the days after the ROS run to the season's end", () => {
  assert.deepEqual(projPeriodWindow("today", "2026-09-13", "2026-09-13", "2026-09-27"), { from: "2026-09-13", to: "2026-09-13" });
  assert.deepEqual(projPeriodWindow("n7", "2026-09-13", "2026-09-13", "2026-09-27"), { from: "2026-09-14", to: "2026-09-20" }, "the prototype's Sep 14 to Sep 20");
  assert.deepEqual(projPeriodWindow("n7", "2026-09-24", "2026-09-24", "2026-09-27"), { from: "2026-09-25", to: "2026-09-27" }, "cut at the season's last day");
  assert.deepEqual(projPeriodWindow("ros", "2026-09-13", "2026-09-13", "2026-09-27"), { from: "2026-09-14", to: "2026-09-27" }, "the run covers the games after its day");
  assert.deepEqual(projPeriodWindow("ros", "2026-09-13", "2026-09-12", "2026-09-27"), { from: "2026-09-13", to: "2026-09-27" }, "before the morning run, yesterday's run still covers today");
  assert.deepEqual(projPeriodWindow("ros", "2026-09-13", null, null), { from: "2026-09-14", to: "2026-09-14" });
});

test("club windows: regular-season games in the window, postponed ones out, probables counted per pitcher", () => {
  const clubs = clubWindows([
    game(1, "2026-09-14", SEA, ATH, [3003, 2002]),
    game(2, "2026-09-15", SEA, ATH, [null, 2002]),
    game(3, "2026-09-15", SEA, ATH),
    game(4, "2026-09-16", ATH, SEA, [null, null], { status: "Postponed" }),
    game(5, "2026-09-14", SEA, ATH, [null, null], { gameType: "F" }),
    game(6, "2026-09-21", SEA, ATH, [3003, 2002]),
  ], { from: "2026-09-14", to: "2026-09-20" });
  const sea = clubs.get(SEA)!, ath = clubs.get(ATH)!;
  assert.equal(sea.games, 3, "a doubleheader is two games; postponed, postseason and out-of-window games are not");
  assert.equal(sea.announced, 1);
  assert.equal(sea.starts.get(3003), 1);
  assert.equal(ath.games, 3);
  assert.equal(ath.announced, 2);
  assert.equal(ath.starts.get(2002), 2);
});

test("game share: the window's games over the club's games left, capped at the whole line", () => {
  assert.equal(gameShare(3, 15), 0.2);
  assert.equal(gameShare(0, 15), 0);
  assert.equal(gameShare(3, 0), 0, "no games left: nothing to share");
  assert.equal(gameShare(20, 10), 1);
});

test("starter share: announced starts, then the club's unannounced games at his projected rate", () => {
  assert.equal(starterShare({ games: 6, announced: 6, own: 1 }, 3, 15), 1 / 3, "every probable out, one is his");
  assert.equal(starterShare({ games: 6, announced: 6, own: 0 }, 3, 15), 0, "every probable out, none his");
  assert.ok(Math.abs(starterShare({ games: 6, announced: 0, own: 0 }, 3, 15) - gameShare(6, 15)) < 1e-12, "no probables yet: the game share");
  assert.ok(Math.abs(starterShare({ games: 6, announced: 3, own: 1 }, 3, 15) - (1 + 3 * (3 / 15)) / 3) < 1e-12, "partly announced");
  assert.equal(starterShare({ games: 6, announced: 3, own: 1 }, null, 15), gameShare(6, 15), "no projected starts: the game share");
  assert.equal(starterShare({ games: 2, announced: 2, own: 2 }, 1, 15), 1, "never more than the whole line");
});

test("scaleLine: every ledger component times the share, to the hundredth", () => {
  assert.deepEqual(scaleLine({ AB: 88, HR: 6, OUTS: 108 }, 0.25), { AB: 22, HR: 1.5, OUTS: 27 });
  assert.deepEqual(scaleLine({ HR: 1 }, 1 / 3), { HR: 0.33 });
});

test("projected window lines: scaled ledger lines, a two-way player sums both sides, no share or no projection reads blank", () => {
  const TWO_H = { playerId: "two", stats: { pa: 50, avg: 0.25, hr: 3, runs: 8, rbi: 9, sb: 1, games: 12, ab: 44, hits: 11, doubles: 2, triples: 0, bb: 5, hbp: 1, so: 12 } };
  const TWO_P = { playerId: "two", stats: { ip: 20, era: 3.15, whip: 1.0, so: 25, wins: 1, saves: 0, holds: 0, qs: 1, losses: 1, games: 4 } };
  const IDLE = { playerId: "idle", stats: { pa: 40, avg: 0.3, hr: 2, games: 10 } };
  const idx = indexProjections({ hitters: [HITTER, TWO_H, IDLE], pitchers: [PITCHER, TWO_P] } as any, new Set(["h1", "p1", "two", "idle"]));
  const shares: Record<string, number> = { h1: 0.25, p1: 0.5, "two:H": 0.2, "two:P": 0.25 };
  const out = projectedWindowLines(["h1", "p1", "two", "idle", "none"], idx, (id, role) => shares[id] ?? shares[`${id}:${role}`] ?? 0);

  assert.deepEqual(Array.from(out.lines.keys()), ["h1", "p1", "two"], "idle has no game in the window and none has no projection");
  const h = out.lines.get("h1")!;
  assert.deepEqual(h, scaleLine(projectedLedgerLine(HITTER.stats, "H"), 0.25));
  assert.equal(h.AB, 22);
  assert.equal(h.HR, 1.5);
  assert.equal(h.PA, 25);
  const p = out.lines.get("p1")!;
  assert.equal(p.OUTS, 54);
  assert.equal(p.ER, 7);
  assert.equal(p.K_P, 20);
  assert.ok(Math.abs(derivedStat("ERA", p)! - 3.5) < 1e-9, "ERA holds under the share");
  assert.ok(Math.abs(derivedStat("WHIP", p)! - 1.1) < 0.01, "WHIP holds under the share (walks and hits split from it)");
  const two = out.lines.get("two")!;
  assert.equal(two.AB, 8.8);
  assert.equal(two.OUTS, 15);
  assert.equal(two.K_P, 6.25);

  assert.equal(out.gp.get("h1"), 5.8);
  assert.equal(out.gp.get("p1"), 3);
  assert.equal(out.gp.get("two"), 2.4, "a two-way player's games are his busier side's");
  assert.deepEqual(Object.keys(out.rates.get("two")!).sort(), ["AVG", "ERA", "OBP", "OPS", "SLG", "WHIP"]);
  assert.equal(out.rates.get("p1")!.ERA, 3.5);

  // Totals sum the way the team page's do: the starters' lines summed, rates from the summed components, the bench out.
  const rows = [
    { slot: "OF", line: h, points: null, played: true },
    { slot: "UTIL", line: two, points: null, played: true },
    { slot: "BN", line: scaleLine(projectedLedgerLine(HITTER.stats, "H"), 1), points: null, played: true },
  ];
  const t = rowSideTotals(rows, ["HR", "AVG"], null, { startersOnly: true, mlbOnly: false });
  const both = sumStatLines([h, two]);
  assert.equal(t.HR, both.HR);
  assert.equal(t.AVG, both.H / both.AB);
  assert.equal(t.AB, both.AB);
});

test("next season: each player's whole preseason line, every line in the set counted; no set, no lines", async () => {
  const asked: number[] = [];
  const out = await projectedNextSeason(["h1", "p1", "none"], 2027, async (season) => { asked.push(season); return { hitters: [HITTER], pitchers: [PITCHER] } as any; });
  assert.deepEqual(asked, [2027]);
  assert.equal(out.available, true);
  assert.deepEqual(Array.from(out.lines.keys()), ["h1", "p1"], "a player with no preseason line reads blank");
  assert.deepEqual(out.lines.get("h1"), scaleLine(projectedLedgerLine(HITTER.stats, "H"), 1), "whole, never cut to a window");
  const off = await projectedNextSeason(["h1"], 2027, async () => null);
  assert.equal(off.available, false);
  assert.equal(off.lines.size, 0);
});
