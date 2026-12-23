/**
 * What an autopick may take: a team's queue, the ranked pool and the league's limits, with the hooks that supply the
 * limits and the draft's pool.
 */
import { and, eq } from "drizzle-orm";
import { isFootballKind } from "@shared/hosted/funRules";
import { hostedDrafts, hostedDraftQueues, type HostedDraft, hostedLeagues as hostedLeaguesForRules } from "../../shared/models/hostedLeagues";
import { autopickChoice } from "./draftMath";
import { twoWayRule, canonicalPlayerId } from "./twoWay";
import type { HostedDb } from "./core/db";
import { takenTracker } from "./draftTaken";

/**
 * Draft legality: which of these players a team may still draft, in the order an autopick takes them
 * (the order given, or a best ball room's counted slots first, E6), or null when the league sets no limits. The
 * Playoff Draft's pitcher and hitter caps plug in here (the clock worker's makeLegalFilter); every autopick path runs
 * its queue and its ranked list through it, so a queued player who would break a limit is skipped rather than drafted.
 */
/** `opts.noOverflow`: a queue-only check (DR13), where "none of these fits" is not "nobody fits", so none goes to the bench. */
export type DraftLegality = (tx: HostedDb, draft: HostedDraft, franchiseId: string, ids: string[], opts?: { noOverflow?: boolean }) => Promise<string[] | null>;

export let legalityHook: DraftLegality | null = null;

/** Set at boot by the routes (tests set their own); null turns the check off. */
export function setDraftLegality(fn: DraftLegality | null): void { legalityHook = fn; }

const LEGAL_WINDOW = 400;

/**
 * Queue pool guard (football playoff spec EN3, Oct 18 2026): whether a player is in a draft's pool, or null when the
 * caller cannot say. A queue is saved by its manager and can hold a player the pool later drops (a Playoff Draft pool
 * rebuilt from the field, a reserve draft's frozen list), so every autopick from a queue checks it here first; the
 * ranked list already comes from the pool. Set at boot by the routes (resolveDraftPool); tests set their own.
 */
export type DraftPoolCheck = (draft: HostedDraft, tx?: HostedDb) => Promise<((playerId: string) => boolean) | null>;

let poolCheckHook: DraftPoolCheck | null = null;

/** Set at boot by the routes (tests set their own); null turns the guard off. */
export function setDraftPoolCheck(fn: DraftPoolCheck | null): void { poolCheckHook = fn; }

/** `tx` is the pick's open transaction: the check reads through it, never through a second connection. */
export const poolCheckFor = (draft: HostedDraft, tx?: HostedDb) => (poolCheckHook ? poolCheckHook(draft, tx) : Promise.resolve(null));

/**
 * The queue and ranked list an autopick draws from, minus taken players and anyone the team may not draft. The ranked
 * list is checked in windows, 400 first and each next one twice as long: the next only when nobody queued or in the ones before is legal (Best Ball 40 F7),
 * so a team its caps keep off the top of the board picks further down instead of ending the draft for everyone. The
 * queue keeps its manager's order; the ranked list takes the check's order (a room's counted slots first, E6).
 *
 * A season league's autopick may send a player with no roster spot to the bench so the draft goes on, but only once
 * nobody on the whole board fits: every window is asked with noOverflow first, and the bench is the answer
 * for the first 400 only when all of them came back empty. Before, the first 400 answered for the board, so a team that
 * needed a reliever or a catcher ranked past them got one more bench player and ended its draft with a starting spot
 * empty.
 */
export async function legalCandidates(tx: HostedDb, draft: HostedDraft, franchiseId: string, queued: string[], ranked: string[], taken: Set<string>, legal: DraftLegality | null = legalityHook, inPool: ((playerId: string) => boolean) | null = null, queueOnly = false): Promise<{ queue: string[]; ranked: string[] }> {
  const queue = inPool ? queued.filter(inPool) : queued;
  if (!legal) return { queue, ranked };
  const q = queue.filter((id) => !taken.has(id));
  const open = ranked.filter((id) => !taken.has(id));
  const r = open.slice(0, LEGAL_WINDOW);
  // The ranked players first and each player once, so the answer lists the ranked ones in the order the check gives them.
  const first = Array.from(new Set([...r, ...q]));
  const ok = await legal(tx, draft, franchiseId, first, { noOverflow: true });
  if (!ok) return { queue, ranked };
  const inRanked = new Set(r);
  const split = (ids: string[]) => { const set = new Set(ids); return { queue: q.filter((id) => set.has(id)), ranked: ids.filter((id) => inRanked.has(id)) }; };
  let out = split(ok);
  // Each window after the first is twice the one before (800, 1,600, ...), so a slot nobody on a deep board can fill
  // costs a handful of reads, not one per 400 players.
  for (let at = LEGAL_WINDOW, size = LEGAL_WINDOW * 2; !out.queue.length && !out.ranked.length && at < open.length; at += size, size *= 2) {
    const next = open.slice(at, at + size);
    out.ranked = (await legal(tx, draft, franchiseId, next, { noOverflow: true })) ?? next;
  }
  // Nobody on the whole board fits: the check may now send the best of the first players to the bench.
  if (!out.queue.length && !out.ranked.length && !queueOnly && first.length) out = split((await legal(tx, draft, franchiseId, first)) ?? []);
  return out;
}

/**
 * The ranked players an autopick with no queue may take for a team, best first: legalCandidates over the board alone,
 * with the check the routes set at boot. Run Automated Draft asks it for every pick, so it walks the board the way the
 * clock's autopick does.
 */
export async function legalRanked(tx: HostedDb, draft: HostedDraft, franchiseId: string, ranked: string[]): Promise<string[]> {
  return (await legalCandidates(tx, draft, franchiseId, [], ranked, new Set())).ranked;
}

/**
 * A team's top queued player still on the board, in the pool and legal for it. A queue is always read: the old "Auto-pick from my queue" switch (hosted_draft_queues.autopick_enabled) no longer turns it off.
 * `inPool` is the pool check when the caller already has it (a loop over every pick), else it is read.
 */
export async function queuedChoice(tx: HostedDb, draft: HostedDraft, franchiseId: string, taken: Set<string>, rule?: "one" | "two", inPool?: ((playerId: string) => boolean) | null): Promise<string | null> {
  const [q] = await tx.select().from(hostedDraftQueues)
    .where(and(eq(hostedDraftQueues.draftId, draft.id), eq(hostedDraftQueues.franchiseId, franchiseId)));
  if (!q) return null;
  const queue = (q.queue as string[]) ?? [];
  if (!queue.length) return null;
  // Queue only (DR13): when no queued player fits, nothing comes back, and the caller falls back to the normal autopick.
  const c = await legalCandidates(tx, draft, franchiseId, queue, [], taken, legalityHook, inPool !== undefined ? inPool : await poolCheckFor(draft, tx), true);
  // Two-way: a queued pitcher record comes in as the hitter record, never as a second copy.
  return canonicalAutopick(c.queue, taken, [], rule ?? await draftTwoWayRule(tx, draft.id));
}

/** The two-way rule of a draft's league. */
export async function draftTwoWayRule(tx: HostedDb, draftId: string): Promise<"one" | "two"> {
  const [row] = await tx.select({ settings: hostedLeaguesForRules.settings }).from(hostedDrafts)
    .innerJoin(hostedLeaguesForRules, eq(hostedLeaguesForRules.id, hostedDrafts.leagueId)).where(eq(hostedDrafts.id, draftId));
  return twoWayRule(row?.settings);
}

/**
 * autopickChoice over canonical ids: the two records of a two-way player (Ohtani DH and SP) are one
 * player under the default rule, as the user pick route stores them, so the pitcher record never lands as a
 * second Ohtani and a queued pitcher record comes in as the hitter record.
 */
export function canonicalAutopick(queue: string[], taken: Set<string>, rankedPool: string[], rule: "one" | "two"): string | null {
  const canon = (ids: string[]) => ids.map((id) => canonicalPlayerId(id, rule));
  // A pitcher record already on the board (drafted before canonical picks) takes the hitter record with it.
  const takenCanon = rule === "one" ? new Set(Array.from(taken, (id) => canonicalPlayerId(id, rule))) : taken;
  return autopickChoice({ queue: canon(queue), taken: takenCanon, rankedPool: canon(rankedPool) });
}

/** The player an autopick takes for a team, by its queue and then the ranked list, within the league's limits. */
export async function autopickFor(tx: HostedDb, draft: HostedDraft, franchiseId: string, rankedPool: string[], legal: DraftLegality | null) {
  const [q] = await tx
    .select()
    .from(hostedDraftQueues)
    .where(and(
      eq(hostedDraftQueues.draftId, draft.id),
      eq(hostedDraftQueues.franchiseId, franchiseId),
    ));
  const taken = (await takenTracker(tx, draft)).forTeam(franchiseId);
  // Supplemental drafts (plan 4.3) never force a player onto an in-season roster: queue or pass.
  const supplemental = draft.type === "supplemental";
  // A queue is always the first choice.
  // The row's autopick_enabled, the old switch that made a queue a wish list, is kept for the app and no longer read.
  const queue = (q?.queue as string[]) ?? [];
  const [lgRule] = await tx.select({ settings: hostedLeaguesForRules.settings, kind: hostedLeaguesForRules.kind }).from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, draft.leagueId));
  // Position limits apply to the queue as well as the ranked list, for the team actually on the clock.
  const c = await legalCandidates(tx, draft, franchiseId, queue, supplemental ? [] : rankedPool, taken, legal, queue.length ? await poolCheckFor(draft, tx) : null);
  return { choice: canonicalAutopick(c.queue, taken, c.ranked, twoWayRule(lgRule?.settings)), supplemental, football: isFootballKind(lgRule?.kind) };
}
