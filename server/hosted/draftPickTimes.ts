/**
 * The draft room's Pick Clock: reads a draft's picks and the events that end or stop a turn, and hands
 * them to the pure rule (shared/hosted/draftPickTimes.ts). Null for a draft with no clock to measure: not started, an
 * offline draft (the commissioner enters every pick), or an auction (lots, not turns).
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { hostedDraftEvents, hostedDraftSelections } from "../../shared/models/hostedLeagues";
import { draftOptionsOf, isOfflineDraft } from "@shared/hosted/draftMath";
import { clockStopsOf, pickClockOf, pickClockView, pickTurnsOf, type PickClockView } from "@shared/hosted/draftPickTimes";
import type { HostedDb } from "./core/db";

/** The events that end a turn (a skip or a pass) or stop the clock (the commissioner's pause and resume). */
const CLOCK_EVENTS = ["pick_skipped", "pick_passed", "paused", "resumed"];

export async function pickClockFor(
  db: HostedDb,
  draft: { id: string; status: string; mode?: string | null; format?: string | null; startedAt: Date | string | null; pauseStartMinutes: number | null; pauseEndMinutes: number | null; timezone: string; poolFilter?: unknown },
  teams: { names: ReadonlyMap<string, string>; mine: ReadonlySet<string> },
): Promise<PickClockView | null> {
  if (!draft.startedAt || draft.status === "scheduled" || isOfflineDraft(draft) || draft.format === "auction") return null;
  const startedAt = new Date(draft.startedAt).getTime();
  const d = db as any;
  const [selections, events] = await Promise.all([
    d.select({ pickNo: hostedDraftSelections.pickNo, franchiseId: hostedDraftSelections.franchiseId, madeBy: hostedDraftSelections.madeBy, createdAt: hostedDraftSelections.createdAt })
      .from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id)),
    d.select({ type: hostedDraftEvents.type, payload: hostedDraftEvents.payload, createdAt: hostedDraftEvents.createdAt })
      .from(hostedDraftEvents).where(and(eq(hostedDraftEvents.draftId, draft.id), inArray(hostedDraftEvents.type, CLOCK_EVENTS)))
      .orderBy(asc(hostedDraftEvents.seq)),
  ]);
  const clock = pickClockOf({
    startedAt,
    turns: pickTurnsOf(selections, events, startedAt),
    stops: clockStopsOf(events),
    window: { pauseStartMinutes: draft.pauseStartMinutes, pauseEndMinutes: draft.pauseEndMinutes, timezone: draft.timezone, pauseDays: draftOptionsOf(draft).pauseDays ?? null },
  });
  return pickClockView(clock, teams.names, teams.mine);
}
