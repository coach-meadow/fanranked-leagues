/**
 * Conditional picks and swap rights on the server (trade engine plan 6.1,
 * 6.2). Conditions ride on the pick row (hosted_draft_picks.conditions,
 * 0078) with the trade that set them; swap rights sit on both picks. They
 * resolve on their own: finish and usage at rollover from the final standings
 * and the season's stat lines, protect and swap once the draft order sets
 * slot numbers. the
 * commissioner can settle one by hand.
 */
import { and, eq } from "drizzle-orm";
import { hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedDraftPicksV2, type PickCondition, type SwapRight } from "../../shared/models/hostedDraftPicksV2";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { picksV2On, loadPicks, pickLabel } from "./picks";
import { playerNamesFor } from "./transactions";
import { playerGamesByDay, playerTotalsByDay } from "./scoring/ledger";
import { rosterIntervals, stintCovers } from "./rosterHistory";
import { postSystemMessage } from "./fun/onboarding";
import { CONDITION_ROUNDS, allowedConditionKinds, conditionOutcome, conditionTeams, describeCondition, validateCondition } from "@shared/hosted/pickConditions";
import { leagueById, teamNameMap } from "./rows";

async function namesFor(tx: HostedDb, leagueId: string) {
  const m = await teamNameMap(tx, leagueId);
  return (id: string) => m.get(id) ?? "A team";
}

/** Validate a condition against the league (called from the engine before a trade is stored). */
export async function checkCondition(tx: HostedDb, league: any, pick: any, condition: any): Promise<void> {
  if (!(await picksV2On(tx))) throw err("conditions_unavailable", "Conditional picks need the picks update (migration 0078)");
  const bad = validateCondition(condition, { teams: conditionTeams(league.teamCount), round: Number(pick.round), rounds: CONDITION_ROUNDS, allowed: allowedConditionKinds(league) });
  if (bad) throw err("bad_asset", bad);
}

/** Write a condition onto a pick when the trade executes. */
export async function attachCondition(tx: HostedDb, pickId: string, condition: any, tradeId: string, holderFranchiseId: string, nowMs: number): Promise<void> {
  const [pick] = await tx.select().from(hostedDraftPicksV2).where(eq(hostedDraftPicksV2.id, pickId));
  if (!pick) throw err("not_found", "pick not found");
  const c: PickCondition = { kind: condition.kind, place: condition.place, toRound: condition.toRound, top: condition.top, playerId: condition.playerId, games: condition.games, innings: condition.innings, franchiseId: condition.franchiseId, tradeId, resolved: null, ...({ holderFranchiseId, setAt: new Date(nowMs).toISOString() } as any) };
  await tx.update(hostedDraftPicksV2).set({ conditions: [...((pick.conditions as any[]) ?? []), c] }).where(eq(hostedDraftPicksV2.id, pickId));
}

/** Give the receiving team the right to swap two picks of the same season and round. */
export async function grantSwapRight(tx: HostedDb, a: { pickId?: string; otherPickId?: string; from: string; to: string }, tradeId: string, nowMs: number): Promise<void> {
  if (!(await picksV2On(tx))) throw err("conditions_unavailable", "Swap rights need the picks update (migration 0078)");
  const [mine] = await tx.select().from(hostedDraftPicksV2).where(eq(hostedDraftPicksV2.id, a.pickId ?? ""));
  const [theirs] = await tx.select().from(hostedDraftPicksV2).where(eq(hostedDraftPicksV2.id, a.otherPickId ?? ""));
  if (!mine || !theirs) throw err("not_found", "pick not found");
  const right: SwapRight = { holderFranchiseId: a.to, otherPickId: theirs.id, tradeId, resolved: null };
  const mirror: SwapRight = { holderFranchiseId: a.to, otherPickId: mine.id, tradeId, resolved: null };
  await tx.update(hostedDraftPicksV2).set({ swapRights: [...((mine.swapRights as any[]) ?? []), right] }).where(eq(hostedDraftPicksV2.id, mine.id));
  await tx.update(hostedDraftPicksV2).set({ swapRights: [...((theirs.swapRights as any[]) ?? []), mirror] }).where(eq(hostedDraftPicksV2.id, theirs.id));
  void nowMs;
}

/** A reversal takes the trade's conditions and swap rights off the picks. */
export async function detachByTrade(tx: HostedDb, leagueId: string, tradeId: string): Promise<void> {
  if (!(await picksV2On(tx))) return;
  const picks = await tx.select().from(hostedDraftPicksV2).where(eq(hostedDraftPicksV2.leagueId, leagueId));
  for (const p of picks) {
    const conditions = ((p.conditions as any[]) ?? []).filter((c) => c.tradeId !== tradeId);
    const swapRights = ((p.swapRights as any[]) ?? []).filter((s) => s.tradeId !== tradeId);
    if (conditions.length !== (p.conditions as any[])?.length || swapRights.length !== (p.swapRights as any[])?.length) await tx.update(hostedDraftPicksV2).set({ conditions, swapRights }).where(eq(hostedDraftPicksV2.id, p.id));
  }
}

/** Swap the current owners of two picks (the way an upgrade or a swap right lands). */
async function swapOwners(tx: HostedDb, a: any, b: any, tradeId: string | null, why: string, nowMs: number) {
  const at = new Date(nowMs).toISOString();
  await tx.update(hostedDraftPicksV2).set({ currentFranchiseId: b.currentFranchiseId, provenance: [...((a.provenance as any[]) ?? []), { fromFranchiseId: a.currentFranchiseId, toFranchiseId: b.currentFranchiseId, tradeId, at, condition: why }] }).where(eq(hostedDraftPicksV2.id, a.id));
  await tx.update(hostedDraftPicksV2).set({ currentFranchiseId: a.currentFranchiseId, provenance: [...((b.provenance as any[]) ?? []), { fromFranchiseId: b.currentFranchiseId, toFranchiseId: a.currentFranchiseId, tradeId, at, condition: why }] }).where(eq(hostedDraftPicksV2.id, b.id));
}

async function settle(tx: HostedDb, league: any, pick: any, index: number, met: boolean, outcomeText: string, by: string, nowMs: number, names: (id: string) => string) {
  const conditions = [...((pick.conditions as any[]) ?? [])];
  const c = conditions[index];
  conditions[index] = { ...c, resolved: { at: new Date(nowMs).toISOString(), outcome: met ? "met" : "unmet", by } };
  await tx.update(hostedDraftPicksV2).set({ conditions }).where(eq(hostedDraftPicksV2.id, pick.id));
  await tx.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: by, action: "pick_condition_resolved", payload: { pickId: pick.id, index, kind: c.kind, met, tradeId: c.tradeId ?? null } });
  await postSystemMessage(tx, league.id, `${pickLabel(pick)} pick from ${names(pick.originalFranchiseId)}: ${outcomeText}`).catch(() => {});
}

/**
 * Apply one condition that landed: finish and usage swap the traded pick for
 * the upgraded round of the same team and season; protect swaps it for next
 * season's pick of the same round. Returns what happened, for the chat line.
 */
async function applyMet(tx: HostedDb, league: any, pick: any, c: PickCondition, nowMs: number, names: (id: string) => string): Promise<string> {
  const picks = await tx.select().from(hostedDraftPicksV2).where(eq(hostedDraftPicksV2.leagueId, league.id));
  const holder = (c as any).holderFranchiseId ?? pick.currentFranchiseId;
  if (c.kind === "protect") {
    const next = picks.find((p) => p.originalFranchiseId === pick.originalFranchiseId && p.season === pick.season + 1 && p.round === pick.round && !p.usedByDraftId);
    if (!next) return `protected inside the top ${c.top}, but ${names(pick.originalFranchiseId)} has no ${pick.season + 1} round ${pick.round} pick to hand over; the commissioner settles it`;
    if (next.currentFranchiseId === holder) return `protected inside the top ${c.top}; ${names(holder)} already holds the ${pick.season + 1} pick`;
    await swapOwners(tx, pick, next, c.tradeId ?? null, `top-${c.top} protected`, nowMs);
    return `landed inside the top ${c.top}, so ${names(holder)} gets the ${pick.season + 1} round ${pick.round} pick instead and ${names(next.currentFranchiseId)} keeps this one`;
  }
  const target = picks.find((p) => p.originalFranchiseId === pick.originalFranchiseId && p.season === pick.season && p.round === c.toRound && !p.usedByDraftId);
  if (!target) return `the condition landed, but the round ${c.toRound} pick is not available; the commissioner settles it`;
  if (target.currentFranchiseId === holder) return `the condition landed; ${names(holder)} already holds the round ${c.toRound} pick`;
  await swapOwners(tx, pick, target, c.tradeId ?? null, c.kind === "finish" ? "finish condition" : "usage condition", nowMs);
  return `the condition landed: ${names(holder)} now holds the round ${c.toRound} pick and ${names(target.currentFranchiseId)} gets the round ${pick.round} pick back`;
}

/**
 * Games and innings a player had in `season` while `franchiseId` held him (TR3): games from the ledger's distinct games
 * (hitters store no games stat; a pitcher's G_P alone would miss them), innings from OUTS, both counted only on the
 * days of his stints with that team. With no team named, every day counts.
 */
async function usageFacts(tx: HostedDb, leagueId: string, playerId: string, franchiseId: string | null | undefined, season: number): Promise<{ games: number; innings: number }> {
  const from = `${season}-01-01`, to = `${season}-12-31`;
  const stints = franchiseId ? ((await rosterIntervals(tx, leagueId, from, to)).get(franchiseId) ?? []).filter((s) => s.playerId === playerId) : null;
  const held = (day: string) => !stints || stints.some((s) => stintCovers(s, day));
  let games = 0, outs = 0;
  for (const [day, ids] of (await playerGamesByDay(tx, [playerId], from, to)).get(playerId) ?? new Map<string, Set<string>>()) if (held(day)) games += ids.size;
  for (const [day, lines] of await playerTotalsByDay(tx, [playerId], from, to)) if (held(day)) outs += Number(lines.get(playerId)?.OUTS ?? 0);
  return { games, innings: outs / 3 };
}

/**
 * Rollover (plan 6.2): settle every open finish and usage condition from the final standings and the stat lines of
 * `season`, the season ending. TR3: they ride on next season's picks (season + 1), the draft this season's standings
 * order; the ending season's own picks were already spent by its draft, so a condition on them could never apply.
 */
export async function resolveConditions(tx: HostedDb, league: any, season: number, standings: { rank: number; franchiseId: string }[], actorUserId: string, nowMs: number): Promise<{ resolved: number; met: number }> {
  if (!(await picksV2On(tx))) return { resolved: 0, met: 0 };
  const names = await namesFor(tx, league.id);
  const picks = await tx.select().from(hostedDraftPicksV2).where(and(eq(hostedDraftPicksV2.leagueId, league.id), eq(hostedDraftPicksV2.season, season + 1)));
  const place = new Map(standings.map((s) => [s.franchiseId, s.rank]));
  let resolved = 0, met = 0;
  for (const pick of picks) {
    const conditions: any[] = (pick.conditions as any[]) ?? [];
    for (let i = 0; i < conditions.length; i++) {
      const c = conditions[i];
      if (c.resolved || c.kind === "protect") continue;
      let facts: { finalPlace?: number | null; games?: number | null; innings?: number | null } = {};
      if (c.kind === "finish") facts = { finalPlace: place.get(pick.originalFranchiseId) ?? null };
      else if (c.kind === "usage") {
        const u = await usageFacts(tx, league.id, c.playerId, c.franchiseId, season).catch(() => null);
        facts = u ? { games: u.games, innings: u.innings } : { games: null, innings: null };
      }
      const outcome = conditionOutcome(c, { ...facts, teams: standings.length });
      if (outcome == null) continue;
      const [fresh] = await tx.select().from(hostedDraftPicksV2).where(eq(hostedDraftPicksV2.id, pick.id));
      const text = outcome ? await applyMet(tx, league, fresh, c, nowMs, names) : `the condition did not land (${describeCondition(c, fresh, names)})`;
      await settle(tx, league, fresh, i, outcome, text, actorUserId, nowMs, names);
      resolved++; if (outcome) met++;
    }
  }
  return { resolved, met };
}

/**
 * Once the draft order sets slot numbers for a season: protect conditions
 * settle, and swap rights hand the holder the better slot.
 */
export async function resolveSlotConditions(tx: HostedDb, leagueId: string, season: number, actorUserId: string, nowMs: number): Promise<{ resolved: number; swapped: number }> {
  if (!(await picksV2On(tx))) return { resolved: 0, swapped: 0 };
  const league = await leagueById(tx, leagueId);
  if (!league) return { resolved: 0, swapped: 0 };
  const names = await namesFor(tx, leagueId);
  let resolved = 0, swapped = 0;
  const picks = await tx.select().from(hostedDraftPicksV2).where(and(eq(hostedDraftPicksV2.leagueId, leagueId), eq(hostedDraftPicksV2.season, season)));
  const byId = new Map(picks.map((p) => [p.id, p]));
  for (const pick of picks) {
    if (pick.slotNo == null) continue;
    const conditions: any[] = (pick.conditions as any[]) ?? [];
    for (let i = 0; i < conditions.length; i++) {
      const c = conditions[i];
      if (c.resolved || c.kind !== "protect") continue;
      const outcome = conditionOutcome(c, { slotNo: pick.slotNo, teams: picks.length });
      if (outcome == null) continue;
      const [fresh] = await tx.select().from(hostedDraftPicksV2).where(eq(hostedDraftPicksV2.id, pick.id));
      const text = outcome ? await applyMet(tx, league, fresh, c, nowMs, names) : `slot ${pick.slotNo} sits outside the top ${c.top}, so the pick stays as it is`;
      await settle(tx, league, fresh, i, outcome, text, actorUserId, nowMs, names);
      resolved++;
    }
    const rights: any[] = (pick.swapRights as any[]) ?? [];
    for (let i = 0; i < rights.length; i++) {
      const r = rights[i];
      if (r.resolved) continue;
      const other = byId.get(r.otherPickId);
      if (!other || other.slotNo == null) continue;
      // The holder keeps whichever of the two picks now sits earlier; the pair only settles once, from the pick the holder owns.
      const [a, b] = await Promise.all([tx.select().from(hostedDraftPicksV2).where(eq(hostedDraftPicksV2.id, pick.id)).then((x: any[]) => x[0]), tx.select().from(hostedDraftPicksV2).where(eq(hostedDraftPicksV2.id, other.id)).then((x: any[]) => x[0])]);
      const owned = a.currentFranchiseId === r.holderFranchiseId ? a : b.currentFranchiseId === r.holderFranchiseId ? b : null;
      const notOwned = owned === a ? b : a;
      let kept = owned?.id ?? a.id;
      if (owned && notOwned.currentFranchiseId !== r.holderFranchiseId && notOwned.slotNo < owned.slotNo) { await swapOwners(tx, owned, notOwned, r.tradeId ?? null, "swap right", nowMs); kept = notOwned.id; swapped++; }
      const stamp = (list: any[]) => list.map((x) => (x.tradeId === r.tradeId && x.holderFranchiseId === r.holderFranchiseId ? { ...x, resolved: { at: new Date(nowMs).toISOString(), kept } } : x));
      const [a2] = await tx.select().from(hostedDraftPicksV2).where(eq(hostedDraftPicksV2.id, a.id));
      const [b2] = await tx.select().from(hostedDraftPicksV2).where(eq(hostedDraftPicksV2.id, b.id));
      await tx.update(hostedDraftPicksV2).set({ swapRights: stamp((a2.swapRights as any[]) ?? []) }).where(eq(hostedDraftPicksV2.id, a.id));
      await tx.update(hostedDraftPicksV2).set({ swapRights: stamp((b2.swapRights as any[]) ?? []) }).where(eq(hostedDraftPicksV2.id, b.id));
      await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "pick_swap_resolved", payload: { pickId: a.id, otherPickId: b.id, holder: r.holderFranchiseId, kept, tradeId: r.tradeId ?? null } });
      await postSystemMessage(tx, leagueId, kept === (owned?.id ?? a.id) ? `${names(r.holderFranchiseId)} keeps ${pickLabel(owned ?? a)} (swap right, already the better slot).` : `${names(r.holderFranchiseId)} used a swap right and takes ${pickLabel(notOwned)}.`).catch(() => {});
    }
  }
  return { resolved, swapped };
}

/** Every open condition and swap right in the league, for the picks board and the commissioner. */
export async function pendingConditions(db: HostedDb, league: any) {
  if (!(await picksV2On(db))) return { on: false, items: [] as any[] };
  const names = await namesFor(db, league.id);
  const picks = await loadPicks(db, league.id);
  const playerIds = Array.from(new Set(picks.flatMap((p) => ((p.conditions as any[]) ?? []).map((c) => c.playerId).filter(Boolean))));
  const pnames = playerIds.length ? await playerNamesFor(db, playerIds).catch(() => ({} as any)) : {};
  const items: any[] = [];
  for (const p of picks) {
    ((p.conditions as any[]) ?? []).forEach((c, index) => items.push({ pickId: p.id, index, pick: pickLabel(p), season: p.season, round: p.round, originalFranchiseId: p.originalFranchiseId, holderFranchiseId: p.currentFranchiseId, kind: c.kind, text: describeCondition(c, p, names, (id) => (pnames as any)[id]?.name ?? id), resolved: c.resolved ?? null, tradeId: c.tradeId ?? null }));
    ((p.swapRights as any[]) ?? []).forEach((r) => { const other = picks.find((x) => x.id === r.otherPickId); if (other && p.currentFranchiseId === r.holderFranchiseId) items.push({ pickId: p.id, index: -1, pick: pickLabel(p), season: p.season, round: p.round, originalFranchiseId: p.originalFranchiseId, holderFranchiseId: r.holderFranchiseId, kind: "swap", text: `${names(r.holderFranchiseId)} may swap for ${pickLabel(other)} from ${names(other.originalFranchiseId)} once the order is set`, resolved: r.resolved ?? null, tradeId: r.tradeId ?? null }); });
  }
  return { on: true, items };
}

/** The commissioner settles a condition by hand: met (the upgrade applies), unmet, or cleared. */
export async function commissionerSettle(db: HostedDb, league: any, pickId: string, index: number, outcome: "met" | "unmet" | "clear", actorUserId: string, nowMs = Date.now()) {
  return db.transaction(async (tx) => {
    if (!(await picksV2On(tx))) throw err("conditions_unavailable", "Conditional picks need the picks update (migration 0078)");
    const [pick] = await tx.select().from(hostedDraftPicksV2).where(and(eq(hostedDraftPicksV2.id, pickId), eq(hostedDraftPicksV2.leagueId, league.id)));
    if (!pick) throw err("not_found", "pick not found");
    const conditions: any[] = (pick.conditions as any[]) ?? [];
    const c = conditions[index];
    if (!c) throw err("not_found", "condition not found");
    const names = await namesFor(tx, league.id);
    if (outcome === "clear") {
      await tx.update(hostedDraftPicksV2).set({ conditions: conditions.filter((_, i) => i !== index) }).where(eq(hostedDraftPicksV2.id, pickId));
      await tx.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "pick_condition_cleared", payload: { pickId, index, kind: c.kind } });
      return { cleared: true };
    }
    if (c.resolved) throw err("bad_state", "already settled");
    const text = outcome === "met" ? await applyMet(tx, league, pick, c, nowMs, names) : `the commissioner ruled the condition did not land (${describeCondition(c, pick, names)})`;
    const [fresh] = await tx.select().from(hostedDraftPicksV2).where(eq(hostedDraftPicksV2.id, pickId));
    await settle(tx, league, fresh, index, outcome === "met", text, actorUserId, nowMs, names);
    return { settled: outcome, text };
  });
}
