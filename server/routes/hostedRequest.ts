/**
 * What the core hosted league routers share (hosted.routes.ts and the files it mounts): the engine's refusals, the
 * caller's place in the league or draft in the URL, and the wrappers that check it, run a handler and answer.
 */
import { eq } from "drizzle-orm";
import { hostedTrades } from "@shared/schema";
import { db } from "../db";
import { draftErrorResponse } from "../hosted/draftEngine";
import { chatSafetyResponse } from "../hosted/chatSafety";
import { keeperCutConfirmResponse } from "../hosted/draftStartGuard";
import { hostedWriteLimiter } from "../hosted/rateLimit";
import { playerRowsFor } from "../hosted/transactions";
import { outsideContest } from "../hosted/outsideContest";
import { loadMembership as loadLeagueMembership, type Membership } from "../hosted/membership";
import { auditAdminDraftWrite, loadDraftRoomMembership } from "../hosted/draftAccess";
import { draftGateBlock } from "../hosted/fun/draftGate";
import { draftStartErrorFor } from "../hosted/draftStart";
import { tradeSideOf } from "../hosted/actingFranchise";
import { isSample } from "../hosted/leagueViewer";
import { isVisibilityError } from "../hosted/leagueVisibility";
import { leagueChecks, refuse, replyFailed } from "./hostedMember";

/** One write budget a minute per member across every core hosted write (C9). */
export const writeLimiter = hostedWriteLimiter(60, 60_000);

export function engineErrors(res: any, err: unknown): boolean {
  // Engine errors, plus a pick that lost a race (stale pick or a 23505 on the picks index): 409, never a 500. A
  // settings save the Grand Prize guard stopped is a 409 too, with the warning for the confirm dialog. A chat safety
  // refusal carries its own status (hosted/chatSafety.ts).
  const out = keeperCutConfirmResponse(err) ?? draftErrorResponse(err) ?? outsideContest().heldSaveResponse(err) ?? chatSafetyResponse(err);
  if (!out) return false;
  res.status(out.status).json(out.body);
  return true;
}

/** Load a league and the caller's role in it (hosted/membership.ts). A public league is not open to non-members here. */
export const loadMembership = (idOrNumber: string, userId: string) => loadLeagueMembership(db as any, idOrNumber, userId);

/** The same league, checked for what a route needs; the refusal is sent when it is not met. */
export const { memberOrReply, commissionerOrReply } = leagueChecks({});

/**
 * Draft tab Direction A: a scheduled fun-kind draft's room and pool open an hour before the
 * start. Members get 423 with the open time until then; commissioners, co-commissioners and admins get in
 * any time (draftGate.ts). Sends the 423 and returns true when the caller must wait.
 */
export function roomClosed(dm: { league: any; draft: any }, req: any, res: any): boolean {
  const block = draftGateBlock({ league: dm.league, draft: dm.draft, userId: req.user?.id, email: req.user?.email ?? null, nowMs: Date.now() });
  if (!block) return false;
  // WP4 4.2: the closed screen says why the last start did not go through, when the worker recorded one.
  res.status(423).json({ ...block, startError: draftStartErrorFor(dm.league.settings, dm.draft.id) });
  return true;
}

/** ?rankings=1 from a manager with a team: the My Team Draft Rankings card reads the pool before the room opens. */
export function rankingsRead(dm: { mine?: unknown }, req: any): boolean {
  return req.query?.rankings === "1" && !!dm.mine;
}

export const loadDraftMembership = (draftId: string, userId: string, opts: { turn?: boolean } = {}) => loadDraftRoomMembership(db as any, draftId, userId, opts);

type DraftMembership = NonNullable<Awaited<ReturnType<typeof loadDraftMembership>>>;

/** The draft in :id with the caller's place in its league; 404 when there is no such draft. */
const draftOrReply = async (req: any, res: any): Promise<DraftMembership | null> =>
  (await loadDraftMembership(req.params.id, req.user.id)) ?? refuse(res, 404, "Draft not found");

/** A member's; 403 for anyone else. */
export async function draftMemberOrReply(req: any, res: any): Promise<DraftMembership | null> {
  const dm = await draftOrReply(req, res);
  return !dm || dm.isMember ? dm : refuse(res, 403, "Not a member");
}

/** The commissioner's; 403 for anyone else. */
export async function draftCommissionerOrReply(req: any, res: any): Promise<DraftMembership | null> {
  const dm = await draftOrReply(req, res);
  return !dm || dm.isCommissioner ? dm : refuse(res, 403, "Commissioner only");
}

/** A manager's, with the team they act as; 403 for anyone with no team here. */
export async function draftTeamOrReply(req: any, res: any): Promise<(DraftMembership & { mine: NonNullable<DraftMembership["mine"]> }) | null> {
  const dm = await draftOrReply(req, res);
  return !dm || dm.mine ? (dm as any) : refuse(res, 403, "You have no team in this league");
}

/** A commissioner's draft action; an admin's own write is audited. */
export function commissionerAction(
  handler: (dm: DraftMembership, req: any) => Promise<unknown>,
) {
  return async (req: any, res: any) => {
    try {
      const dm = await draftCommissionerOrReply(req, res);
      if (!dm) return;
      const out = await handler(dm, req);
      await auditAdminDraftWrite(db as any, dm, req.user.id, String(req.path ?? "").split("/").slice(5).join("/") || "action");
      res.json(out);
    } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] commissioner action error:", "Action failed"); }
  };
}

/** Multiple teams per manager: on a trade URL, act as the caller's team that is party to the deal. */
export const tradeSide = (m: Membership, trade: any, parties?: string[]): string => tradeSideOf(m, trade, parties);

/** The trade in :tradeId with the caller's place in its league (null when they have none); 404 when there is no such trade. */
export async function tradeOrReply(req: any, res: any) {
  const [trade] = await db.select().from(hostedTrades).where(eq(hostedTrades.id, req.params.tradeId));
  return trade ? { trade, m: await loadMembership(trade.leagueId, req.user.id) } : refuse(res, 404, "Trade not found");
}

/**
 * `who`: "member", "commissioner", "team", or "reporter": a member, or in a sample league anyone signed in, for Report
 * and Block only (sample.ts SAMPLE_SAFETY_WRITES lets those two writes past the sample gate as the visitor themselves).
 */
export function leagueAction(
  who: "member" | "commissioner" | "team" | "reporter",
  handler: (m: Membership, req: any) => Promise<unknown>,
) {
  return async (req: any, res: any) => {
    try {
      const m = await loadMembership(req.params.id, req.user.id);
      if (!m) return res.status(404).json({ error: "League not found" });
      if (who === "commissioner" && !m.isCommissioner) return res.status(403).json({ error: "Commissioner only" });
      if (who === "member" && !m.isMember) return res.status(403).json({ error: "Not a member" });
      if (who === "reporter" && !m.isMember && !isSample(m.league)) return res.status(403).json({ error: "Not a member" });
      if (who === "team" && !m.mine) return res.status(403).json({ error: "You have no team in this league" });
      res.json(await handler(m, req));
    } catch (err) {
      if (engineErrors(res, err)) return;
      if (isVisibilityError(err)) return res.status(err.status).json({ error: err.message });
      replyFailed(res, err, "[hosted] league action error:", "Action failed");
    }
  };
}

/** Names for arbitrary player ids referenced by trades/waivers payloads. */
export const playersById = (ids: string[]) => playerRowsFor(db as any, ids);
