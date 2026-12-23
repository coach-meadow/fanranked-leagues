/**
 * The commissioner's draft writes that used to sit inline in the website's routes (hosted.routes.ts POST
 * /api/hosted/drafts/:id/start, /undo, /force-pick, /clock and DELETE /api/hosted/drafts/:id; hostedFun.routes.ts PUT
 * .../fun/draft/schedule), moved here so the website and the iPhone app (server/mobile/appDraftCommish.ts) run one copy.
 * The engines decide every rule; this module only picks the engine a draft's kind needs and runs the side effects the
 * routes ran after it. The commissioner check stays with each caller (the website's commissionerAction, the app's
 * requireCommissioner).
 */
import { applyPick, ownerForPick, setDraftPickClock } from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import type { HostedDb } from "./core/db";
import { undoAny } from "./auctionEngine";
import { isAuctionDraft, launchDraft } from "./draftLaunch";
import { holdForKeeperCut } from "./draftStartGuard";
import { isOfflineDraft } from "./draftMath";
import type { DraftRoomMembership } from "./draftRoomSnapshot";
import { pickViolationFor, type FactsLookup } from "./draftLegality";
import { outsideGame } from "./outsideGame";
import { cancelScheduledDraft, rescheduleDraft } from "./fun/draftSchedule";
import { lookupPlayerFacts } from "./fun/playerFacts";
import { resolveDraftPool, type PoolFilter } from "./pool";
import { addOnGame } from "./addOnGames";
import { toBoard } from "./fun/gaps";
import { hostedDrafts, hostedLeagues } from "../../shared/models/hostedLeagues";
import { getPlayersWithRankings } from "../storage/players.storage";
import { eq } from "drizzle-orm";
import { isFootballKind } from "../../shared/hosted/funRules";

/** Start Now's refusal for an auction held in person (409 offline_draft). */
export const OFFLINE_START_MESSAGE = "An auction held in person does not start in the room. Enter its results instead with Enter Results.";

/**
 * Rebuilds a scheduled draft's pool right before it starts, for a side game whose pool moves until then (a Playoff
 * Draft and a postseason Long Ball draft take the October field as it stands); any other draft keeps the pool it has.
 */
export async function refreshDraftPool(db: HostedDb, draftId: string, kind?: string | null): Promise<unknown> {
  if (kind === undefined) {
    const [row] = await db.select({ kind: hostedLeagues.kind }).from(hostedDrafts).innerJoin(hostedLeagues, eq(hostedLeagues.id, hostedDrafts.leagueId)).where(eq(hostedDrafts.id, draftId));
    kind = row?.kind ?? null;
  }
  return addOnGame(kind)?.refreshDraftPool?.(db, draftId, async () => toBoard(await getPlayersWithRankings("season_long")));
}

/**
 * Start Now: a football draft builds its pool from the confirmed field (spec D3a); a Playoff Draft or postseason Long
 * Ball draft rebuilds its frozen pool from the field as it stands now; every other draft launches (the keeper cut, the
 * minors pools, a random order still waiting). An offline snake draft starts here too; an auction held in person still does not. `confirmKeeperCut`: the
 * commissioner has read what the start does to keepers; without it a start that would cut them is refused with the
 * numbers.
 */
export async function startDraftNow(db: HostedDb, dm: DraftRoomMembership, actorUserId: string, nowMs: number, opts: { confirmKeeperCut?: boolean; app?: boolean } = {}): Promise<unknown> {
  if (isOfflineDraft(dm.draft) && (await isAuctionDraft(db, dm.draft.id))) throw new DraftEngineError("offline_draft", OFFLINE_START_MESSAGE);
  if (isFootballKind(dm.league.kind)) return outsideGame().startDraftNow(db, dm.league.id, actorUserId, nowMs);
  // A start that cuts keepers waits for the commissioner's confirm (draftStartGuard.ts): 409 keeper_cut_confirm.
  await holdForKeeperCut(db, dm.draft.id, "start", { confirmed: opts.confirmKeeperCut === true, app: opts.app, nowMs });
  if (dm.draft.status === "scheduled") {
    await refreshDraftPool(db, dm.draft.id, dm.league.kind)
      .catch((e) => console.warn(`[hosted] draft ${dm.draft.id} pool refresh failed; starting on the scheduled pool:`, e));
  }
  return launchDraft(db, dm.draft.id, actorUserId, nowMs);
}

/**
 * Undo the last pick. A football draft undoes only while it runs (D8); its league is playing once the draft is done.
 * `pickNo` (DC7): the pick the commissioner saw as the last one; the engine refuses with 409 stale_undo, inside the
 * undo's own transaction, when another pick has become the last one since. Left out, the last pick is undone.
 */
export function undoDraftPick(db: HostedDb, dm: DraftRoomMembership, actorUserId: string, nowMs: number, input: { pickNo?: unknown } = {}): Promise<unknown> {
  const n = Number(input.pickNo);
  const target = { pickNo: input.pickNo != null && Number.isInteger(n) && n > 0 ? n : null };
  return isFootballKind(dm.league.kind) ? outsideGame().undoLastPick(db, dm.draft, actorUserId, nowMs, target) : undoAny(db, dm.draft.id, actorUserId, nowMs, target);
}

/**
 * Force Pick: the commissioner makes the pick on the clock. The player is checked against the team that owns the pick
 * now. A stale pickNo is refused by
 * applyPick either way.
 */
export async function forceDraftPick(db: HostedDb, dm: DraftRoomMembership, actorUserId: string, input: { pickNo: unknown; playerId: unknown; slot?: unknown }, nowMs: number) {
  const pool = await resolveDraftPool(dm.draft.poolFilter as PoolFilter, { leagueId: dm.draft.leagueId });
  const pickNo = Number(input.pickNo);
  const playerId = String(input.playerId ?? "");
  const v = await ownerPickProblem(db, dm, pickNo, playerId, lookupPlayerFacts);
  if (v) throw new DraftEngineError("position_limit", v);
  return applyPick(db as any, {
    draftId: dm.draft.id, pickNo, playerId,
    madeBy: "commissioner", madeByUserId: actorUserId, isInPool: (id) => pool.has(id),
    slot: typeof input.slot === "string" && input.slot ? input.slot : null,
  }, nowMs);
}

/** Why the team that owns pick `pickNo` may not draft this player under the league's draft limits, or null. */
async function ownerPickProblem(db: HostedDb, dm: DraftRoomMembership, pickNo: number, playerId: string, lookup: FactsLookup): Promise<string | null> {
  if (dm.draft.currentPickNo == null || !Number.isInteger(pickNo) || pickNo <= 0) return null;
  const fid = (await ownerForPick(db as any, dm.draft, pickNo)).franchiseId;
  return pickViolationFor(db, dm.league, dm.draft.id, fid, playerId, lookup);
}

/**
 * Why the website's /pick may not take this player, or null (setup tiers, Sep 27 2026): the league's draft limits for
 * the caller's own team; for a commissioner with no team here, for the team that owns the pick, as Force Pick checks
 * (SD7: that pick used to skip the fit and MLB-team checks).
 */
export function roomPickProblem(db: HostedDb, dm: DraftRoomMembership, input: { pickNo: unknown; playerId: unknown }, lookup: FactsLookup = lookupPlayerFacts): Promise<string | null> {
  const playerId = String(input.playerId ?? "");
  if (dm.mine) return pickViolationFor(db, dm.league, dm.draft.id, dm.mine.id, playerId, lookup);
  return ownerPickProblem(db, dm, Number(input.pickNo), playerId, lookup);
}

/** Set Clock: a running draft's pick clock from the next pick on; `restart` starts the pick on the clock over on it. */
export async function setDraftClock(db: HostedDb, dm: DraftRoomMembership, actorUserId: string, input: { seconds: unknown; restart: boolean }, nowMs: number) {
  return setDraftPickClock(db, dm.draft.id, { seconds: Number(input.seconds), restart: input.restart, auction: await isAuctionDraft(db, dm.draft.id) }, actorUserId, nowMs);
}

/** The league's Discord server events follow its draft time (server/discord/events.ts); best effort, in the background. */
function syncDiscordEvents(db: HostedDb, leagueId: string): void {
  import("../discord/events").then((ev) => ev.syncEventsInBackground(db, leagueId)).catch(() => undefined);
}

/** Change Time: rescheduleDraft, then the league's Discord events follow. */
export async function rescheduleLeagueDraft(...args: Parameters<typeof rescheduleDraft>): ReturnType<typeof rescheduleDraft> {
  const out = await rescheduleDraft(...args);
  syncDiscordEvents(args[0], args[1].id);
  return out;
}

/** Cancel Draft: cancelScheduledDraft, then the league's Discord events follow. */
export async function cancelLeagueDraft(...args: Parameters<typeof cancelScheduledDraft>): ReturnType<typeof cancelScheduledDraft> {
  const out = await cancelScheduledDraft(...args);
  syncDiscordEvents(args[0], args[1].id);
  return out;
}
