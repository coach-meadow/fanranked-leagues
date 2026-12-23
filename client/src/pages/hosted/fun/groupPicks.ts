/**
 * Claim groups: the claims a manager has ticked for a new group.
 * Ticks are kept by claim id, so once claims resolve (or are cancelled) the
 * stale ids must drop out, or the bar reads "Group 3 claims" over one claim.
 */
import { maxAddsCap } from "@shared/hosted/claimGroups";

/** The ticked claims that are still pending, in the order they were ticked. */
export const livePicks = (picked: string[], pendingIds: string[]): string[] => {
  const live = new Set(pendingIds);
  return picked.filter((id) => live.has(id));
};

/** The Max Adds choice, kept inside 1 to the group's cap (claimGroups.ts maxAddsCap, one fewer than its claims). */
export const clampGroupMax = (max: string, groupSize: number): string =>
  String(Math.max(1, Math.min(maxAddsCap(groupSize), Math.floor(Number(max)) || 1)));
