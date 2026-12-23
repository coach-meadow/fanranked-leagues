/**
 * A changed answer as a sentence, the way the League Sheet's bottom box says it: "Roster Shape: FanRanked Default, 35
 * spots to Deep Dynasty, 46 spots". `from` null is an answer that is new, `to` null one that is no longer used. The
 * setup wizard's Last Change and League Settings' Unsaved Changes both print through this. Pure.
 */
export const changeLine = (c: { label: string; from: string | null; to: string | null }): string =>
  (c.from == null ? `${c.label}: ${c.to} (added)` : c.to == null ? `${c.label}: no longer used` : `${c.label}: ${c.from} to ${c.to}`);
