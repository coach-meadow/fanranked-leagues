/**
 * The Live Activity worker: tells the Lock Screen what the draft room's stream tells the room.
 *
 * It reads hosted_draft_events on its own timer rather than being called by the engines, because that keeps a push out
 * of a pick's way by construction: the snake engine, the auction engine and the clock worker all write that log, only
 * committed rows can be read from it, nothing here runs in their transaction, and neither engine changes. It costs up
 * to one tick of delay, the same two seconds as the clock notices' fast lane.
 *
 * Each card gets the draft as it stands now, not a replay of events, so a burst becomes one update. The state is built
 * from named facts by shared/hosted/liveActivity.ts and passes AppLiveActivityStateSchema before it goes, so an event's
 * payload (a sealed bid among them) has no way onto a phone. Who still belongs is re-read each time: a manager removed
 * from the league stops here.
 *
 * Off unless liveActivitySender returns a sender. Everything is capped: rows and time per tick, sends at once, seconds
 * per send. A failed send is not retried: the next change sends the newest state.
 */
import { and, desc, eq, ne } from "drizzle-orm";
import { draftOptionsOf, overallToRoundSlot } from "@shared/hosted/draftMath";
import {
  LIVE_UPDATE_GAP_MS,
  cameOnClock, eventsMoveCard, liveActivityPlan, liveActivityPush, liveActivityState, type LiveDraftFacts,
} from "@shared/hosted/liveActivity";
import { AppLiveActivityAttributesSchema, AppLiveActivityStateSchema } from "@shared/mobile/appApiLiveActivity";
import { hostedDraftSelections } from "@shared/models/hostedLeagues";
import { clockNow } from "../lib/clock";
import { mapLimit } from "../lib/mapLimit";
import { auctionView } from "./auctionEngine";
import { eventsSince, ownerForPick } from "./draftEngine";
import type { HostedDb } from "./core/db";
import { dropActivities, dueActivities, forgetStartTokens, liveActivityReady, markStarted, moveCursors, type DueActivity } from "./liveActivity";
import { liveActivitySender, type LiveActivitySend } from "./liveActivitySender";
import { leagueRows, membershipOf, type LeagueRows } from "./membership";
import { renderPush } from "./pushChannel";
import { everyMs, workerTick } from "./tick";
import { playerNamesFor } from "./transactions";
import { draftById } from "./rows";

export const LIVE_ACTIVITY_TICK_MS = 2_000;
/** Registrations looked at per tick. The rest wait their turn: the oldest push goes first. */
export const MAX_ACTIVITIES_PER_TICK = 200;
/** Pushes in flight at once. Apple's connection carries them together. */
const SEND_LANES = 8;
/** No new draft starts past this, so a slow Apple cannot hold a tick for long. */
const TICK_BUDGET_MS = 6_000;
/**
 * The worker's health baseline, not its cadence: a worker reads as stale after three intervals with no OK tick, and an
 * operator gets an email. A tick is allowed to take its budget, which is many two-second intervals.
 */
const HEALTH_INTERVAL_MS = 30_000;

export interface LiveTick { drafts: number; sent: number; gone: number; failed: number; dropped: number; reasons: Record<string, number> }

interface DraftRead { facts: LiveDraftFacts; rows: LeagueRows; leagueId: string; autoDraft: Record<string, unknown> }

/** The draft as it stands, from its owners: the same reads as the room's snapshot, with the viewer left out of the auction's. */
async function readDraft(db: HostedDb, draftId: string): Promise<DraftRead | null> {
  const draft = await draftById(db, draftId);
  if (!draft) return null;
  const rows = await leagueRows(db, draft.leagueId);
  if (!rows) return null;
  const teamName = (id: string) => rows.franchises.find((f) => f.id === id)?.name ?? "";
  const team = (id: string | null | undefined) => (id ? { franchiseId: id, name: teamName(id) } : null);
  const open = draft.status === "active" || draft.status === "paused";
  const auction = await auctionView(db, draftId, null);
  const teams = ((draft.draftOrder as string[] | null) ?? []).length;
  const base = { status: draft.status as LiveDraftFacts["status"], deadline: draft.currentPickDeadline };
  const lastPick = async (s: { pickNo: number; franchiseId: string; playerId: string } | undefined): Promise<LiveDraftFacts["lastPick"]> =>
    (s ? { pickNo: s.pickNo, teamName: teamName(s.franchiseId), playerName: (await playerNamesFor(db, [s.playerId]))[s.playerId] ?? null } : null);
  const shared = { rows, leagueId: draft.leagueId, autoDraft: (draftOptionsOf(draft).autoDraft ?? {}) as Record<string, unknown> };
  if (auction) {
    const sealed = auction.settings.bidding === "sealed";
    const lot = open ? auction.lot : null;
    const won = auction.selections.filter((s) => s.round > 0);
    return {
      ...shared,
      facts: {
        ...base, format: sealed ? "sealed" : "auction", lot: lot?.state ?? null, pickNo: lot?.lotNo ?? null, round: null, slotInRound: null, teamCount: teams || null,
        onClock: lot?.state === "nominating" ? team(lot.nominator) : null,
        lastPick: sealed ? null : await lastPick(won[won.length - 1]),
      },
    };
  }
  const pickNo = open ? draft.currentPickNo : null;
  const owner = pickNo != null ? await ownerForPick(db as any, draft, pickNo) : null;
  const [last] = await (db as any).select({ pickNo: hostedDraftSelections.pickNo, franchiseId: hostedDraftSelections.franchiseId, playerId: hostedDraftSelections.playerId })
    .from(hostedDraftSelections).where(and(eq(hostedDraftSelections.draftId, draftId), ne(hostedDraftSelections.madeBy, "keeper")))
    .orderBy(desc(hostedDraftSelections.createdAt), desc(hostedDraftSelections.pickNo)).limit(1);
  const at = pickNo != null && teams ? overallToRoundSlot(pickNo, teams) : null;
  return {
    ...shared,
    facts: { ...base, format: "snake", lot: null, pickNo, round: at?.round ?? null, slotInRound: at?.slotInRound ?? null, teamCount: teams || null, onClock: team(owner?.franchiseId), lastPick: await lastPick(last) },
  };
}

function count(out: LiveTick, outcome: "sent" | "gone" | "failed", reason: string | null) {
  out[outcome]++;
  if (outcome !== "sent") { const word = reason ?? outcome; out.reasons[word] = (out.reasons[word] ?? 0) + 1; }
}

/**
 * A draft whose every card is waiting out the gap, by event seq. Until a new event lands or the gap ends nothing can
 * change for those cards, so its full read (seven or eight queries) waits too. A manager who leaves stops at the next
 * pass after this, a few seconds at most.
 */
const holding = new Map<string, { seq: number; untilMs: number }>();

async function pushDraft(db: HostedDb, send: LiveActivitySend, draftId: string, cards: DueActivity[], nowMs: number, out: LiveTick) {
  // Events first, as the room's own read does: the state read after them is at least that new, so no change falls in a gap.
  const events = await eventsSince(db, draftId, Math.min(...cards.map((c) => c.lastSeq)));
  const seq = events.length ? Number(events[events.length - 1].seq) : 0;
  const held = holding.get(draftId);
  if (held?.seq === seq && nowMs < held.untilMs) return;
  holding.delete(draftId);
  const read = await readDraft(db, draftId);
  if (!read) { out.dropped += cards.length; return dropActivities(db, cards.map((c) => c.id)); }
  const at = new Date(nowMs);
  const attributes = AppLiveActivityAttributesSchema.parse({ draftId, leagueId: read.leagueId, leagueName: read.rows.league.name });
  const alert = renderPush({ id: draftId, userId: "", leagueId: read.leagueId, draftId, type: "draft_started", payload: { leagueName: read.rows.league.name } });
  const onClock = read.facts.onClock?.franchiseId ?? null;

  const quiet: string[] = [], pushed: string[] = [], started: string[] = [], dropped: string[] = [], deadStarts: string[] = [];
  const waiting: number[] = [];
  let acted = false;
  await mapLimit(cards, SEND_LANES, async (card) => {
    const m = membershipOf(read.rows, card.userId);
    const news = events.filter((e: { seq: number }) => Number(e.seq) > card.lastSeq);
    const myTurn = !!onClock && m.owned.some((f) => f.id === onClock);
    const plan = liveActivityPlan({
      member: m.isMember, status: read.facts.status,
      hasUpdateToken: !!card.updateToken, hasStartToken: !!card.pushToStartToken, started: !!card.startedAt,
      ageMs: nowMs - new Date(card.updatedAt).getTime(),
      sinceLastPushMs: card.lastPushedAt ? nowMs - new Date(card.lastPushedAt).getTime() : null,
      moved: eventsMoveCard(news),
      // A team on auto-draft has a two-second clock and nothing for its manager to do.
      myMoment: myTurn && read.facts.status === "active" && read.autoDraft[onClock!] == null && cameOnClock(news, onClock!, read.facts.pickNo),
    });
    if (plan.do === "wait") { waiting.push(new Date(card.lastPushedAt!).getTime() + LIVE_UPDATE_GAP_MS); return; }
    acted = true;
    // A card ahead of a long batch stays where it is: a cursor only moves forward.
    if (plan.do === "skip") { if (seq > card.lastSeq) quiet.push(card.id); return; }
    if (plan.do === "drop") { dropped.push(card.id); return; }
    const state = AppLiveActivityStateSchema.parse(liveActivityState(read.facts, myTurn, nowMs));
    const token = plan.event === "start" ? card.pushToStartToken! : card.updateToken!;
    const res = await send(token, liveActivityPush({ event: plan.event, high: plan.high, state, attributes, alert: { title: alert.title, body: alert.body }, nowMs }));
    count(out, res.outcome, res.reason);
    if (res.outcome === "gone") {
      if (plan.event === "start") { deadStarts.push(card.deviceId); quiet.push(card.id); } else dropped.push(card.id);
      return;
    }
    if (plan.last) { dropped.push(card.id); return; }
    pushed.push(card.id);
    if (plan.event === "start" && res.outcome === "sent") started.push(card.id);
  });

  out.dropped += dropped.length;
  await dropActivities(db, dropped);
  await forgetStartTokens(db, deadStarts);
  if (seq) {
    await moveCursors(db, quiet, seq);
    await moveCursors(db, pushed, seq, at);
  }
  await markStarted(db, started, at);
  if (!acted && waiting.length) holding.set(draftId, { seq, untilMs: Math.min(...waiting) });
}

/** One pass: never throws for a draft's sake, and one draft's failure leaves the others alone. */
export async function liveActivityTick(db: HostedDb, send: LiveActivitySend | null, nowMs: number = clockNow()): Promise<LiveTick> {
  const out: LiveTick = { drafts: 0, sent: 0, gone: 0, failed: 0, dropped: 0, reasons: {} };
  if (!send || !(await liveActivityReady(db))) return out;
  for (const [id, held] of Array.from(holding)) if (nowMs >= held.untilMs) holding.delete(id);
  const byDraft = new Map<string, DueActivity[]>();
  for (const card of await dueActivities(db, MAX_ACTIVITIES_PER_TICK)) byDraft.set(card.draftId, [...(byDraft.get(card.draftId) ?? []), card]);
  const stopAt = Date.now() + TICK_BUDGET_MS;
  for (const [draftId, cards] of Array.from(byDraft)) {
    if (Date.now() > stopAt) break;
    try {
      await pushDraft(db, send, draftId, cards, nowMs, out);
      out.drafts++;
    } catch (e) {
      console.warn(`[live-activity] draft ${draftId}:`, (e as Error)?.message ?? "failed");
    }
  }
  return out;
}

/** Wire the worker. With the switch or a key missing, the sender logs once and nothing runs. */
export function registerLiveActivityWorker(db: HostedDb) {
  const send = liveActivitySender();
  if (!send) return null;
  const run = workerTick("liveActivity", HEALTH_INTERVAL_MS, async () => {
    const r = await liveActivityTick(db, send);
    if (r.sent || r.gone || r.failed) console.log(`[live-activity] sent=${r.sent} gone=${r.gone} failed=${r.failed}${Object.keys(r.reasons).length ? ` ${JSON.stringify(r.reasons)}` : ""}`);
  }, { label: "live-activity" });
  const timer = everyMs(LIVE_ACTIVITY_TICK_MS, run, "live-activity");
  console.log("[live-activity] registered (2s tick)");
  return { tick: run, stop: timer.stop };
}
