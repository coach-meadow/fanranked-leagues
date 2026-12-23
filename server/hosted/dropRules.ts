/**
 * A manager's drop, with the database (the pure rule is shared/hosted/dropRules.ts). The drop writes (fun/rosterMove.ts
 * for a season league's add and drop, the website's POST .../roster/drop) refuse through dropGateRefusal, and the app's
 * team view previews every player through teamDropPreview, which reads the same facts once for the whole team.
 */
import { eq } from "drizzle-orm";
import { players } from "../../shared/models/players";
import { cantDropEntry, cantDropMessage } from "@shared/hosted/leagueGuards";
import { tierTransactionBlock } from "@shared/hosted/playoffDraftTiers";
import { resolveWaiverSettings } from "@shared/hosted/waivers";
import { rookieMoveCountProblem, rookieRuleOn } from "@shared/hosted/rules";
import { resolveLegalityEnforcement } from "@shared/hosted/legalityEnforcement";
import { DROP_GATES, dropPreview, dropRefusal, type DropGate, type DropPreview, type DropRefusal } from "@shared/hosted/dropRules";
import { clockNow } from "../lib/clock";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { etDate } from "./scoring/statSync";
import { dropsClosedProblem } from "./seasonMode";
import { dropAloneProblem, reserveBlockFor, reserveBlockingLapses, reserveBlockProblem, type ReserveMove } from "./legality";
import { leagueRules } from "./eligibility";
import { rookieIds } from "./rosterStatus";
import { weekLock } from "./weeklyRoster";
import { lockedPlayerIds } from "./fun/freeAgency";
import { hostedCapConfig, deadMoneySchedule, cutsFree, floatingRow } from "@shared/hosted/contracts";
import { contractModeOn, resolveContracts, cutPenaltyOf, type CutPenalty } from "@shared/hosted/contractMode";
import { loadContracts } from "./contracts";
import { teamPlayerIdsOf } from "./rows";

/** The can't-drop refusal for a player today, or null. */
export async function cantDropProblem(db: HostedDb, settings: any, playerId: string): Promise<string | null> {
  const e = cantDropEntry(settings, playerId, etDate(clockNow()));
  if (!e) return null;
  const [p] = await (db as any).select({ name: players.name }).from(players).where(eq(players.id, playerId));
  return cantDropMessage(p?.name, e);
}

export interface DropAsk {
  /** What the move is, for the reserve spot gate: a drop on its own can be the fix. */
  reserve: ReserveMove;
  /** Gates this caller does not apply (a drop with an add meets no drop-alone rule; a commissioner skips the rest). */
  skip?: Partial<Record<DropGate, boolean>>;
}

/** The first gate that refuses this drop, in DROP_GATES order, reading each fact only when the gates before it pass. */
export async function dropGateRefusal(db: HostedDb, league: any, franchiseId: string, playerId: string, ask: DropAsk): Promise<DropRefusal | null> {
  const fact: Record<DropGate, () => Promise<string | null>> = {
    tier: async () => tierTransactionBlock(league.kind, league.settings?.game, "moves"),
    closed: () => dropsClosedProblem(db, league),
    cantDrop: () => cantDropProblem(db, league.settings, playerId),
    reserve: () => reserveBlockProblem(db, league, franchiseId, clockNow(), ask.reserve),
    alone: () => dropAloneProblem(db, league, franchiseId),
  };
  for (const [gate] of DROP_GATES) {
    if (ask.skip?.[gate]) continue;
    const refusal = dropRefusal({ [gate]: await fact[gate]() });
    if (refusal) return refusal;
  }
  return null;
}

/** dropGateRefusal as the engines throw it: a DraftEngineError with the gate's code. */
export async function assertDropAllowed(db: HostedDb, league: any, franchiseId: string, playerId: string, ask: DropAsk): Promise<void> {
  const refusal = await dropGateRefusal(db, league, franchiseId, playerId, ask);
  if (refusal) throw new DraftEngineError(refusal.code, refusal.message);
}

/**
 * Each player's drop on his own by the team's manager, as POST /api/app/v1/.../roster/drop would run it now (no
 * commissioner pass): allowed or not, and the day it lands. `rows` are the team's players (names for the can't-drop
 * words). The team-wide facts are read once.
 */
export async function teamDropPreview(db: HostedDb, league: any, franchiseId: string, rows: readonly { playerId: string; name?: string | null }[], nowMs = clockNow()): Promise<Map<string, DropPreview>> {
  const ids = rows.map((r) => r.playerId);
  const rules = leagueRules(league);
  const rookieGate = rookieRuleOn(rules) && !resolveLegalityEnforcement(league.settings).allowIllegal;
  const roster: string[] = rookieGate
    ? (await teamPlayerIdsOf(db, league.id, franchiseId)).map((r: any) => String(r.playerId))
    : [];
  const [closed, alone, blocking, week, locked, rookies] = await Promise.all([
    dropsClosedProblem(db, league, nowMs),
    dropAloneProblem(db, league, franchiseId, nowMs),
    reserveBlockingLapses(db, league, franchiseId, nowMs),
    weekLock(db, league, nowMs),
    lockedPlayerIds(db, ids, nowMs, rules),
    rookieGate ? rookieIds(db, league, roster) : Promise.resolve(new Set<string>()),
  ]);
  const tier = tierTransactionBlock(league.kind, league.settings?.game, "moves");
  const ws = resolveWaiverSettings(league.settings, "dynasty");
  const today = etDate(nowMs);
  return new Map(rows.map((r) => {
    const held = cantDropEntry(league.settings, r.playerId, today);
    const gates = {
      tier, closed, alone,
      cantDrop: held ? cantDropMessage(r.name, held) : null,
      reserve: reserveBlockFor(blocking, { dropOnly: true, drops: [r.playerId] }),
    };
    const guard = rookieGate ? rookieMoveCountProblem(rules, roster, rookies, null, r.playerId) : null;
    return [r.playerId, dropPreview({ gates, guard, ws, week, gameStarted: locked.has(r.playerId), nowMs })];
  }));
}

/**
 * Contract mode's cut penalty (D4, Nov 16 2026) for each of a team's players under contract, as the drop would book it
 * (rosterEngine.releasePlayer runs the same deadMoneySchedule): the penalty for each season left, a 1-year in-season
 * pickup free. The website's drop sheet and the app's drop preview show it before any drop. Empty outside a contract
 * league, so a keeper league's drop shows nothing new. `playerIds` narrows it to some players.
 */
export async function cutPenaltiesFor(db: HostedDb, league: any, franchiseId: string, playerIds?: readonly string[]): Promise<Map<string, CutPenalty>> {
  const out = new Map<string, CutPenalty>();
  if (!contractModeOn(league.settings)) return out;
  const cap = hostedCapConfig(league.settings, league.seasonYear);
  if (!cap) return out;
  const want = playerIds ? new Set(playerIds.map(String)) : null;
  const season = Number(league.seasonYear);
  const pct = resolveContracts(league.settings).cutPenaltyPct;
  for (const c of await loadContracts(db as any, league.id, franchiseId)) {
    if (want && !want.has(c.playerId)) continue;
    out.set(c.playerId, cutPenaltyOf(deadMoneySchedule(c, season, cap), { pct, pickup: cutsFree(c), floating: cap.keptCuts === true && floatingRow(c), unit: cap.config.capUnit }));
  }
  return out;
}
