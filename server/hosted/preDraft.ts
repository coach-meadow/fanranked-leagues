/**
 * The pre-draft My Team read (shared/hosted/preDraft.ts): how many players the team in view holds, and, on the
 * viewer's own team, each pending draft's queue length. A queue is the manager's own, so a
 * rival's team answers with the roster count only.
 */
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { notSeededDraft } from "./leagueScope";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedDraftQueues, hostedDrafts } from "../../shared/models/hostedLeagues";
import type { HostedDb } from "./core/db";
import { orderDrawWaits } from "@shared/hosted/draftMath";
import { draftPending, leaguePreDraft, preCutBoardLine, type LeaguePreDraft } from "@shared/hosted/preDraft";
import { isSeasonKind } from "@shared/hosted/funRules";
import { keeperCutState } from "./keeperCuts";

export interface PreDraftRead {
  rosterCount: number;
  /** The viewer's own team only; null on a rival's. A draft with no queue row reads 0 queued. */
  queues: { draftId: string; queued: number }[] | null;
}

export async function preDraftRead(db: HostedDb, leagueId: string, franchiseId: string, own: boolean): Promise<PreDraftRead> {
  const [{ n }] = await db.select({ n: count() }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, franchiseId)));
  if (!own) return { rosterCount: Number(n), queues: null };
  const drafts = (await db.select({ id: hostedDrafts.id, status: hostedDrafts.status }).from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, leagueId), notSeededDraft(hostedDrafts.poolFilter))))
    .filter((d: { status: string }) => d.status !== "complete");
  const ids = drafts.map((d: { id: string }) => d.id);
  const rows = ids.length
    ? await db.select({ draftId: hostedDraftQueues.draftId, queue: hostedDraftQueues.queue })
      .from(hostedDraftQueues).where(and(eq(hostedDraftQueues.franchiseId, franchiseId), inArray(hostedDraftQueues.draftId, ids)))
    : [];
  const byDraft = new Map(rows.map((r: { draftId: string; queue: unknown }) => [r.draftId, r]));
  return {
    rosterCount: Number(n),
    queues: ids.map((id: string) => {
      const r = byDraft.get(id) as { queue: unknown } | undefined;
      return { draftId: id, queued: Array.isArray(r?.queue) ? r.queue.length : 0 };
    }),
  };
}

/**
 * The League tab before the draft (shared/hosted/preDraft.ts leaguePreDraft): whether any team holds a player, read
 * only while a draft is pending, and whether a draft's order still waits for its random draw. The option is read out of
 * the pool filter in SQL, so a draft's exclude list never loads for it.
 */
export async function leaguePreDraftRead(db: HostedDb, league: { id: string; state: string | null }): Promise<LeaguePreDraft> {
  const rows: { status: string; orderDrawPending: boolean }[] = await db
    .select({ status: hostedDrafts.status, orderDrawPending: sql<boolean>`coalesce((${hostedDrafts.poolFilter}->'options'->>'orderDrawPending') = 'true', false)` })
    .from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, league.id), notSeededDraft(hostedDrafts.poolFilter)));
  const drafts = rows.map((d) => ({ status: d.status, orderWaits: orderDrawWaits({ status: d.status, options: { orderDrawPending: !!d.orderDrawPending } }) }));
  const anyRostered = draftPending(league.state, drafts)
    ? (await db.select({ id: hostedRosters.id }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)).limit(1)).length > 0
    : true;
  return leaguePreDraft({ state: league.state, drafts, anyRostered });
}

/**
 * The board note for a keeper league's startup draft whose keeper cut has not run (shared/hosted/preDraft.ts
 * preCutBoardLine), or null: the test cutKeepersForDraftStart applies when the draft starts (a scheduled startup draft
 * in a full-season league whose cut applies this season, with players on rosters and no cut yet), so the note shows
 * exactly while the cut is still to come. One read of the league's keeper flags.
 */
export async function preCutBoardNote(db: HostedDb, league: { id: string; kind?: string | null; seasonYear: number; settings?: unknown; mode?: string | null; leagueType?: string | null }, draft: { type: string; status: string }): Promise<string | null> {
  if (draft.type !== "startup" || draft.status !== "scheduled" || !isSeasonKind(league.kind)) return null;
  const held: { keeper: boolean | null }[] = await db.select({ keeper: hostedRosters.keeper }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const kc = keeperCutState(league, held);
  if (!kc.applies || !held.length || kc.cutSeason === Number(league.seasonYear)) return null;
  return preCutBoardLine(kc.deadline);
}
