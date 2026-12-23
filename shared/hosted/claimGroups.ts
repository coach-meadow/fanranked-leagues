/**
 * Contingency claim groups and alternate drops. Both live in league settings, keyed by claim id, so
 * no column is needed:
 *
 *   settings.claimGroups[franchiseId] = [{ id, name?, claimIds, maxAdds }]
 *   settings.claimAltDrops[claimId]   = [fallbackDropPlayerId, ...]
 *
 * A group says "award at most maxAdds of these claims"; once the run has
 * awarded that many, the group's other claims are skipped (not lost). An
 * alternate drop is tried, in order, when the claim's first drop is no longer
 * on the roster (or joined the can't-drop list) by the time the claim runs.
 * The waiver run prunes both maps of claim ids it resolved.
 */
import { fieldAt, spreadOf } from "./jsonRead";

export interface ClaimGroup {
  id: string;
  name?: string | null;
  claimIds: string[];
  /** Adds the run may award from this group; default 1. */
  maxAdds: number;
}

export type ClaimGroups = Record<string, ClaimGroup[]>;

export const MAX_ALT_DROPS = 2;
export const MAX_GROUP_ADDS = 10;
/** Most claim ids one save of a manager's claim order keeps (hardening plan 4.5). */
export const MAX_ORDERED_CLAIMS = 50;

/**
 * The most a group's Most Adds may be: one fewer than its claims (a group that may win every claim caps nothing), and
 * never past MAX_GROUP_ADDS. The website's Most Adds picker and the app's group write both read it.
 */
export function maxAddsCap(groupSize: number): number {
  return Math.min(MAX_GROUP_ADDS, Math.max(1, groupSize - 1));
}

/** The order a manager wants their own pending claims decided in (settings.claimOrder), as claim ids. */
export function claimOrderOf(settings: unknown, franchiseId: string): string[] {
  const list = fieldAt(settings, "claimOrder", franchiseId);
  return Array.isArray(list) ? list.map(String) : [];
}

/** A manager's pending claims in their claim order: ranked claims first, then the rest in the order given (oldest first). */
export function inClaimOrder<T extends { id: string }>(rows: readonly T[], order: readonly string[]): T[] {
  const rank = (id: string) => { const i = order.indexOf(id); return i < 0 ? order.length : i; };
  return rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r.id) - rank(b.r.id) || a.i - b.i).map((x) => x.r);
}

/** Clean a manager's claim order from a client: claim ids only, the first MAX_ORDERED_CLAIMS, their own pending claims only. */
export function normalizeClaimOrder(input: unknown, validClaimIds: Set<string>): string[] {
  const ids = Array.isArray(input) ? input.map(String).slice(0, MAX_ORDERED_CLAIMS) : [];
  return ids.filter((id) => validClaimIds.has(id));
}

/**
 * A manager's groups with one claim moved: out of any group it sat in, then into `groupId`'s group (null leaves it out of
 * every group). Null when `groupId` names none of the manager's groups. The result still goes through normalizeGroups,
 * which drops a group left with fewer than two claims.
 */
export function withClaimInGroup(groups: readonly ClaimGroup[], claimId: string, groupId: string | null): ClaimGroup[] | null {
  if (groupId != null && !groups.some((g) => g.id === groupId)) return null;
  return groups.map((g) => {
    const rest = g.claimIds.filter((id) => id !== claimId);
    return { ...g, claimIds: g.id === groupId ? [...rest, claimId] : rest };
  });
}

/**
 * A manager's groups with one group's Most Adds changed. Null when `groupId` names none of them; a problem to show when
 * `maxAdds` is outside 1 to that group's maxAddsCap.
 */
export function withGroupMaxAdds(groups: readonly ClaimGroup[], groupId: string, maxAdds: number): { groups: ClaimGroup[] } | { problem: string } | null {
  const group = groups.find((g) => g.id === groupId);
  if (!group) return null;
  const cap = maxAddsCap(group.claimIds.length);
  if (!Number.isInteger(maxAdds) || maxAdds < 1 || maxAdds > cap) return { problem: cap === 1 ? "Most Adds for this group can only be 1." : `Most Adds for this group can be 1 to ${cap}.` };
  return { groups: groups.map((g) => (g.id === groupId ? { ...g, maxAdds } : g)) };
}

export function groupsOf(settings: unknown, franchiseId: string): ClaimGroup[] {
  const list = fieldAt(settings, "claimGroups", franchiseId);
  return Array.isArray(list) ? list : [];
}

export function altDropsOf(settings: unknown, claimId: string): string[] {
  const list = fieldAt(settings, "claimAltDrops", claimId);
  return Array.isArray(list) ? list.map(String) : [];
}

/** The group a claim belongs to, if any. */
export function groupOfClaim(groups: ClaimGroup[], claimId: string): ClaimGroup | null {
  return groups.find((g) => g.claimIds.includes(claimId)) ?? null;
}

const timeOf = (v: unknown): number => (v == null ? 0 : new Date(v as string | number | Date).getTime() || 0);

/**
 * Claim Groups Decide By: My Order. Which claim of `queue` a FAAB run decides next, as an index.
 * `queue` is the run's undecided claims in bid order. A claim waits while a claim its manager ranks above it in the same
 * group is still undecided (the manager's claim order, then the oldest first), and a claim on a player waits while a
 * bigger bid on him earlier in the queue waits on its group, so that bid still counts once its group lets it run. When
 * every claim waits on another (groups that hold each other back in a ring), the first claim no group holds back goes.
 */
export function nextHonoringGroupOrder<T extends { id: string; franchiseId: string; playerId: string; createdAt?: unknown }>(
  queue: readonly T[], groupsFor: (franchiseId: string) => ClaimGroup[], orderFor: (franchiseId: string) => readonly string[],
): number {
  const held = queue.map((c) => {
    const g = groupOfClaim(groupsFor(c.franchiseId), c.id);
    if (!g) return false;
    const mates = queue.filter((o) => o.franchiseId === c.franchiseId && g.claimIds.includes(o.id)).sort((a, b) => timeOf(a.createdAt) - timeOf(b.createdAt));
    return inClaimOrder(mates, orderFor(c.franchiseId))[0]?.id !== c.id;
  });
  for (let i = 0; i < queue.length; i++) {
    if (held[i]) continue;
    if (queue.slice(0, i).some((o, j) => held[j] && o.playerId === queue[i].playerId)) continue;
    return i;
  }
  return Math.max(0, held.indexOf(false));
}

/**
 * Clean a manager's group list from the client: only their pending claim ids, each claim in one group at most,
 * maxAdds between 1 and MAX_GROUP_ADDS, groups with fewer than two claims dropped. Ids are kept when given so the
 * UI's bracket labels stay put; a missing id gets one.
 */
export function normalizeGroups(input: unknown, validClaimIds: Set<string>, newId: () => string): ClaimGroup[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: ClaimGroup[] = [];
  for (const entry of input as unknown[]) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    const ids = Array.isArray(raw.claimIds) ? raw.claimIds.map(String).filter((id: string) => validClaimIds.has(id) && !seen.has(id)) : [];
    if (ids.length < 2) continue;
    for (const id of ids) seen.add(id);
    const max = Math.floor(Number(raw.maxAdds));
    const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 40) : "";
    out.push({ id: typeof raw.id === "string" && raw.id ? raw.id.slice(0, 40) : newId(), name: name || null, claimIds: ids, maxAdds: Number.isFinite(max) ? Math.min(MAX_GROUP_ADDS, Math.max(1, max)) : 1 });
  }
  return out;
}

/**
 * Drop resolved claim ids from both maps; groups left with one claim or none go too. `wins` (WA5): the adds a group won in
 * the run, keyed "franchiseId:groupId". A group whose claims still wait (a live game put one off) keeps only the adds it
 * has left, so the next run cannot take it past its limit.
 */
export function pruneClaimSettings(settings: unknown, resolvedIds: Set<string>, wins: Record<string, number> = {}): Record<string, unknown> {
  const next = { ...spreadOf(settings) };
  if (next.claimGroups && typeof next.claimGroups === "object") {
    const groups: ClaimGroups = {};
    for (const [fid, list] of Object.entries(next.claimGroups as ClaimGroups)) {
      const left = (g: ClaimGroup) => (wins[`${fid}:${g.id}`] ? { maxAdds: Math.max(1, (Math.max(1, Math.floor(Number(g.maxAdds)) || 1)) - wins[`${fid}:${g.id}`]) } : {});
      const kept = (Array.isArray(list) ? list : []).map((g) => ({ ...g, ...left(g), claimIds: g.claimIds.filter((id) => !resolvedIds.has(id)) })).filter((g) => g.claimIds.length >= 2);
      if (kept.length) groups[fid] = kept;
    }
    next.claimGroups = groups;
  }
  if (next.claimAltDrops && typeof next.claimAltDrops === "object") {
    const alts: Record<string, string[]> = {};
    for (const [cid, list] of Object.entries(next.claimAltDrops as Record<string, string[]>)) if (!resolvedIds.has(cid)) alts[cid] = list;
    next.claimAltDrops = alts;
  }
  return next;
}
