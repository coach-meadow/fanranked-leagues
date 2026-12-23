/**
 * A manager's own claim plan, saved: the order their pending claims are decided in, their contingency groups and each
 * group's Most Adds. The rules are shared/hosted/claimGroups.ts; this module reads the team's pending claims and writes
 * league settings under the row lock (patchLeagueSettings). The website's PUT /waivers/order and /waivers/groups and the
 * app's claim routes all save through here.
 */
import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import {
  claimOrderOf, groupsOf, normalizeClaimOrder, normalizeGroups, withClaimInGroup, withGroupMaxAdds, type ClaimGroup,
} from "@shared/hosted/claimGroups";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { patchLeagueSettings } from "./leagueSettings";
import { lockPendingClaim, type ClaimActor } from "./transactionEngine";

const newGroupId = () => crypto.randomUUID().slice(0, 8);

/** The team's pending claim ids. */
async function pendingClaimIds(db: HostedDb, leagueId: string, franchiseId: string): Promise<Set<string>> {
  const rows: { id: string }[] = await (db as any).select({ id: hostedWaiverClaims.id }).from(hostedWaiverClaims)
    .where(and(eq(hostedWaiverClaims.leagueId, leagueId), eq(hostedWaiverClaims.franchiseId, franchiseId), eq(hostedWaiverClaims.status, "pending")));
  return new Set(rows.map((r) => r.id));
}

/** Replace a team's claim order (hardening plan 4.5). Ids that are not the team's pending claims are left out. */
export async function saveClaimOrder(db: HostedDb, leagueId: string, franchiseId: string, claimIds: unknown): Promise<string[]> {
  const order = normalizeClaimOrder(claimIds, await pendingClaimIds(db, leagueId, franchiseId));
  const settings = await patchLeagueSettings(db, leagueId, (s) => ({ ...s, claimOrder: { ...(s.claimOrder ?? {}), [franchiseId]: order } }));
  return claimOrderOf(settings, franchiseId);
}

/** Replace a team's whole group list, cleaned by normalizeGroups. */
export async function saveClaimGroups(db: HostedDb, leagueId: string, franchiseId: string, groups: unknown): Promise<ClaimGroup[]> {
  const valid = await pendingClaimIds(db, leagueId, franchiseId);
  const settings = await patchLeagueSettings(db, leagueId, (s) => ({ ...s, claimGroups: { ...(s.claimGroups ?? {}), [franchiseId]: normalizeGroups(groups, valid, newGroupId) } }));
  return groupsOf(settings, franchiseId);
}

/**
 * Move one pending claim into one of its team's groups, or out of every group (`groupId` null). The claim must be one the
 * actor's teams own and still pending (lockPendingClaim's refusals). A group left with one claim goes, as normalizeGroups
 * says. Refused `not_found` when the group is gone.
 */
export async function setClaimGroup(db: HostedDb, input: { leagueId: string; claimId: string; actor: ClaimActor; groupId: string | null }): Promise<ClaimGroup[]> {
  const { claim } = await (db as any).transaction((tx: any) => lockPendingClaim(tx, input.leagueId, input.claimId, input.actor));
  const franchiseId = String(claim.franchiseId);
  const valid = await pendingClaimIds(db, input.leagueId, franchiseId);
  const settings = await patchLeagueSettings(db, input.leagueId, (s) => {
    const next = withClaimInGroup(groupsOf(s, franchiseId), claim.id, input.groupId);
    if (!next) throw err("not_found", "That claim group is gone");
    return { ...s, claimGroups: { ...(s.claimGroups ?? {}), [franchiseId]: normalizeGroups(next, valid, newGroupId) } };
  });
  return groupsOf(settings, franchiseId);
}

/** Change one of a team's groups' Most Adds. Refused `not_found` when the group is gone, `max_adds` outside its range. */
export async function setGroupMaxAdds(db: HostedDb, leagueId: string, franchiseId: string, groupId: string, maxAdds: number): Promise<ClaimGroup[]> {
  const valid = await pendingClaimIds(db, leagueId, franchiseId);
  const settings = await patchLeagueSettings(db, leagueId, (s) => {
    // The range is read on the group's claims still pending, as the Most Adds picker reads it.
    const next = withGroupMaxAdds(normalizeGroups(groupsOf(s, franchiseId), valid, newGroupId), groupId, maxAdds);
    if (!next) throw err("not_found", "That claim group is gone");
    if ("problem" in next) throw err("max_adds", next.problem);
    return { ...s, claimGroups: { ...(s.claimGroups ?? {}), [franchiseId]: next.groups } };
  });
  return groupsOf(settings, franchiseId);
}
