/**
 * A team's queue and auto-draft, a new manager taking over a team mid-draft, and a draft run to the end by itself.
 */
import { and, eq, inArray } from "drizzle-orm";
import { isFootballKind, isSeasonKind } from "@shared/hosted/funRules";
import {
  hostedDrafts, hostedDraftSelections, hostedDraftQueues, hostedFranchises, hostedLeagueAudit, type HostedDraft,
  hostedLeagues as hostedLeaguesForRules,
} from "../../shared/models/hostedLeagues";
import { fieldAt } from "@shared/hosted/jsonRead";
import { isOpenFranchise } from "../../shared/hosted/join";
import { clockNow } from "../lib/clock";
import { notifyDraftLifecycleTx } from "./notifyEvents";
import { signalQueueSaved } from "./draftStream";
import { totalPicks, draftOptionsOf, AUTO_DRAFT_MS, autoDraftOf, isOfflineDraft } from "./draftMath";
import { saveDraftOptions } from "./draftOptions";
import { leagueEntersDraft, handOffCompletedDraft } from "./draftHandoff";
import { auctionQueuePool } from "./auctionEngine";
import { snapshotFillBase } from "./draftRun";
import { draftById } from "./rows";
import type { HostedDb } from "./core/db";
import { err } from "./core/errors";
import { loadDraft, appendEvent, postSystemLine } from "./draftEvents";
import { ownerForPick, balancePick, markDraftPicksUsed } from "./draftPickOwners";
import { queuedChoice, draftTwoWayRule, poolCheckFor, canonicalAutopick } from "./draftChoices";
import { takenTracker } from "./draftTaken";
import { recordSelection, moveToPick, withoutTeam, skipTeamsOut, passNoLegalPick, postRoomLines } from "./draftMoves";
import { deadlineFor, quickClockOf, enqueueClockNotifications, supersedeClockNotices } from "./draftClock";
import { dropUnclaimedSeats } from "./draftOpening";
import { seedKeeperSlots } from "./draftKeeperSeats";

/**
 * Save a team's queue, watch list and switches. A value left undefined keeps what is saved: the website sends only what the manager changed, so its save never wipes the app's watch list or puts back a
 * switch another screen moved. A team with no row yet starts from an empty queue and watch list.
 *
 * `autopickEnabled` is the old "Auto-pick from my queue" switch. It is still saved and sent back, because the iPhone
 * app reads and writes it, but no pick reads it: a missed clock always takes the queue first. The one
 * switch left is `instantPick`, "Auto-Pick From My Queue": the top queued player goes in the moment the team is up.
 */
export async function setQueue(
  db: HostedDb,
  draftId: string,
  franchiseId: string,
  queue: string[] | undefined,
  watchlist: string[] | undefined,
  autopickEnabled: boolean | undefined,
  /** Pick from my queue as soon as I'm on the clock; undefined leaves the setting alone. */
  instantPick?: boolean,
  /** The website room's own id for this save, sent back in queue_saved so that room knows its echo (DC1). */
  saveId?: string | null,
) {
  const out = await db.transaction(async (tx) => {
    // AU6: an auction's queue keeps only players in its pool, so the clock's nomination never reaches outside it.
    const inPool = await auctionQueuePool(tx, draftId);
    const saved = queue && inPool ? queue.filter(inPool) : queue;
    const existing = await tx
      .select({ id: hostedDraftQueues.id })
      .from(hostedDraftQueues)
      .where(and(eq(hostedDraftQueues.draftId, draftId), eq(hostedDraftQueues.franchiseId, franchiseId)));
    if (existing.length > 0) {
      await tx
        .update(hostedDraftQueues)
        .set({ ...(saved ? { queue: saved } : {}), ...(watchlist ? { watchlist } : {}), ...(autopickEnabled != null ? { autopickEnabled } : {}), updatedAt: new Date(clockNow()) })
        .where(eq(hostedDraftQueues.id, existing[0].id));
    } else {
      await tx.insert(hostedDraftQueues).values({ draftId, franchiseId, queue: saved ?? [], watchlist: watchlist ?? [], autopickEnabled: autopickEnabled ?? true });
    }
    // A queue saved without the switch reads the switch as saved: the website sends it only when the manager moves it.
    if (instantPick != null || queue) {
      const draft = await loadDraft(tx, draftId);
      const had = !!draftOptionsOf(draft).instantPick?.[franchiseId];
      if (instantPick != null && had !== instantPick) {
        const flags = { ...(draftOptionsOf(draft).instantPick ?? {}) };
        if (instantPick) flags[franchiseId] = true; else delete flags[franchiseId];
        await saveDraftOptions(tx, draftId, { instantPick: Object.keys(flags).length ? flags : undefined });
      }
      // Switched on (or the queue changed) while on the clock: draft now rather than wait for the next turn.
      if ((instantPick ?? had) && draft.status === "active" && draft.currentPickNo != null && !fieldAt(draft, "currentLot") && !isOfflineDraft(draft)) {
        const owner = await ownerForPick(tx, draft, draft.currentPickNo);
        if (owner.franchiseId === franchiseId) {
          const choice = await queuedChoice(tx, draft, franchiseId, (await takenTracker(tx, draft)).forTeam(franchiseId));
          if (choice) {
            const fresh = await loadDraft(tx, draftId);
            await recordSelection(tx, fresh, owner, draft.currentPickNo, choice, "autopick");
            await moveToPick(tx, fresh, draft.currentPickNo + 1, clockNow());
            return { ok: true, picked: choice };
          }
        }
      }
    }
    return { ok: true };
  });
  // Committed: the team's open website rooms read their queue again (DC1, Nov 22 2026). Nothing of the queue goes out.
  signalQueueSaved(draftId, franchiseId, saveId);
  return out;
}

/**
 * A team's Auto-Draft switch: its manager's own, or the commissioner's for any team. On: every pick of theirs goes in AUTO_DRAFT_MS after they come on
 * the clock, from their queue and then the best available; if they are on the clock now with more time than that, the
 * clock drops to the countdown. Off: the normal clock; if they are on the clock inside the countdown, they get the
 * round's full clock back. Works before the draft starts too. Off is refused once a public room's Opening Day
 * backstop has put every team on (D4).
 *
 * A team with no manager is on Auto-Draft with no flag (autoDraftOf). Off for such a team lists it in
 * openTeamsOnClock, so the commissioner can pick for it on the full clock; On takes it off that list.
 */
export async function setAutoDraft(db: HostedDb, draftId: string, franchiseId: string, on: boolean, nowMs: number) {
  return db.transaction(async (tx) => {
    const draft = await loadDraft(tx, draftId);
    if (draft.status === "complete") throw err("bad_state", "the draft is over");
    if (isOfflineDraft(draft)) throw err("offline_draft", "The commissioner enters the picks in an offline draft, so there is no auto-draft.");
    // The Opening Day backstop (Best Ball 40 plan D4) put every team of a public room on auto-draft until the draft ends.
    if (!on && draftOptionsOf(draft).backstopAt) throw err("bad_state", "Opening Day is close, so every team stays on auto-draft for the rest of this draft.");
    const [team] = await tx.select({ id: hostedFranchises.id, userId: hostedFranchises.userId, leagueId: hostedFranchises.leagueId }).from(hostedFranchises).where(eq(hostedFranchises.id, franchiseId));
    if (!team || team.leagueId !== draft.leagueId) throw err("not_found", "That team is not in this draft.");
    const had = !!autoDraftOf(draft, team);
    const flags = { ...(draftOptionsOf(draft).autoDraft ?? {}) };
    const byHand = new Set(draftOptionsOf(draft).openTeamsOnClock ?? []);
    if (isOpenFranchise(team)) {
      // No manager: on is the rule itself, so only the commissioner's "I pick for this team" is stored.
      delete flags[franchiseId];
      if (on) byHand.delete(franchiseId); else byHand.add(franchiseId);
    } else if (on) flags[franchiseId] = "chosen"; else delete flags[franchiseId];
    // Switching it off starts the team's count of misses in a row over, so one more miss doesn't switch it back on.
    await saveDraftOptions(tx, draftId, { autoDraft: Object.keys(flags).length ? flags : undefined, openTeamsOnClock: byHand.size ? Array.from(byHand) : undefined, ...(on ? {} : { missStreak: withoutTeam(draftOptionsOf(draft).missStreak, franchiseId) }) });
    if (had !== on) await appendEvent(tx, draftId, "auto_draft", { franchiseId, on, reason: "switch" });
    if (draft.status === "active" && draft.currentPickNo != null && !fieldAt(draft, "currentLot")) {
      const owner = await ownerForPick(tx, draft, draft.currentPickNo);
      if (owner.franchiseId === franchiseId) {
        const left = draft.currentPickDeadline ? new Date(draft.currentPickDeadline).getTime() - nowMs : Infinity;
        const deadline = on && left > AUTO_DRAFT_MS ? new Date(nowMs + AUTO_DRAFT_MS)
          : !on && left <= AUTO_DRAFT_MS ? deadlineFor(draft, nowMs, draft.currentPickNo) : null;
        if (deadline) {
          await tx.update(hostedDrafts).set({ currentPickDeadline: deadline, updatedAt: new Date(nowMs) }).where(eq(hostedDrafts.id, draftId));
          await appendEvent(tx, draftId, "clock_started", { pickNo: draft.currentPickNo, franchiseId, deadline: deadline.toISOString() });
        }
      }
    }
    return { ok: true, autoDraft: on };
  });
}

/** The room's line when a manager claims an open team while its draft runs (DR7). */
export const lateClaimLine = (team: string): string => `${team} has a manager now, who makes the team's picks from here.`;

/**
 * A manager claimed an open team while its full-season league's draft runs:
 * the picks already made stand and the team's picks are the manager's from here, with no pause. A team with a manager is
 * off the open team's Auto-Draft by rule (autoDraftOf), so its next turn gets the draft's own clock; when the team is on
 * the clock now inside the open team's short countdown, the pick gets the round's full clock, so it is the manager's to
 * make. A paused draft needs nothing more: its resume gives a managed team's pick at least a minute (resumeDraft). The
 * room hears who took the team. Null when the team's league is not a full-season league or no draft of it is running.
 */
export async function lateClaimTakesClock(db: HostedDb, franchiseId: string, nowMs: number): Promise<{ draftId: string; clock: boolean } | null> {
  return db.transaction(async (tx) => {
    const [team] = await tx.select({ id: hostedFranchises.id, leagueId: hostedFranchises.leagueId, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.id, franchiseId));
    if (!team?.userId) return null;
    const [league] = await tx.select({ kind: hostedLeaguesForRules.kind }).from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, team.leagueId));
    if (!league || !isSeasonKind(league.kind)) return null;
    const running = (await tx.select({ id: hostedDrafts.id, draftOrder: hostedDrafts.draftOrder }).from(hostedDrafts)
      .where(and(eq(hostedDrafts.leagueId, team.leagueId), inArray(hostedDrafts.status, ["active", "paused"]))))
      .find((x: { id: string; draftOrder: unknown }) => ((x.draftOrder as string[] | null) ?? []).includes(franchiseId));
    if (!running) return null;
    const draft = await loadDraft(tx, running.id);
    let clock = false;
    if (draft.status === "active" && draft.currentPickNo != null && !fieldAt(draft, "currentLot")
      && (await ownerForPick(tx, draft, draft.currentPickNo)).franchiseId === franchiseId && (await quickClockOf(tx, draft, franchiseId)) == null) {
      const left = draft.currentPickDeadline ? new Date(draft.currentPickDeadline).getTime() - nowMs : Infinity;
      if (left <= AUTO_DRAFT_MS) {
        const deadline = deadlineFor(draft, nowMs, draft.currentPickNo);
        await tx.update(hostedDrafts).set({ currentPickDeadline: deadline, updatedAt: new Date(nowMs) }).where(eq(hostedDrafts.id, draft.id));
        await appendEvent(tx, draft.id, "clock_started", { pickNo: draft.currentPickNo, franchiseId, deadline: deadline.toISOString() });
        await enqueueClockNotifications(tx, draft, franchiseId, draft.currentPickNo, deadline, nowMs);
        clock = true;
      }
    }
    await postSystemLine(tx, draft.id, lateClaimLine(String(team.name ?? "A team")), nowMs);
    return { draftId: draft.id, clock };
  });
}

/**
 * Every team in a draft still running that is not on auto-draft by its own switch goes on it, the switch a manager
 * uses. How many it switched. Every run also switches the team on the clock on again, which pulls its pick in to the
 * auto-draft countdown when it has longer to run (setAutoDraft's rule): a draft paused at the backstop and resumed
 * later gives that pick the clock it had left (resumeDraft does that in every league), so it waits for the next run
 * at most, not up to two hours. Both backstops use it: a public room's Opening Day backstop (Best Ball 40 plan D4)
 * and the Football Playoff Draft's kickoff backstop (football playoff spec EN1).
 */
export async function autodraftEveryTeam(db: HostedDb, draftId: string, nowMs: number): Promise<number> {
  const draft = await draftById(db, draftId);
  if (!draft || (draft.status !== "active" && draft.status !== "paused")) return 0;
  const flags = draftOptionsOf(draft).autoDraft ?? {};
  const teams = ((draft.draftOrder as string[] | null) ?? []).filter((id) => flags[id] !== "chosen");
  for (const id of teams) await setAutoDraft(db, draftId, id, true, nowMs);
  if (draft.status === "active" && draft.currentPickNo != null) {
    const { franchiseId } = await ownerForPick(db, draft, draft.currentPickNo);
    if (!teams.includes(franchiseId)) await setAutoDraft(db, draftId, franchiseId, true, nowMs);
  }
  return teams.length;
}

/**
 * Run automated draft: a scheduled draft drafts every open pick in one pass, each
 * team from its queue first and then best available by consensus rank. Keeper slots are seeded
 * first exactly as at a normal start, every pick is a normal selection with its pick_made event,
 * the pick rows are spent, and the rosters are filled once the board is complete.
 */
export async function runAutomatedDraft(
  db: HostedDb,
  draftId: string,
  rankedPool: string[],
  actorUserId: string,
  nowMs: number,
  opts: { legalPool?: (tx: HostedDb, draft: HostedDraft, franchiseId: string, ranked: string[]) => Promise<string[]> } = {},
) {
  const out = await db.transaction(async (tx) => {
    const loaded = await loadDraft(tx, draftId);
    if (loaded.status !== "scheduled") throw err("bad_state", "only a draft that has not started can be run automatically");
    if (loaded.type === "supplemental") throw err("bad_state", "a supplemental draft lets teams pass, so it is never automated");
    if (isOfflineDraft(loaded)) throw err("offline_draft", "An offline draft is held elsewhere. Enter its results instead.");
    const draft = await dropUnclaimedSeats(tx, loaded, nowMs);
    await tx.update(hostedDrafts).set({ status: "active", startedAt: new Date(nowMs), updatedAt: new Date(nowMs) }).where(eq(hostedDrafts.id, draftId));
    await appendEvent(tx, draftId, "draft_started", { automated: true });
    await leagueEntersDraft(tx, draft.leagueId);
    let fresh: HostedDraft = { ...draft, status: "active" };
    const keepers = await seedKeeperSlots(tx, fresh, nowMs);
    // Draft Setup's run rules count from what each team holds after the keepers (draftRun.ts), as a draft run pick by pick does.
    if (await snapshotFillBase(tx, fresh)) fresh = await loadDraft(tx, draftId);
    await appendEvent(tx, draftId, "auto_draft", { by: actorUserId, keepers });
    let total = totalPicks(draft.rounds, (draft.draftOrder as string[]).length);
    const tracker = await takenTracker(tx, draft);
    const rule = await draftTwoWayRule(tx, draftId);
    const inPool = await poolCheckFor(fresh, tx);
    const [{ kind: leagueKind } = { kind: null }] = await tx.select({ kind: hostedLeaguesForRules.kind }).from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, draft.leagueId));
    const football = isFootballKind(leagueKind);
    const filled = new Set<number>((await tx.select({ pickNo: hostedDraftSelections.pickNo }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draftId)) as { pickNo: number }[]).map((r) => Number(r.pickNo)));
    let made = 0;
    for (let pn = 1; ; pn++) {
      // A team that passed or is full is passed over, and Until Rosters Are Full adds rounds while any team still picks
      // (a draft on none of the run rules comes back as it went in).
      const next = await skipTeamsOut(tx, fresh, pn, nowMs);
      fresh = next.draft;
      total = totalPicks(fresh.rounds, (fresh.draftOrder as string[]).length);
      pn = next.pickNo;
      if (pn > total) break;
      if (filled.has(pn)) continue;
      await balancePick(tx, fresh, pn, nowMs);
      const owner = await ownerForPick(tx, fresh, pn);
      const taken = tracker.forTeam(owner.franchiseId);
      // Only the players still on the board, so a legality check that reads positions for the first 400 reads the
      // candidates for this pick, not players drafted long ago (a 480-pick room, F7).
      const ranked = opts.legalPool ? await opts.legalPool(tx, fresh, owner.franchiseId, rankedPool.filter((id) => !taken.has(id))) : rankedPool;
      const choice = (await queuedChoice(tx, fresh, owner.franchiseId, taken, rule, inPool)) ?? canonicalAutopick([], taken, ranked, rule);
      if (!choice && football) { await passNoLegalPick(tx, fresh, pn, owner.franchiseId, true, nowMs, actorUserId); continue; }
      if (!choice) break; // pool exhausted: the rest of the board stays empty
      await recordSelection(tx, fresh, owner, pn, choice, "autopick", actorUserId);
      tracker.add(choice, owner.franchiseId);
      made++;
    }
    await postRoomLines(tx, fresh, total + 1, total, nowMs);
    await tx.update(hostedDrafts).set({ status: "complete", currentPickNo: null, currentPickDeadline: null, completedAt: new Date(nowMs), updatedAt: new Date(nowMs) }).where(eq(hostedDrafts.id, draftId));
    await markDraftPicksUsed(tx, fresh);
    // WP4 4.9: a board left short by an exhausted pool still ends with no clock notice pending.
    await supersedeClockNotices(tx, draftId);
    await appendEvent(tx, draftId, "draft_completed", { totalPicks: total, made, automated: true });
    await notifyDraftLifecycleTx(tx, fresh, "draft_complete", { nowMs, actorUserId, extra: { totalPicks: total, made } });
    await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId, action: "draft_automated", payload: { draftId, made, keepers } });
    // WP8 8.1: the same hand-off as a pick-by-pick finish (rosters, league into its season); it used to fill rosters after the commit.
    const rosters = await handOffCompletedDraft(tx, draft.leagueId);
    return { made, keepers, rosters };
  });
  return { ...out, completed: true as const };
}
