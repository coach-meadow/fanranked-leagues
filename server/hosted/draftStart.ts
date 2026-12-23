/**
 * The league's `settings.draftStart` block (WP4 4.2, 4.7, 4.8): what the clock worker recorded when a
 * scheduled start failed (`error`), the league state before a draft was scheduled (`priorState`, so a
 * cancelled draft puts it back) and the commissioner nudges already sent (`nudges`). Every write goes
 * through patchLeagueSettings (a row lock, one key patched), so a neighbor's save is never dropped and no
 * migration is needed. Readers get the block through draftStartOf; nobody else spreads the key.
 */
import { eq } from "drizzle-orm";
import { patchLeagueSettings } from "./leagueSettings";
import type { HostedDb } from "./core/db";
import { hostedDrafts } from "../../shared/models/hostedLeagues";
import { draftDateOf } from "../../shared/hosted/calendar";
import { etDate, isoToZonedLocal } from "../../shared/hosted/etTime";
import { isSeasonKind } from "../../shared/hosted/funRules";
import { leagueSettingsOf } from "./rows";

export interface DraftStartError {
  /** When the worker recorded it (ISO). */
  at: string;
  /** The engine's error code ("too_few_teams"), or "error" for anything else. */
  code: string;
  message: string;
  draftId: string;
  /** The start time that failed (ISO); a reschedule clears the error, and a different time never matches. */
  scheduledAt: string | null;
}

export interface DraftStartNudges {
  /** When each draft_unscheduled nudge went to the commissioner (ISO), oldest first. */
  unscheduled?: string[];
}

export interface DraftStartState {
  error?: DraftStartError | null;
  nudges?: DraftStartNudges;
  /** The league state before POST /drafts moved it to predraft (WP4 4.7); cleared when the draft starts or is cancelled. */
  priorState?: string | null;
  /**
   * The Draft key date a scheduled draft wrote (`set`) and the date it took the place of (`replaced`: the one an import
   * brought from the league's old host, or one the commissioner typed; null when there was none), so a cancelled draft
   * puts that date back (DS12, Dec 4 2026).
   */
  draftDate?: { set: string; replaced: string | null } | null;
}

export const draftStartOf = (settings: any): DraftStartState =>
  settings?.draftStart && typeof settings.draftStart === "object" ? (settings.draftStart as DraftStartState) : {};

const iso = (v: Date | string | null | undefined): string | null => (v == null ? null : new Date(v).toISOString());

/**
 * The recorded failure for this draft, or null. With `scheduledAt` given, only a failure at that exact start
 * time counts, so the worker skips a draft until its time changes and nothing else. Pure.
 */
export function draftStartErrorFor(settings: any, draftId: string | null | undefined, scheduledAt?: Date | string | null): DraftStartError | null {
  const e = draftStartOf(settings).error;
  if (!e || !draftId || e.draftId !== draftId) return null;
  if (scheduledAt !== undefined && iso(scheduledAt) !== (e.scheduledAt ?? null)) return null;
  return e;
}

export function recordDraftStartError(db: HostedDb, leagueId: string, e: { draftId: string; scheduledAt: Date | string | null; code: string; message: string }, nowMs: number) {
  return patchLeagueSettings(db, leagueId, (s) => ({
    ...s,
    draftStart: { ...draftStartOf(s), error: { at: new Date(nowMs).toISOString(), code: e.code, message: e.message, draftId: e.draftId, scheduledAt: iso(e.scheduledAt) } },
  }), nowMs);
}

export function clearDraftStartError(db: HostedDb, leagueId: string, nowMs: number) {
  return patchLeagueSettings(db, leagueId, (s) => {
    const ds: DraftStartState = { ...draftStartOf(s) };
    delete ds.error;
    return { ...s, draftStart: ds };
  }, nowMs);
}

/** The league's recorded failed start, read fresh (null when none). */
async function recordedError(db: HostedDb, leagueId: string): Promise<DraftStartError | null> {
  const row: any = await leagueSettingsOf(db, leagueId);
  return draftStartOf(row?.settings).error ?? null;
}

/**
 * A started draft leaves no failed-start record behind (DRAFT-8): Start Now after a failed scheduled start used to
 * leave it in the settings for good. Called by launchDraft once the start went through; a league with nothing
 * recorded is not written.
 */
export async function clearDraftStartErrorAfterStart(db: HostedDb, draftId: string, nowMs: number): Promise<boolean> {
  const [draft] = await (db as any).select({ leagueId: hostedDrafts.leagueId }).from(hostedDrafts).where(eq(hostedDrafts.id, draftId));
  if (!draft || !(await recordedError(db, draft.leagueId))) return false;
  await clearDraftStartError(db, draft.leagueId, nowMs);
  return true;
}

/** Remember the state the league had before a draft was scheduled, so Cancel Draft can put it back. */
export function recordDraftPriorState(db: HostedDb, leagueId: string, state: string, nowMs: number) {
  return patchLeagueSettings(db, leagueId, (s) => ({ ...s, draftStart: { ...draftStartOf(s), priorState: state } }), nowMs);
}

/** Startup and rookie drafts set the league's Draft key date (X01); supplemental and MiLB drafts do not, and fun kinds keep their own calendars. */
const datesTheLeague = (league: { kind?: string | null }, draft: { type?: string | null }) => isSeasonKind(league.kind) && (draft.type ?? "startup") !== "supplemental" && draft.type !== "reserve";

/**
 * The day a draft starts in its own time zone (DS11): a 9:30 PM Pacific draft is that day, not the next Eastern one.
 * recordDraftDate and forgetDraftDate both read it, so a cancel finds the day the schedule wrote. No zone reads as
 * Eastern, the league clock. Null with no start time.
 */
function draftDayInZone(draft: { scheduledAt?: Date | string | null; timezone?: string | null }): string | null {
  if (!draft.timezone) return draftDateOf(draft.scheduledAt);
  const iso = draft.scheduledAt instanceof Date ? draft.scheduledAt.toISOString() : draft.scheduledAt ?? null;
  return isoToZonedLocal(iso, draft.timezone).slice(0, 10) || null;
}

/**
 * The settings after a draft's day becomes the league's Draft key date. The date it takes the place of is remembered
 * once: a draft moved again keeps the first one, since the day it replaces then is its own. Pure.
 */
export function withDraftDate(s: any, day: string): any {
  const ds = draftStartOf(s);
  const prev: string | null = typeof s?.calendar?.draftDate === "string" ? s.calendar.draftDate : null;
  const replaced = ds.draftDate && ds.draftDate.set === prev ? ds.draftDate.replaced : prev;
  return { ...s, calendar: { ...(s?.calendar ?? {}), draftDate: day }, draftStart: { ...ds, draftDate: { set: day, replaced } } };
}

/**
 * The settings after a cancelled draft's day leaves the calendar: the date it replaced comes back when it is still
 * ahead (`today`, an Eastern ISO day), else the key goes. A date changed since the draft wrote it is left alone. Pure.
 */
export function withoutDraftDate(s: any, day: string, today: string): any {
  if (s?.calendar?.draftDate !== day) return s;
  const { draftDate: memo, ...ds } = draftStartOf(s);
  const back = memo && memo.set === day && memo.replaced && memo.replaced > today ? memo.replaced : null;
  const { draftDate: _gone, ...calendar } = s.calendar;
  return { ...s, calendar: back ? { ...calendar, draftDate: back } : calendar, draftStart: ds };
}

/** The draft's day, in its own time zone, becomes settings.calendar.draftDate, so Key Dates shows when the draft really is. */
export async function recordDraftDate(db: HostedDb, league: { id: string; kind?: string | null }, draft: { type?: string | null; scheduledAt?: Date | string | null; timezone?: string | null }, nowMs: number) {
  const day = draftDayInZone(draft);
  if (!day || !datesTheLeague(league, draft)) return;
  await patchLeagueSettings(db, league.id, (s) => withDraftDate(s, day), nowMs);
}

/** A cancelled draft takes its day off the calendar and puts back the date it replaced (withoutDraftDate), unless the date was changed since. */
export async function forgetDraftDate(db: HostedDb, league: { id: string; kind?: string | null }, draft: { type?: string | null; scheduledAt?: Date | string | null; timezone?: string | null }, nowMs: number) {
  const day = draftDayInZone(draft);
  if (!day || !datesTheLeague(league, draft)) return;
  await patchLeagueSettings(db, league.id, (s) => withoutDraftDate(s, day, etDate(nowMs)), nowMs);
}

/** The state a cancelled draft returns the league to: the recorded one, else setup for a league left in predraft. Pure. */
export function priorStateFor(settings: any, currentState: string | null | undefined): string {
  const prior = draftStartOf(settings).priorState;
  if (prior) return prior;
  return currentState === "predraft" ? "setup" : (currentState ?? "setup");
}

/** Forget the prior state and any failed-start record (the draft is gone or under way). */
export function clearDraftStartRecords(db: HostedDb, leagueId: string, nowMs: number) {
  return patchLeagueSettings(db, leagueId, (s) => {
    const ds: DraftStartState = { ...draftStartOf(s) };
    delete ds.error;
    delete ds.priorState;
    return { ...s, draftStart: ds };
  }, nowMs);
}

/** Stamp one more send of a nudge under settings.draftStart.nudges. */
export function stampDraftNudge(db: HostedDb, leagueId: string, key: keyof DraftStartNudges, nowMs: number) {
  return patchLeagueSettings(db, leagueId, (s) => {
    const ds = draftStartOf(s);
    const sent = Array.isArray(ds.nudges?.[key]) ? (ds.nudges![key] as string[]) : [];
    return { ...s, draftStart: { ...ds, nudges: { ...(ds.nudges ?? {}), [key]: [...sent, new Date(nowMs).toISOString()] } } };
  }, nowMs);
}
