import { test } from "node:test";
import assert from "node:assert/strict";
import { playedGames } from "./seasonEngine";
import { capByGames, type DayLine } from "../../shared/hosted/rules";

test("a fielding-only day (defensive sub, no plate appearance) is not a game played, so it never uses up the games cap", () => {
  assert.equal(playedGames({ PO: 2, A: 1 }), 0);
  assert.equal(playedGames({ E: 1 }), 0);
  assert.equal(playedGames({ AB: 4, H: 1, PO: 3 }), 1);
  // A pinch runner with only a run scored still counts, as before the feed stored fielding.
  assert.equal(playedGames({ R: 1 }), 1);
  // Replay R9: a key that nets to 0 (a stat corrected away) is no stat, so a line of only zeros is no game; a zero
  // beside a real stat changes nothing.
  assert.equal(playedGames({ AB: 0 }), 0);
  assert.equal(playedGames({ AB: 0, H: 0, PO: 2 }), 0);
  assert.equal(playedGames({ AB: 0, BB: 1 }), 1);
  // The 2027 fielding keys are fielding too.
  assert.equal(playedGames({ PO: 1, CH: 1 }), 0);
  assert.equal(playedGames({ CS_C: 1, PB: 1 }), 0);
  const days: DayLine[] = [
    { date: "2026-09-20", games: playedGames({ AB: 4, H: 2 }), line: { AB: 4, H: 2 } },
    { date: "2026-09-21", games: playedGames({ PO: 1 }), line: { PO: 1 } },
    { date: "2026-09-22", games: playedGames({ AB: 3, H: 1 }), line: { AB: 3, H: 1 } },
  ];
  const r = capByGames(days, 2);
  assert.equal(r.games, 2);
  assert.equal(r.capped, false);
  assert.equal(r.line.H, 3);
});

test("a corrected-away line uses no games-cap game, so the next real game still counts (replay R9)", () => {
  const days: DayLine[] = [
    { date: "2026-09-20", games: playedGames({ AB: 4, H: 2 }), line: { AB: 4, H: 2 } },
    // Every stat on this day was later corrected to another player: the summed line nets to zeros.
    { date: "2026-09-21", games: playedGames({ AB: 0, H: 0, R: 0 }), line: { AB: 0, H: 0, R: 0 } },
    { date: "2026-09-22", games: playedGames({ AB: 3, H: 1 }), line: { AB: 3, H: 1 } },
  ];
  const r = capByGames(days, 2);
  assert.equal(r.games, 2);
  assert.equal(r.line.H, 3);
});
