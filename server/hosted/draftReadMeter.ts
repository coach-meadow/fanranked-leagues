/**
 * Draft room reads per pick (draft room overhaul #8, Nov 2 2026): while an admin test draft runs, the draft detail and
 * pool routes count each read of its draft here, so the run's report can say how many full detail reads each pick
 * cost the rooms that had it open. In memory, this process only (Railway runs one instance), and only for a draft a
 * test run is metering: every other draft's read is one map lookup that finds nothing.
 */

export type DraftReadKind = "detail" | "pool";

interface Meter { detail: number; pool: number; viewers: Set<string> }

const meters = new Map<string, Meter>();

/** Start counting a draft's reads (from zero). */
export function startReadMeter(draftId: string): void {
  meters.set(draftId, { detail: 0, pool: 0, viewers: new Set() });
}

/** Stop counting a draft's reads. */
export function stopReadMeter(draftId: string): void {
  meters.delete(draftId);
}

/** One read of a draft's detail or pool by this user; nothing unless a test run is metering the draft. */
export function countDraftRead(draftId: string, kind: DraftReadKind, userId: string | null | undefined): void {
  const m = meters.get(draftId);
  if (!m) return;
  m[kind]++;
  if (userId) m.viewers.add(userId);
}

export interface DraftReads {
  /** Full draft detail reads (GET /api/hosted/drafts/:id). */
  detail: number;
  /** Pool reads (GET /api/hosted/drafts/:id/pool, any scope). */
  pool: number;
  /** Users who read either. */
  viewers: number;
  picks: number;
  /** Detail reads per pick made, to the hundredth; null before the first pick. */
  detailPerPick: number | null;
  poolPerPick: number | null;
}

const perPick = (n: number, picks: number) => (picks > 0 ? Math.round((n / picks) * 100) / 100 : null);

/** A metered draft's reads so far against its picks, or null when nothing is metering it. Pure on the counts. */
export function draftReads(draftId: string, picks: number): DraftReads | null {
  const m = meters.get(draftId);
  if (!m) return null;
  return { detail: m.detail, pool: m.pool, viewers: m.viewers.size, picks, detailPerPick: perPick(m.detail, picks), poolPerPick: perPick(m.pool, picks) };
}
