import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRosterStatuses, parseProbables } from "./availability";

test("parseRosterStatuses: IL codes flagged, actives not, junk skipped", () => {
  const statuses = parseRosterStatuses([
    {
      roster: [
        { person: { id: 660271 }, status: { code: "A", description: "Active" } },
        { person: { id: 545361 }, status: { code: "D10", description: "10-Day Injured List" } },
        { person: { id: 592450 }, status: { code: "D60", description: "60-Day Injured List" } },
        { person: {}, status: { code: "A" } }, // no id -> skipped
        { person: { id: 111111 } },            // no status -> defaults active
      ],
    },
    { roster: [{ person: { id: 999999 }, status: { code: "RM", description: "Reassigned to Minors" } }] },
    {}, // team fetch failed -> empty blob tolerated
  ]);
  assert.equal(statuses.get(660271)!.il, false);
  assert.equal(statuses.get(545361)!.il, true);
  assert.equal(statuses.get(545361)!.description, "10-Day Injured List");
  assert.equal(statuses.get(592450)!.il, true);
  assert.equal(statuses.get(111111)!.il, false);
  assert.equal(statuses.get(999999)!.il, false);
  assert.equal(statuses.size, 5, "an entry with no player id is left out");
});

test("parseProbables: both sides collected, multi-date pitchers deduped per date", () => {
  const probables = parseProbables({
    dates: [
      {
        date: "2027-04-05",
        games: [
          { teams: { home: { probablePitcher: { id: 100 } }, away: { probablePitcher: { id: 200 } } } },
          { teams: { home: {}, away: { probablePitcher: { id: 300 } } } }, // TBD home starter
        ],
      },
      {
        date: "2027-04-10",
        games: [
          { teams: { home: { probablePitcher: { id: 100 } }, away: { probablePitcher: { id: 400 } } } },
        ],
      },
    ],
  });
  assert.deepEqual(probables.get(100), ["2027-04-05", "2027-04-10"]);
  assert.deepEqual(probables.get(200), ["2027-04-05"]);
  assert.deepEqual(probables.get(300), ["2027-04-05"]);
  assert.equal(probables.has(500), false);
  assert.deepEqual(parseProbables({}), new Map());
});

// ── Shared 40-man cache ─────────────────────────────────────────
import { getRosterStatuses, peekRosterStatuses, getRawAvailability, resetAvailabilityCache } from "./availability";

function mockStatsapi(state: { calls: string[]; code: string; failRosters?: boolean }) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: any) => {
    const u = String(url);
    state.calls.push(u);
    const body = u.includes("/teams?sportId=1") ? { teams: [{ id: 1 }, { id: 2 }, { id: 3 }] }
      : u.includes("/roster") ? (state.failRosters ? null : { roster: [{ person: { id: Number(u.match(/teams\/(\d+)/)![1]) * 100 }, status: { code: state.code, description: state.code } }] })
      : { dates: [{ date: "2026-09-28", games: [{ teams: { home: { probablePitcher: { id: 555 } }, away: {} } }] }] };
    if (body === null) throw new Error("down");
    return { json: async () => body } as any;
  }) as any;
  return () => { globalThis.fetch = real; };
}

test("getRosterStatuses: one shared slot, stale served at once while one refresh runs", async () => {
  resetAvailabilityCache();
  const state = { calls: [] as string[], code: "A" };
  const restore = mockStatsapi(state);
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    const first = await getRosterStatuses();
    assert.equal(first.statusByMlbam.get(100)!.code, "A");
    assert.equal(state.calls.filter((c) => c.includes("/roster")).length, 3);
    // Different probables windows share the statuses: no roster refetch.
    await getRawAvailability("2026-09-28", "2026-09-28");
    await getRawAvailability("2026-09-28", "2026-10-04");
    assert.equal(state.calls.filter((c) => c.includes("/roster")).length, 3);
    // Past 30 minutes: the stale map comes back at once, and a refresh runs behind it.
    now += 31 * 60_000;
    state.code = "D10";
    const stale = await getRosterStatuses();
    assert.equal(stale.statusByMlbam.get(100)!.code, "A");
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    const fresh = await getRosterStatuses();
    assert.equal(fresh.statusByMlbam.get(100)!.il, true);
    assert.equal(peekRosterStatuses()!.get(200)!.code, "D10");
  } finally { Date.now = realNow; restore(); resetAvailabilityCache(); }
});

test("getRosterStatuses: a failed refresh keeps the last good map; a cold failure rejects", async () => {
  resetAvailabilityCache();
  const state = { calls: [] as string[], code: "D60", failRosters: true };
  const restore = mockStatsapi(state);
  try {
    await assert.rejects(getRosterStatuses());
    assert.equal(peekRosterStatuses(), null);
    await new Promise((r) => setTimeout(r, 0));
    state.failRosters = false;
    const ok = await getRosterStatuses();
    assert.equal(ok.statusByMlbam.get(300)!.il, true);
  } finally { restore(); resetAvailabilityCache(); }
});

test("parseRosterStatuses reads codes by the status table (audit RO8): DES, DEV and DEC are not the IL; RA, ILF and any numbered list are", () => {
  const codes = ["DES", "DEV", "DEC", "RA", "ILF", "D7", "D20", "OPT"];
  const statuses = parseRosterStatuses([{ roster: codes.map((code, i) => ({ person: { id: 500 + i }, status: { code, description: code } })) }]);
  const il = (code: string) => statuses.get(500 + codes.indexOf(code))!.il;
  assert.equal(il("DES"), false, "designated for assignment");
  assert.equal(il("DEV"), false, "development list");
  assert.equal(il("DEC"), false);
  assert.equal(il("OPT"), false);
  assert.equal(il("RA"), true, "a rehab assignment is still on the IL");
  assert.equal(il("ILF"), true);
  assert.equal(il("D7"), true);
  assert.equal(il("D20"), true, "a numbered list the table does not name yet");
});
