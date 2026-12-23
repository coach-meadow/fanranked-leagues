/** Starting a draft: seats nobody claimed, keepers seated, and the first pick on the clock. */
import { and, eq, inArray } from "drizzle-orm";
import {
  hostedDrafts, hostedDraftQueues, hostedFranchises, hostedLeagueAudit, hostedDraftPicks, type HostedDraft,
  hostedLeagues as hostedLeaguesForRules,
} from "../../shared/models/hostedLeagues";
import { houseTeamsOf } from "../../shared/hosted/publicRooms";
import { notifyDraftLifecycleTx } from "./notifyEvents";
import { tableExists } from "./schemaProbe";
import { draftOptionsOf, openSeatsModeOf, isClaimedOnlyKind, isOfflineDraft, autodraftStartLine } from "./draftMath";
import { saveDraftOptions } from "./draftOptions";
import { leagueEntersDraft } from "./draftHandoff";
import { bumpLeague } from "./leagueReadCache";
import { snapshotFillBase } from "./draftRun";
import { draftById } from "./rows";
import type { HostedDb } from "./core/db";
import { err } from "./core/errors";
import { postSystemLine, loadDraft, appendEvent } from "./draftEvents";
import { seedKeeperSlots } from "./draftKeeperSeats";
import { moveToPick } from "./draftMoves";

/**
 * Claimed teams only. When a Playoff Draft or Long Ball draft starts (the scheduled start or
 * the commissioner's Start now), every team nobody claimed leaves the league: its franchise row, queue and any
 * pick rows go, team_count becomes the claimed count, the draft order keeps the claimed teams in their relative
 * order, and the room gets one chat line. Pick numbers and rounds follow from the shorter order. Fewer than two
 * claimed teams: the draft does not start. Returns the draft with its new order.
 */
export async function dropUnclaimedSeats(tx: HostedDb, draft: HostedDraft, nowMs: number): Promise<HostedDraft> {
  const [league] = await tx.select({ id: hostedLeaguesForRules.id, kind: hostedLeaguesForRules.kind, commissionerUserId: hostedLeaguesForRules.commissionerUserId, settings: hostedLeaguesForRules.settings }).from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, draft.leagueId));
  // Open teams draft themselves (D2): a public room keeps every team, whatever its kind.
  const roomSeats = draftOptionsOf(draft).autodraftOpenTeams === true;
  if (!league || (!roomSeats && !isClaimedOnlyKind(league.kind))) return draft;
  const franchises: { id: string; userId: string | null }[] = await tx.select({ id: hostedFranchises.id, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, draft.leagueId));
  const claimed = new Set(franchises.filter((f) => !!f.userId).map((f) => f.id));
  const order = (draft.draftOrder as string[]) ?? [];
  // Auto-drafted teams: the commissioner can keep open seats as teams FanRanked drafts for.
  // Every seat stays; the open ones are marked so each of their picks is made the moment they come up.
  if (roomSeats || openSeatsModeOf(league.settings) === "autodraft") {
    const phantoms = order.filter((id) => !claimed.has(id));
    if (claimed.size < 1 || order.length < 2) throw err("too_few_teams", "The draft needs at least one claimed team and two teams in all to start.");
    if (phantoms.length === 0) return draft;
    await saveDraftOptions(tx, draft.id, { phantoms });
    await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId: league.commissionerUserId, action: "draft_seats_autodrafted", payload: { draftId: draft.id, phantoms } });
    // A public room's house teams (E7) are phantoms too: the line counts them apart, as teams Frank drafts.
    const house = new Set(houseTeamsOf(league.settings, [draft]));
    const houseCount = phantoms.filter((id) => house.has(id)).length;
    const body = autodraftStartLine(order.length, phantoms.length - houseCount, houseCount);
    await postSystemLine(tx, draft.id, body, nowMs);
    return (await draftById(tx, draft.id))!;
  }
  // A house team (Frank as a Team in a Football Playoff Draft, spec 2.10) has no manager but is never an open seat:
  // it stays, and only claimed teams count toward the two a draft needs.
  const house = new Set(houseTeamsOf(league.settings, [draft]));
  const kept = order.filter((id) => claimed.has(id) || house.has(id));
  if (claimed.size < 2) throw err("too_few_teams", `The draft needs at least two claimed teams to start (${claimed.size} claimed so far).`);
  const removed = franchises.filter((f) => !f.userId && !house.has(f.id)).map((f) => f.id);
  if (removed.length === 0 && kept.length === order.length) return draft;
  if (removed.length) {
    await tx.delete(hostedDraftQueues).where(and(eq(hostedDraftQueues.draftId, draft.id), inArray(hostedDraftQueues.franchiseId, removed)));
    if (await tableExists(tx, "hosted_draft_picks")) {
      await tx.delete(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, draft.leagueId), inArray(hostedDraftPicks.originalFranchiseId, removed)));
    }
    await tx.delete(hostedFranchises).where(and(eq(hostedFranchises.leagueId, draft.leagueId), inArray(hostedFranchises.id, removed)));
  }
  // Draft slots 1..n in the new order; a claimed team outside the order (none expected) keeps its slot after them.
  for (let i = 0; i < kept.length; i++) await tx.update(hostedFranchises).set({ draftPosition: i + 1 }).where(eq(hostedFranchises.id, kept[i]));
  const remaining = franchises.length - removed.length;
  await tx.update(hostedLeaguesForRules).set({ teamCount: remaining, updatedAt: new Date(nowMs) }).where(eq(hostedLeaguesForRules.id, draft.leagueId));
  const flags = draftOptionsOf(draft).instantPick;
  if (flags && removed.some((id) => flags[id])) {
    const next = { ...flags }; for (const id of removed) delete next[id];
    await saveDraftOptions(tx, draft.id, { instantPick: Object.keys(next).length ? next : undefined });
  }
  await tx.update(hostedDrafts).set({ draftOrder: kept, updatedAt: new Date(nowMs) }).where(eq(hostedDrafts.id, draft.id));
  await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId: league.commissionerUserId, action: "draft_seats_removed", payload: { draftId: draft.id, removed, order: kept } });
  const body = `Draft started with ${kept.length} teams. Unclaimed seats were removed.`;
  await postSystemLine(tx, draft.id, body, nowMs);
  return (await draftById(tx, draft.id))!;
}

export async function startDraft(db: HostedDb, draftId: string, nowMs: number) {
  let leagueId: string | null = null;
  const out = await db.transaction(async (tx) => {
    const loaded = await loadDraft(tx, draftId);
    leagueId = loaded.leagueId;
    if (loaded.status === "active") return { alreadyActive: true }; // idempotent
    if (loaded.status !== "scheduled") throw err("bad_state", `cannot start from ${loaded.status}`);
    const draft = await dropUnclaimedSeats(tx, loaded, nowMs);
    await tx
      .update(hostedDrafts)
      .set({ status: "active", startedAt: new Date(nowMs), updatedAt: new Date(nowMs) })
      .where(eq(hostedDrafts.id, draftId));
    await appendEvent(tx, draftId, "draft_started", {});
    // WP8 8.2: the league reads drafting from here until the hand-off; joins and seat changes see it.
    await leagueEntersDraft(tx, draft.leagueId);
    const fresh = { ...draft, status: "active" };
    // WP4 4.3: every seated manager hears the draft is live (the claimed teams only, after dropUnclaimedSeats). An offline
    // draft is held elsewhere, so nobody is told to open the room (its schedule notice and reminder are skipped the same way).
    if (!isOfflineDraft(fresh)) await notifyDraftLifecycleTx(tx, fresh, "draft_started", { nowMs });
    await seedKeeperSlots(tx, fresh, nowMs);
    // Draft Setup's run rules count from what each team holds now, after the keeper cut (draftRun.ts).
    const base = await snapshotFillBase(tx, fresh);
    return moveToPick(tx, base ? await loadDraft(tx, draftId) : fresh, 1, nowMs, { opening: true });
  });
  // The clock worker starts scheduled drafts outside any request; the start drops unclaimed seats and moves the
  // league to drafting, so its shared reads (membership, leagueReadCache) go now.
  if (leagueId) bumpLeague(leagueId);
  return out;
}
