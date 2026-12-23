/**
 * The commissioner's "schedule your draft" reminder (draft_unscheduled) for a league with no draft set up: when one is
 * due, how many a league gets, and its words on email and push. Pure; server/hosted/draftNudges.ts reads the leagues
 * and writes the rows.
 *
 * A league gets its first reminder a week after it was made, then one a week, three at most. A league that came over
 * from a host with its rosters follows its next step (setup.ts carryOverStepOf): a dynasty league gets none (its rookie
 * draft is optional). A keeper league's draft waits for its keeper deadline, so its reminders start the morning after
 * the deadline, when scheduling the draft is the commissioner's next step, and then run once a week like any other
 * league's.
 */
import { etDate, etHour, shiftIsoDay } from "./etTime";
import { isSeasonKind } from "./funRules";
import { unscheduledDraftNudges, type CarryOverStep } from "./setup";

const DAY_MS = 86_400_000;
/** A league waits this long with no draft before the first reminder, and between reminders. */
export const UNSCHEDULED_AFTER_MS = 7 * DAY_MS;
/** How many draft_unscheduled reminders a league ever gets. */
export const UNSCHEDULED_MAX = 3;
/** A keeper league's first reminder goes from this Eastern hour on the day after its keeper deadline. */
export const AFTER_KEEPERS_ET_HOUR = 9;
/** A league that came over after its keeper deadline had passed is left alone for its first day. */
export const AFTER_KEEPERS_NEW_LEAGUE_MS = DAY_MS;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface UnscheduledNudgeFacts {
  /** The league's next step when it came over with its rosters (carryOverStepOf), else null. */
  step: CarryOverStep | null;
  createdAtMs: number;
  /** The league calendar's keeper deadline (ISO day), open through the end of that day Eastern. */
  keeperDeadline: string | null | undefined;
  /** When each earlier reminder went (settings.draftStart.nudges.unscheduled, ISO instants). */
  sent: readonly string[];
}

export interface UnscheduledNudgePlan {
  due: boolean;
  /** How many reminders this league gets in all. */
  max: number;
  /** The reminders wait for the keeper deadline: the words say the deadline has passed. */
  afterKeepers: boolean;
}

/** Whether a league with no draft is due a reminder now. */
export function unscheduledNudgePlan(f: UnscheduledNudgeFacts, nowMs: number): UnscheduledNudgePlan {
  const deadline = String(f.keeperDeadline ?? "").slice(0, 10);
  const afterKeepers = f.step === "keepers_then_draft" && ISO_DAY.test(deadline);
  const max = afterKeepers ? UNSCHEDULED_MAX : unscheduledDraftNudges(f.step, UNSCHEDULED_MAX);
  const plan = (due: boolean): UnscheduledNudgePlan => ({ due, max, afterKeepers });
  if (f.sent.length >= max) return plan(false);
  const last = f.sent.length ? Date.parse(f.sent[f.sent.length - 1]) : NaN;
  if (Number.isFinite(last) && nowMs - last < UNSCHEDULED_AFTER_MS) return plan(false);
  if (!afterKeepers) return plan(nowMs - f.createdAtMs >= UNSCHEDULED_AFTER_MS);
  const today = etDate(nowMs);
  const dayAfter = shiftIsoDay(deadline, 1);
  const morningAfter = today > dayAfter || (today === dayAfter && etHour(nowMs) >= AFTER_KEEPERS_ET_HOUR);
  return plan(morningAfter && nowMs - f.createdAtMs >= AFTER_KEEPERS_NEW_LEAGUE_MS);
}

/**
 * Where a league's commissioner schedules or moves the draft, as a notice names it: a season league's draft lives on
 * its League tab (it has no Draft tab; the notice's link opens the right screen either way), every other kind's on its
 * Draft tab. A notice written before its payload carried the kind keeps the old words.
 */
export function draftHomeTab(kind: string | null | undefined): "League tab" | "Draft tab" {
  return kind && isSeasonKind(kind) ? "League tab" : "Draft tab";
}

/** The draft_unscheduled notice from its stored payload: the email's subject and lead, and the push. One copy for both. */
export function draftUnscheduledCopy(p: { leagueName?: string | null; kind?: string | null; days?: number | null; nudge?: number | null; of?: number | null; step?: string | null; afterKeepers?: boolean } | null | undefined): { subject: string; lead: string; pushTitle: string; pushBody: string } {
  const name = p?.leagueName ?? "Your league";
  const tab = draftHomeTab(p?.kind);
  const count = p?.nudge && p?.of ? ` This is reminder ${p.nudge} of ${p.of}.` : "";
  const subject = `Schedule your draft: ${p?.leagueName ?? "your league"}`;
  const pushTitle = "Draft not scheduled";
  if (p?.step === "keepers_then_draft" && p?.afterKeepers) return {
    subject, pushTitle,
    lead: `The keeper deadline has passed and ${name} has no draft on the calendar yet. Pick a start time from the ${tab} and the draft opens itself; players not kept go back to the pool when it starts. Managers get a reminder an hour before.${count}`,
    pushBody: `${name}: the keeper deadline has passed and no draft is on the calendar. Pick a time from the ${tab}.`,
  };
  // A keeper league told before its deadline (a notice written before Dec 4 2026, or a league with no deadline set).
  if (p?.step === "keepers_then_draft") return {
    subject, pushTitle,
    lead: `${name} has no draft on the calendar yet. Managers declare their keepers by the keeper deadline; pick a start time after it from the ${tab} and the draft opens itself. Players not kept go back to the pool when it starts.`,
    pushBody: `${name} has no draft on the calendar yet. Managers declare keepers first; then pick a time from the ${tab}.`,
  };
  return {
    subject, pushTitle,
    lead: `${name} has waited ${p?.days ?? "several"} days with no draft on the calendar. Pick a start time from the ${tab} and the draft opens itself; managers get a reminder an hour before.${count}`,
    pushBody: `${name} has no draft on the calendar yet. Pick a time from the ${tab}.`,
  };
}
