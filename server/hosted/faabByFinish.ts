/**
 * Extra FAAB by Finish at the rollover. Inside the
 * rollover's transaction each team that earned extra gets one FAAB ledger row for the new season, of entryType
 * "adjustment" as a commissioner's FAAB adjustment is written, with the reason and ref.kind "finish_bonus", and a
 * faab_adjusted line in the league log. After it commits, each team hears its bonus and league chat gets one line.
 * Every FAAB balance (the waivers screen, the trade desk's next-season FAAB, the app) is the budget plus the ledger, so
 * they all read the bonus. Runs once per rollover: a season that already has its bonus rows gets none, and Undo
 * Rollover takes them back out (forgetFinishBonuses), so the rollover run again writes them once.
 */
import { and, eq, gte, sql, type AnyColumn } from "drizzle-orm";
import { hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedFaabLedger } from "../../shared/models/hostedTransactions";
import { hostedFaabLedgerV2 } from "../../shared/models/hostedFaabLedgerV2";
import { bracketResultsOf } from "@shared/hosted/draftOrderBasis";
import { faabByFinishApplies, finishGrants, finishGrantsChatLine, resolveFaabByFinish, seasonFinish, type FinishBasis, type FinishGrant } from "@shared/hosted/faabByFinish";
import type { HostedDb } from "./core/db";
import { faabBySeasonOn, faabInsert, faabRemaining } from "./transactionEngine";
import { notifyFaabAdjusted } from "./notifyEvents";
import { postSystemMessage } from "./fun/onboarding";
import { teamNamesOf } from "./rows";

/** The ledger rows' ref.kind, which marks them as the rollover's and keeps a second run from writing them again. */
export const FINISH_BONUS_KIND = "finish_bonus";

/** A ledger row the rollover of `season` wrote as Extra FAAB by Finish. */
const bonusOf = (ref: AnyColumn, season: number) => sql`${ref}->>'kind' = ${FINISH_BONUS_KIND} and ${ref}->>'rollover' = ${String(season)}`;

/** What the rollover's transaction wrote, for the notices after it commits. */
export interface FinishBonusResult { nextSeason: number; by: FinishBasis; grants: (FinishGrant & { name: string })[] }

/** The season as the rollover archived it: its standings (the regular season, best first), awards and whether anything was played. */
export interface FinishSnapshot { standings: readonly { franchiseId: string }[]; awards: unknown; state: string }

/**
 * Write the bonuses inside the rollover's transaction. Null when the league gives none (the setting off, no FAAB
 * budget, bids from cap room, a season nobody played) or this season's bonuses are already written. `warn`: told why
 * nothing was written where the commissioner should know (the ledger has no seasons yet, migration 0077).
 */
export async function grantFinishBonusesTx(tx: any, league: { id: string; kind?: string | null; settings: unknown }, season: number, snap: FinishSnapshot, actorUserId: string, nowMs: number, warn: (line: string) => void): Promise<FinishBonusResult | null> {
  if (!faabByFinishApplies(league.settings, league.kind)) return null;
  if (snap.state === "unplayed") return null;
  const nextSeason = season + 1;
  if (!(await faabBySeasonOn(tx))) { warn(`Extra FAAB by Finish was not given: FAAB for ${nextSeason} needs the ledger update (migration 0077).`); return null; }
  const done = await tx.select({ id: hostedFaabLedgerV2.id }).from(hostedFaabLedgerV2).where(and(eq(hostedFaabLedgerV2.leagueId, league.id), bonusOf(hostedFaabLedgerV2.ref, season))).limit(1);
  if (done.length) return null;
  const teams: { id: string; name: string }[] = await teamNamesOf(tx, league.id);
  const finish = seasonFinish(teams.map((t) => String(t.id)), snap.standings.map((r) => String(r.franchiseId)), bracketResultsOf(snap.awards as any), resolveFaabByFinish(league.settings).finish);
  const name = new Map(teams.map((t) => [String(t.id), String(t.name)]));
  const grants = finishGrants(league.settings, finish).map((g) => ({ ...g, name: name.get(g.franchiseId) ?? "Team" }));
  if (!grants.length) return { nextSeason, by: finish.by, grants };
  await faabInsert(tx, grants.map((g) => ({ leagueId: league.id, franchiseId: g.franchiseId, amount: g.amount, entryType: "adjustment", season: nextSeason, ref: { reason: g.reason, by: actorUserId, kind: FINISH_BONUS_KIND, rollover: season, place: g.place } })));
  await tx.insert(hostedLeagueAudit).values(grants.map((g) => ({ leagueId: league.id, actorUserId, action: "faab_adjusted", createdAt: new Date(nowMs), payload: { franchiseId: g.franchiseId, amount: g.amount, season: nextSeason, reason: g.reason, finishBonus: true, place: g.place } })));
  return { nextSeason, by: finish.by, grants };
}

/** After the rollover commits: each team hears its bonus and its FAAB for the new season, and league chat gets one line. */
export async function announceFinishBonuses(db: HostedDb, leagueId: string, r: FinishBonusResult | null, nowMs: number): Promise<void> {
  if (!r?.grants.length) return;
  for (const g of r.grants) {
    const remaining = await faabRemaining(db, leagueId, g.franchiseId, r.nextSeason).catch(() => null);
    if (remaining == null) continue;
    await notifyFaabAdjusted(db, leagueId, g.franchiseId, { amount: g.amount, season: r.nextSeason, reason: g.reason, remaining }, nowMs, { chat: false });
  }
  await postSystemMessage(db, leagueId, finishGrantsChatLine(r.nextSeason, r.by, r.grants)).catch(() => {});
}

/** Undo Rollover, inside its transaction: the bonuses the undone rollover of `season` gave, and their league log lines, go with it. */
export async function forgetFinishBonusesTx(tx: any, leagueId: string, season: number, rolledAt: Date): Promise<void> {
  await tx.delete(hostedFaabLedger).where(and(eq(hostedFaabLedger.leagueId, leagueId), bonusOf(hostedFaabLedger.ref, season)));
  await tx.delete(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, leagueId), eq(hostedLeagueAudit.action, "faab_adjusted"), gte(hostedLeagueAudit.createdAt, rolledAt), sql`${hostedLeagueAudit.payload}->>'finishBonus' = 'true'`));
}
