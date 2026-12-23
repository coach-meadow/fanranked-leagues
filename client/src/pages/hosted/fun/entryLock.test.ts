import { test, mock } from "node:test";
import assert from "node:assert/strict";

// test-isolation: own-process (sets TZ)
process.env.TZ = "America/Los_Angeles";
// The page's shell reaches the Supabase client; the lock line reads only its day and time formats.
mock.module("./AppShell", {
  namedExports: {
    fmtDay: (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }),
    fmtTime: (iso: string | Date) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
  },
});
const { lockLine } = await import("./entryLock");

test("the lock line's day is the viewer's day, the same clock as its time", () => {
  // Mon Oct 5 2026, 6:05 PM Pacific is already Tuesday in UTC.
  const lockAt = new Date("2026-10-06T01:05:00Z");
  const line = lockLine(lockAt, Date.parse("2026-10-01T12:00:00Z"));
  assert.equal(line.sub ?? line.value, "Mon, Oct 5 6:05 PM");
});
