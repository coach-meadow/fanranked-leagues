/**
 * What a finished draft leaves behind: the rosters it fills, the season it opens and when scoring starts. Every kind of
 * league that drafts comes through ensureRostersFromDraft, at the last pick (draftHandoff.ts) or from a worker's
 * fallback for a draft that completed while the server was down.
 */
import { and, eq, ne } from "drizzle-orm";
import { draftOptionsOf } from "../../shared/hosted/draftMath";
import { isFootballKind } from "../../shared/hosted/funRules";
import { draftBeforeRollover } from "../../shared/hosted/seasonHistory";
import { hostedLeagues, hostedDrafts, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { clockNow } from "../lib/clock";
import type { HostedDb } from "./core/db";
import { saveDraftOptions } from "./draftOptions";
import { buildMissingSchedule } from "./missingSchedule";
import { outsideGame } from "./outsideGame";
import { populateRostersFromDraft } from "./rosterEngine";
import { transitionLeagueState } from "./seasonEngine";

/**
 * When a drafted fun league's scoring starts: the latest completed draft's end, or null before any draft.
 * `startupOnly` leaves out supplemental drafts (Long Ball: a mid-season supplemental draft never moves the start).
 */
export async function playoffScoringFrom(db: HostedDb, leagueId: string, opts: { startupOnly?: boolean } = {}): Promise<string | null> {
  const where = [eq(hostedDrafts.leagueId, leagueId), eq(hostedDrafts.status, "complete")];
  if (opts.startupOnly) where.push(ne(hostedDrafts.type, "supplemental"));
  const drafts = await db.select({ completedAt: hostedDrafts.completedAt }).from(hostedDrafts).where(and(...where));
  const times = drafts.map((d) => d.completedAt ? new Date(d.completedAt).getTime() : NaN).filter((t: number) => Number.isFinite(t));
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

/** A draft still running (active or paused) keeps the league out of its season, whatever earlier drafts completed (WP8). */
const draftOpen = (drafts: { status: string }[]) => drafts.some((d) => d.status === "active" || d.status === "paused");

/**
 * Draft kinds: once the latest draft is complete, fill rosters and open the
 * league. Idempotent; safe to call from any read path. WP8: also the hand-off
 * every completion path runs (draftHandoff.ts), so a page load is never needed.
 */
export async function ensureRostersFromDraft(db: HostedDb, league: { id: string; state: string; kind: string; commissionerUserId: string }) {
  if (!league.kind || league.kind === "dynasty") return ensureDynastyRosters(db, league);
  // A Football Playoff Draft's standings read its picks (spec 2.13): no rosters, the season opens at the draft's end.
  if (isFootballKind(league.kind)) {
    const all = await db.select({ id: hostedDrafts.id, status: hostedDrafts.status }).from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id));
    const done = all.find((d) => d.status === "complete");
    if (done && !draftOpen(all)) {
      await outsideGame().draftHandedOff(db, done.id, Number((league as any).seasonYear)).catch((e) => console.warn(`[hosted] draft hand-off for ${league.id}:`, e?.message ?? e));
      await openSeason(db, league);
    }
    return { populated: false };
  }
  if (league.kind !== "playoff_draft" && league.kind !== "long_ball") return { populated: false };
  const all = await db.select().from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id));
  const drafts = all.filter((d) => d.status === "complete");
  if (drafts.length === 0 || draftOpen(all)) return { populated: false };
  const latest = drafts.sort((a, b) => new Date(b.completedAt ?? b.createdAt).getTime() - new Date(a.completedAt ?? a.createdAt).getTime())[0];
  const existing = await db.select({ id: hostedRosters.id }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)).limit(1);
  let populated = false;
  // Undo after completion: a draft reopened since its rosters were last filled fills them again
  // (populateRostersFromDraft only adds what is missing, so the redone picks land and nothing doubles).
  const refill = existing.length > 0 && !!draftOptionsOf(latest).rostersStale;
  if (existing.length === 0 || refill) {
    await populateRostersFromDraft(db, latest.id);
    if (refill) await saveDraftOptions(db, latest.id, { rostersStale: undefined });
    populated = true;
  }
  await openSeason(db, league);
  return { populated };
}

/**
 * setup/predraft/drafting -> in_season. Reads the state fresh (WP8): the caller's row may predate the hand-off that
 * ran at the last pick, and a transition from a stale state would throw.
 */
async function openSeason(db: HostedDb, league: { id: string; commissionerUserId: string }) {
  const [cur] = await db.select({ state: hostedLeagues.state }).from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  let state: string | undefined = cur?.state;
  if (!state || state === "in_season") return;
  if (state === "setup") state = (await transitionLeagueState(db, league.id, "predraft", league.commissionerUserId)).to;
  if (state === "predraft" || state === "drafting") {
    // A head-to-head league never opens with nothing to play: one that reached the end of its draft with no schedule
    // gets its default one here, before the state moves (missingSchedule.ts; Dec 4 2026, RH1).
    await buildMissingSchedule(db, league.id, clockNow());
    await transitionLeagueState(db, league.id, "in_season", league.commissionerUserId);
  }
}

/**
 * Dynasty (plan 4.3): a completed startup or rookie draft opens the season.
 */
/**
 * Does a completed draft open the season? A supplemental draft never does, nor a MiLB (reserve) draft, and neither does one
 * from before the last rollover: it opened last season. Without that second rule a league rolled over to predraft opened on its next page
 * load, keepers undeclared and its auction still to come. A league in predraft with no draft this season
 * opens from the commissioner's Start Season.
 */
export function draftOpensSeason(draft: { type?: string | null; completedAt?: Date | string | null }, settings: unknown): boolean {
  if (draft.type === "supplemental" || draft.type === "reserve") return false;
  return !draftBeforeRollover(draft, settings);
}

async function ensureDynastyRosters(db: HostedDb, league: { id: string; state: string; commissionerUserId: string }) {
  const all = await db.select().from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id));
  const drafts = all.filter((d) => d.status === "complete");
  if (drafts.length === 0) return { populated: false };
  const marks = await db.select({ payload: hostedLeagueAudit.payload }).from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "draft_filled")));
  const filled = new Set(marks.map((m) => (m.payload as { draftId?: string } | null)?.draftId));
  let populated = false;
  for (const d of drafts) {
    if (filled.has(d.id)) {
      // Undo after completion: the re-made picks fill rosters; the picks before them filled once already.
      const opts = draftOptionsOf(d);
      if (!opts.rostersStale) continue;
      const r = await populateRostersFromDraft(db, d.id, { fromPickNo: opts.refillFrom ?? 1 });
      await saveDraftOptions(db, d.id, { rostersStale: undefined, refillFrom: undefined });
      await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: league.commissionerUserId, action: "draft_refilled", payload: { draftId: d.id, fromPickNo: opts.refillFrom ?? 1, added: r.added } });
      populated = true;
      continue;
    }
    const r = await populateRostersFromDraft(db, d.id);
    await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: league.commissionerUserId, action: "draft_filled", payload: { draftId: d.id, type: d.type, added: r.added } });
    populated = true;
  }
  // The season opens on a completed startup or rookie draft of this season, never while another draft (a rookie draft after the rollover) is still running.
  if (!draftOpen(all) && drafts.some((d) => draftOpensSeason(d, (league as any).settings))) await openSeason(db, league);
  // Every team's best lineup from what it drafted and kept. Only the seats nobody chose move, so a
  // refill after an undo seats its new picks and leaves the rest. A failure here never undoes the fill.
  if (populated) await seatDraftLineups(db, league);
  return { populated };
}

/** Seats every team's best lineup after a draft fills rosters (lineupOptimizer.seatLineupsAfterDraft). */
export type DraftLineupSeating = (db: HostedDb, leagueId: string) => Promise<{ moved: number; refused: readonly unknown[] }>;
let draftLineupSeating: DraftLineupSeating | null = null;
/**
 * Registers the seating every draft's fill runs (RH4); server/routes/index.ts registers lineupOptimizer.seatLineupsAfterDraft
 * at boot, and a test that wants it registers it too. A hook rather than an import, as setDraftLegality is: the seating
 * reads the whole lineup stack (Frank's lines, the team day, the lineup move), which the draft's hand-off and every
 * module that loads it should not load. Unset, nothing is seated and the automatic seating stands.
 */
export function setDraftLineupSeating(fn: DraftLineupSeating | null): void { draftLineupSeating = fn; }

async function seatDraftLineups(db: HostedDb, league: { id: string; commissionerUserId: string }) {
  const seat = draftLineupSeating;
  if (!seat) return;
  try {
    // Its own savepoint: at the last pick this runs inside the draft's transaction, which a failed statement would end.
    const r = await db.transaction((inner) => seat(inner, league.id));
    // The commissioner log keeps what moved (and any team it could not seat); a seating with nothing to do writes nothing.
    if (r.moved > 0 || r.refused.length) await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: "system", action: "draft_lineups_set", payload: r });
  } catch (e) {
    console.warn(`[draft] lineups not set after the draft in league ${league.id}:`, e);
  }
}
