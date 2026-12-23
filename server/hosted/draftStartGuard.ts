/**
 * The hold before a start that cuts keepers. The words and the
 * reason are shared/hosted/draftStartGuard.ts; this is the read and the refusal. Every way a person starts a draft
 * calls holdForKeeperCut first (Start Now on the website and the app, Run Automated Draft, the first result of an
 * offline draft); it runs the keeper deadline hold for unsaved teams (keeperCuts.holdDraftStartForUnsavedKeepers) before
 * it asks. A start time set by hand calls holdStartBeforeKeeperDeadline. The clock worker's own start is never asked
 * to confirm: the commissioner confirmed its time when he set it (the cut itself still waits for unsaved teams).
 */
import { eq } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import { etDate } from "../../shared/hosted/etTime";
import { isSeasonKind } from "../../shared/hosted/funRules";
import { keepersDeclared, resolveKeeperSettings } from "../../shared/hosted/keeperCost";
import { KEEPER_CUT_CONFIRM, keeperCutRefusal, keeperCutTeams, keeperCutWarning, type KeeperCutAtStart, type KeeperCutMoment, type KeeperCutTeam, type KeeperCutWarning } from "../../shared/hosted/draftStartGuard";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { draftStartCutDue, holdDraftStartForUnsavedKeepers, keeperCutState, type KeeperCutState } from "./keeperCuts";
import { rosterCountsByTeam } from "./rollover";

/**
 * A start held for the keeper confirm. The route answers 409 with the warning's words (keeperCutConfirmResponse).
 * `moment` and `teams` (each team as the cut would find it) are for the app's confirm (server/mobile/appKeeperCut.ts).
 */
export class KeeperCutConfirmNeeded extends DraftEngineError {
  constructor(public detail: KeeperCutWarning, public facts: KeeperCutAtStart, opts: { app?: boolean } = {}, public moment: KeeperCutMoment = "start", public teams: KeeperCutTeam[] = []) {
    super(KEEPER_CUT_CONFIRM, keeperCutRefusal(detail, opts));
  }
}

/** The 409 a held start answers with, or null for any other error. */
export function keeperCutConfirmResponse(e: unknown): { status: number; body: { error: string; code: string; detail: KeeperCutWarning; keeperCut: KeeperCutAtStart } } | null {
  return e instanceof KeeperCutConfirmNeeded ? { status: 409, body: { error: e.message, code: e.code, detail: e.detail, keeperCut: e.facts } } : null;
}

/**
 * The facts of a cut that has not run, from the league and its rosters as they stand, and each team that holds players.
 * Only a league that keeps a set number is asked about.
 */
async function factsFor(db: HostedDb, league: any, state: KeeperCutState, nowMs: number): Promise<{ facts: KeeperCutAtStart; teams: KeeperCutTeam[] } | null> {
  if (state.kind !== "keepers") return null;
  const rules = resolveKeeperSettings(league.settings);
  const [byTeam, names] = await Promise.all([
    rosterCountsByTeam(db, league.id),
    (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)) as Promise<{ id: string; name: string | null }[]>,
  ]);
  const nameOf = new Map(names.map((f) => [String(f.id), String(f.name ?? "A team")]));
  const rows = Array.from(byTeam.entries()).filter(([, t]) => t.n > 0).map(([franchiseId, t]) => ({
    franchiseId, name: nameOf.get(franchiseId) ?? "A team", rostered: t.n, keepers: t.keepers,
    declared: keepersDeclared(t.keepers, { count: state.count, min: rules.min }),
  }));
  const lateFill = rules.late !== "keep_none" || rules.min > 0;
  return {
    facts: {
      season: Number(league.seasonYear),
      teams: rows.length,
      declared: rows.filter((t) => t.declared).length,
      rostered: state.rostered,
      marked: state.kept,
      lateFill,
      deadline: state.deadline || null,
      deadlinePassed: !!state.deadline && etDate(nowMs) > state.deadline,
    },
    teams: keeperCutTeams(rows, lateFill),
  };
}

/**
 * Refuse a start that would cut keepers until the commissioner confirms it. `app`: the iPhone app shows only the
 * refusal's sentence, so it ends with where the confirm is.
 */
export async function holdForKeeperCut(db: HostedDb, draftId: string, moment: Exclude<KeeperCutMoment, "schedule">, opts: { confirmed?: boolean; app?: boolean; nowMs?: number } = {}): Promise<void> {
  const due = await draftStartCutDue(db, draftId);
  if (!due) return;
  // KE1 first: a start held for teams with no saved keepers answers keepers_not_saved, confirmed or not, and is
  // never asked to confirm a cut it cannot make yet.
  await holdDraftStartForUnsavedKeepers(db, due.league);
  if (opts.confirmed) return;
  const found = await factsFor(db, due.league, due.state, opts.nowMs ?? clockNow());
  if (found) throw new KeeperCutConfirmNeeded(keeperCutWarning(found.facts, moment), found.facts, { app: opts.app }, moment, found.teams);
}

/**
 * Refuse a startup draft's start time on or before the keeper deadline until the commissioner confirms it: the clock
 * worker starts the draft at that time and the start cuts keepers. The deadline day itself counts, since declarations
 * stay open through 11:59 PM Eastern on it. Nothing to ask once this season's cut has run, with no rosters, or for any
 * draft but a full-season league's startup draft.
 */
export async function holdStartBeforeKeeperDeadline(
  db: HostedDb, league: { id: string; kind?: string | null; seasonYear?: number | null; mode?: string | null; settings?: any },
  draft: { type?: string | null; scheduledAt?: Date | string | null }, opts: { confirmed?: boolean; app?: boolean; nowMs?: number } = {},
): Promise<void> {
  if (opts.confirmed || !draft.scheduledAt || (draft.type ?? "startup") !== "startup" || !isSeasonKind(league.kind)) return;
  const held = await (db as any).select({ keeper: hostedRosters.keeper }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const state = keeperCutState(league, held);
  if (!state.applies || !held.length || state.cutSeason === Number(league.seasonYear) || !state.deadline) return;
  if (etDate(new Date(draft.scheduledAt).getTime()) > state.deadline) return;
  const found = await factsFor(db, league, state, opts.nowMs ?? clockNow());
  if (found) throw new KeeperCutConfirmNeeded(keeperCutWarning(found.facts, "schedule"), found.facts, { app: opts.app }, "schedule", found.teams);
}
