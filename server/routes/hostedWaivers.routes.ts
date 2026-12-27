/**
 * Waiver claims and FAAB (FR-TXN-1/2): make, edit, order and cancel a claim, the league's waiver order and FAAB
 * changes, and running the waivers.
 */
import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { resolveWaiverSettings, claimRunsAt, claimPoolFor } from "@shared/hosted/waivers";
import { fieldAt, spreadOf } from "@shared/hosted/jsonRead";
import { MAX_ALT_DROPS } from "@shared/hosted/claimGroups";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { clockNow } from "../lib/clock";
import { dynastyRosterMove } from "../hosted/fun/rosterMove";
import { contestActor, outsideContest } from "../hosted/outsideContest";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { runLeagueWaivers, playersOnWaivers, setWaiverOrder, claimsWaiting, settlingClaims } from "../hosted/waiverEngine";
import { waiversRead } from "../hosted/waiversRead";
import { waiverContests } from "../hosted/waiverContests";
import { isDynasty } from "../hosted/fun/dynastyShell";
import { submitWaiverClaim, editWaiverClaim, cancelWaiverClaim, type ClaimActor, processWaivers, commissionerAdjustFaab } from "../hosted/transactionEngine";
import { saveClaimGroups, saveClaimOrder } from "../hosted/claimGroups";
import type { Membership } from "../hosted/membership";
import { leagueAction } from "./hostedRequest";

const router = Router();

router.post("/api/hosted/leagues/:id/waivers", isAuthenticated, leagueAction("team", async (m, req) => {
  const playerId = String(req.body?.playerId ?? "");
  // Alternate drops: up to two fallbacks tried when the first drop is gone by run time.
  const altDrops = Array.isArray(req.body?.altDropPlayerIds) ? req.body.altDropPlayerIds.map(String).slice(0, MAX_ALT_DROPS) : undefined;
  // WA9: a season league's claim goes through the normal move path, so a locked week, open pickups, a player with claims
  // still waiting and every other timing rule hold for the Waivers claim sheet too.
  if (isDynasty(m.league)) {
    const out = await dynastyRosterMove(db as any, m.league, { id: m.mine!.id, name: m.mine!.name }, req.user.id,
      { add: playerId || null, drop: req.body?.dropPlayerId ? String(req.body.dropPlayerId) : null, bid: Number(req.body?.bid ?? 0), altDrops }, { byCommissioner: false });
    outsideContest().noteMove({ leagueId: m.league.id, franchiseId: m.mine!.id, actorUserId: contestActor(req), kind: "claimed" in out ? "claim" : "add", playerId, atMs: clockNow() });
    // The answer stays the claim row it always was (its id, bid, run time), with the move's fields beside it, whenever the
    // move left a claim or a queued move behind; an add that happened at once has no row and answers with the move alone.
    const claimId = "claimed" in out ? out.claimId : "queued" in out ? out.body?.claimId : null;
    const [row] = claimId ? await (db as any).select().from(hostedWaiverClaims).where(and(eq(hostedWaiverClaims.id, String(claimId)), eq(hostedWaiverClaims.leagueId, m.league.id))) : [];
    return row ? { ...out, ...row } : out;
  }
  // Hardening plan 1.2: the run time comes from the league's waiver settings, never from the client,
  // so the post-drop hold and the weekly move limit cannot be dodged.
  const ws = resolveWaiverSettings(m.league.settings, m.league.kind ?? undefined);
  const held = await playersOnWaivers(db as any, m.league, clockNow());
  const at = claimRunsAt(ws, clockNow(), held.get(playerId));
  const claim = await submitWaiverClaim(db as any, {
    leagueId: m.league.id,
    franchiseId: m.mine!.id,
    playerId,
    dropPlayerId: req.body?.dropPlayerId ? String(req.body.dropPlayerId) : undefined,
    altDropPlayerIds: altDrops,
    bid: Number(req.body?.bid ?? 0),
    processAfterMs: at ?? undefined,
    // A claim on a free agent goes by the free agent system, one on a player on waivers by the waiver mode.
    pool: claimPoolFor(held.get(playerId), clockNow()),
  });
  outsideContest().noteMove({ leagueId: m.league.id, franchiseId: m.mine!.id, actorUserId: contestActor(req), kind: "claim", playerId, atMs: clockNow() });
  return claim;
}));

/**
 * Claims management: change a pending claim's bid or drop, or cancel it, until the run takes it. Body for
 * PATCH: { bid?, dropPlayerId? (null removes it), altDropPlayerIds? }. The engine checks the team, the state and the rules.
 */
const claimActor = (m: Membership, req: any): ClaimActor => ({ franchiseIds: m.owned.map((f) => f.id), isCommissioner: !!m.isCommissioner, userId: req.user.id });
router.patch("/api/hosted/leagues/:id/waivers/:claimId", isAuthenticated, leagueAction("team", (m, req) => editWaiverClaim(db as any, {
  leagueId: m.league.id,
  claimId: String(req.params.claimId),
  actor: claimActor(m, req),
  bid: req.body?.bid != null ? Number(req.body.bid) : undefined,
  dropPlayerId: req.body && "dropPlayerId" in req.body ? (req.body.dropPlayerId ? String(req.body.dropPlayerId) : null) : undefined,
  altDropPlayerIds: Array.isArray(req.body?.altDropPlayerIds) ? req.body.altDropPlayerIds.map(String).slice(0, MAX_ALT_DROPS) : undefined,
})));

router.delete("/api/hosted/leagues/:id/waivers/:claimId", isAuthenticated, leagueAction("team", (m, req) =>
  cancelWaiverClaim(db as any, { leagueId: m.league.id, claimId: String(req.params.claimId), actor: claimActor(m, req), nowMs: clockNow() })));

/**
 * Contingency groups: a manager's whole group list, replaced in one call. Each group names two or more
 * of their pending claims and how many adds the run may award from it. The run skips the rest.
 */
router.put("/api/hosted/leagues/:id/waivers/groups", isAuthenticated, leagueAction("team", async (m, req) => ({
  groups: await saveClaimGroups(db as any, m.league.id, m.mine!.id, req.body?.groups),
})));

/** The commissioner adds to or takes from a team's FAAB: a signed amount, this season or next, with a reason. */
router.post("/api/hosted/leagues/:id/faab/adjust", isAuthenticated, leagueAction("commissioner", (m, req) => commissionerAdjustFaab(db as any, m.league, m.franchises, req.user.id, {
  franchiseId: String(req.body?.franchiseId ?? ""),
  amount: Number(req.body?.amount),
  season: req.body?.season != null && req.body.season !== "" ? Number(req.body.season) : null,
  reason: req.body?.reason,
})));

/** Hardening plan 4.5: the order a manager wants their own pending claims decided in. */
/** The commissioner resets a rolling league's waiver order: a full order, or preset "reverse_standings" / "reverse_draft". */
router.put("/api/hosted/leagues/:id/waivers/priority", isAuthenticated, leagueAction("commissioner", async (m, req) => {
  const preset = req.body?.preset === "reverse_standings" || req.body?.preset === "reverse_draft" ? req.body.preset : undefined;
  const priority = await setWaiverOrder(db as any, m.league, { order: req.body?.order, preset }, req.user.id);
  return { priority };
}));

router.put("/api/hosted/leagues/:id/waivers/order", isAuthenticated, leagueAction("team", async (m, req) => ({
  order: await saveClaimOrder(db as any, m.league.id, m.mine!.id, req.body?.claimIds),
})));

// The Waivers list as this member reads it (server/hosted/waiversRead.ts): who sees which claim and bid is decided there.
router.get("/api/hosted/leagues/:id/waivers", isAuthenticated, leagueAction("member", async (m) => {
  // Who bid on each awarded player (waiverContests.ts). The list still answers when that read fails; the column stays blank.
  const [read, contests] = await Promise.all([waiversRead(db as any, m), waiverContests(db as any, m).catch((e) => { console.warn("[hosted-waivers] contests:", e); return undefined; })]);
  return { ...read, contests };
}));

/** The claims a switch to first come, first served would settle, for League Settings' warning before the save. */
router.get("/api/hosted/leagues/:id/waivers/settling", isAuthenticated, leagueAction("commissioner", (m) =>
  settlingClaims(db as any, m.league, { ...spreadOf(m.league.settings), waivers: { ...spreadOf(fieldAt(m.league.settings, "waivers")), mode: "continual" } })));

router.post("/api/hosted/leagues/:id/waivers/process", isAuthenticated, leagueAction("commissioner", async (m, req) => {
  const nowMs = clockNow();
  // Priority: explicit order, else the league's waiver mode decides (plan 2.2).
  const result = Array.isArray(req.body?.priorityOrder) && req.body.priorityOrder.length
    ? await processWaivers(db as any, m.league.id, req.body.priorityOrder.map(String), nowMs)
    : await runLeagueWaivers(db as any, m.league, nowMs);
  // Nothing was due: the claims still waiting for their run time, so the button can say why it decided none.
  return result.processed ? result : { ...result, ...(await claimsWaiting(db as any, m.league.id, nowMs)) };
}));

export default router;
