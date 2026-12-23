import { test } from "node:test";
import assert from "node:assert/strict";
import { capSheetPage, capSheetSeasonOk, CAP_SHEET_SEASON_MAX, CAP_SHEET_SEASON_MIN } from "./capSheetPage";
import { DraftEngineError } from "./core/errors";

test("the Cap Sheet reads seasons 1990 to 2100 only, refused before any read on every path", async () => {
  assert.equal(capSheetSeasonOk(CAP_SHEET_SEASON_MIN), true);
  assert.equal(capSheetSeasonOk(CAP_SHEET_SEASON_MAX), true);
  for (const bad of [CAP_SHEET_SEASON_MIN - 1, CAP_SHEET_SEASON_MAX + 1, 100_000_000, 2027.5, NaN, Infinity]) assert.equal(capSheetSeasonOk(bad), false, String(bad));
  const noDb: any = new Proxy({}, { get: () => { throw new Error("read the database"); } });
  await assert.rejects(capSheetPage(noDb, { id: "lg", seasonYear: 2027, settings: {} }, 100_000_000, { franchiseIds: [], isCommissioner: false } as any), (e: unknown) => e instanceof DraftEngineError && e.code === "bad_season");
});
