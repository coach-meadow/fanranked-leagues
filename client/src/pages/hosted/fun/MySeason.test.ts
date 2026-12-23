import { test, mock } from "node:test";
import assert from "node:assert/strict";

import { etDate } from "@shared/hosted/etTime";

// The page's shell reaches the Supabase client; the season rows read only its league clock (Eastern, no sample day here).
mock.module("./AppShell", { namedExports: { Avatar: () => null, etToday: () => etDate(Date.now()), fmtDay: String, ordinal: String, fmtPts: String, fmtRecord: String, rowKeys: () => [] } });
const { mySeasonRows } = await import("./MySeason");

const week = (w: number, startsOn: string) => ({ id: `m${w}`, week: w, startsOn, endsOn: startsOn, franchiseA: "me", franchiseB: "them", status: "scheduled", result: null });

test("a week starts on the league's Eastern clock, not the UTC date", () => {
  // Sunday Jul 12 2026, 9:00 PM EDT: already Monday in UTC, still Sunday on the league clock.
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-07-13T01:00:00Z") });
  try {
    const d: any = { matchups: [week(1, "2026-07-06"), week(2, "2026-07-13")], live: null, rows: [] };
    const { rows } = mySeasonRows(d, "me");
    assert.equal(rows[0].started, true);
    assert.equal(rows[1].started, false, "Monday's week has not started at 9 PM Sunday Eastern");
  } finally {
    mock.timers.reset();
  }
});
