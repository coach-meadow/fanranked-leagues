// Staleness is SEASON-AWARE. The window is chosen from the date staleness is
// evaluated AS OF ("now" for the live consensus, or each point on the chart):
// - In-season: real on-field movement changes rankings, so a
// source that hasn't updated in 30 days is stale and drops out.
// - Off-season: rankings are static / preseason, and we want
// to AGGREGATE every source's latest off-season list into the consensus, so
// the window widens to 180 days. As soon as the season starts the
// window tightens back to 30, so off-season lists that haven't refreshed go
// stale immediately once games begin.
// Used by:
// - server/storage/players.storage.ts — excludes stale (source, mode) pairs
// from the consensus so frozen lists stop dragging it.
// - server/routes/players.routes.ts — gaps each source's chart line during the
// periods it was stale (window evaluated per sample date).
// - client/src/pages/admin/SourceCard.tsx — flags stale sources in red.
// Kept in shared/ so server and client agree on the thresholds.

export const IN_SEASON_STALENESS_DAYS = 30;
export const OFF_SEASON_STALENESS_DAYS = 180;

// In-season windows are per-sport, month-level, defined on the sport registry
// (baseball Apr–Oct, football Sep–Jan). The window applied to a source is the
// one for the sport that owns its mode (sportForMode).
import { sportForMode, isInSeasonForSport } from "./sports";
import { isOwnershipFeed } from "./providers";
import { isBaseballRedraftMode } from "./rankingModes";

/** Whether a date falls inside the MLB season window.
 *  Baseball-only back-compat wrapper — mode-aware callers go through
 *  stalenessWindowDays, which resolves the sport from the mode.
 */
export function isInSeason(date: Date = new Date()): boolean {
  return isInSeasonForSport("baseball", date);
}

// Dynasty sources publish MONTHLY/QUARTERLY (CBS Dynasty, Rotoworld,
// PitcherList v2/v3, RotoBaller monthly updates), so a 30-day in-season window
// made the tiny dynasty pool oscillate between ~2 and ~5 included sources as
// boards aged out and popped back on each republish — consensus lines drew
// square waves.
// Dynasty value also legitimately decays slower than redraft value, so the
// in-season window is mode-aware again: 90d for dynasty, 30d for everything
// else. Off-season stays 180d for all modes.
// Prospect sources share the same monthly-or-slower cadence (monthly X lists,
// one-off midseason top 100s), so prospects gets the same 90-day window
// . The window is measured from lastChangedAt, so a source that
// republishes within the window resets its timer automatically.
export const DYNASTY_IN_SEASON_STALENESS_DAYS = 90;
export const PROSPECTS_IN_SEASON_STALENESS_DAYS = 90;

/** Modes whose sources publish on the monthly/quarterly dynasty cadence, so
 *  they keep the widened 90-day in-season window. football_rookie belongs
 *  here: rookie-class lists refresh monthly at best, same as dynasty boards.
 *  Redraft modes (season_long, football_redraft) stay on the strict 30-day
 *  window — weekly-updating redraft sources that stall SHOULD drop out. */
const DYNASTY_CADENCE_MODES: ReadonlySet<string> = new Set([
  "dynasty",
  "football_dynasty",
  "football_dynasty_sf",
  "football_rookie",
]);

/** Staleness window in days that applies as of `asOf` (season- and mode-aware).
 *  The season window is the one for the sport that owns `mode` — a July date is
 *  in-season for baseball modes but off-season for football modes. Dynasty
 *  sources publish monthly/quarterly in every sport, so football_dynasty gets
 *  the same widened in-season window as dynasty. */
export function stalenessWindowDays(asOf: Date = new Date(), mode?: string | null): number {
  if (!isInSeasonForSport(sportForMode(mode), asOf)) return OFF_SEASON_STALENESS_DAYS;
  if (DYNASTY_CADENCE_MODES.has(mode ?? "")) return DYNASTY_IN_SEASON_STALENESS_DAYS;
  if (mode === "prospects") return PROSPECTS_IN_SEASON_STALENESS_DAYS;
  return IN_SEASON_STALENESS_DAYS;
}

// Baseball redraft is a one-year list, so a 2026 list has no place on a 2027
// board however wide the off-season window is. From Nov 1 through Mar 31 a redraft source counts
// only if its list changed on or after Oct 6 of that off-season. Oct 6 is the
// line because the first real 2027 lists land in October, while RotoBaller and RotoChamp
// are 2026 lists. Nothing is deleted: entries,
// history and scrapes carry on, and a source rejoins by itself on its first
// change, so check a returning source really is a 2027 list. Dates before
// Nov 1 2026 keep the old window, so charts stay as they were. From Apr 1 the
// 30-day in-season window takes over. Other modes and football are untouched.
const REDRAFT_CUTOFF_IN_FORCE_FROM = Date.UTC(2026, 10, 1);
const REDRAFT_LIST_CUTOFF_MONTH = 9; // October
const REDRAFT_LIST_CUTOFF_DAY = 6;

/** The earliest list date a baseball redraft source may have as of `asOf`, or
 *  null when no cutoff applies (another mode, in season, or before Nov 1 2026). */
export function redraftListCutoff(asOf: Date = new Date(), mode?: string | null): Date | null {
  // The redraft position boards are one-year lists too, so the same cutoff holds for them.
  if (!isBaseballRedraftMode(mode) || asOf.getTime() < REDRAFT_CUTOFF_IN_FORCE_FROM) return null;
  const month = asOf.getUTCMonth();
  if (month >= 3 && month <= 9) return null;
  const year = month >= 10 ? asOf.getUTCFullYear() : asOf.getUTCFullYear() - 1;
  return new Date(Date.UTC(year, REDRAFT_LIST_CUTOFF_MONTH, REDRAFT_LIST_CUTOFF_DAY));
}

/** Back-compat: some UI copy imports this as the headline "stale after N days"
 *  number. Resolves to the in-season window (the stricter, common case). */
export const SOURCE_STALENESS_DAYS = IN_SEASON_STALENESS_DAYS;

/** Window (days) for a mode as of right now — mode-aware again (Jul 2026). */
export function stalenessDaysForMode(mode?: string | null): number {
  return stalenessWindowDays(new Date(), mode);
}

/** Returns true when a source's content hasn't changed within the window that
 *  applies as of `now` for `mode` (dynasty gets the wider in-season window).
 *  `lastChangedAt` null means no signal — treat as not-stale so newly added /
 *  pre-backfill sources keep contributing. */
export function isSourceStale(
  lastChangedAt: Date | string | null | undefined,
  now: Date = new Date(),
  mode?: string | null,
): boolean {
  if (!lastChangedAt) return false;
  const t = typeof lastChangedAt === "string" ? new Date(lastChangedAt).getTime() : lastChangedAt.getTime();
  const cutoff = redraftListCutoff(now, mode);
  if (cutoff && t < cutoff.getTime()) return true;
  const windowMs = stalenessWindowDays(now, mode) * 24 * 60 * 60 * 1000;
  return now.getTime() - t > windowMs;
}

/**
 * Whether a source counts in `mode`'s consensus right now: active, published (not a draft), not held out of the
 * consensus, ranks that mode, and not stale. Every "N sources" a consensus page prints counts with this, so the
 * number Google reads matches the Sources line visitors see.
 *
 * A rostered-% feed never counts: the three ownership sources are listed under the redraft mode
 * and carry no change date, so they read as fresh redraft lists and showed in /rankings' Sources line and Pick Your
 * Sources. They rank nobody, so the consensus ranks never used them.
 */
export function inConsensus(
  s: { isActive?: boolean | null; isDraft?: boolean | null; excludeFromConsensus?: boolean | null; modesSupported?: string[] | null; lastChangedAt?: Date | string | null; scraperType?: string | null },
  mode: string,
  now: Date = new Date(),
): boolean {
  return !!s.isActive && !s.isDraft && !s.excludeFromConsensus && !isOwnershipFeed(s.scraperType) && (s.modesSupported ?? []).includes(mode) && !isSourceStale(s.lastChangedAt, now, mode);
}

/**
 * Whether a source's list votes on `mode`'s board right now: a list of that mode (inConsensus), or, on a redraft
 * position board, an overall redraft list the server marked as cut to the position (`cutForModes` on /api/sources).
 * This is the list a board's page credits.
 */
export function votesOnBoard(
  s: Parameters<typeof inConsensus>[0] & { cutForModes?: readonly string[] | null },
  mode: string,
  now: Date = new Date(),
): boolean {
  return inConsensus(s, mode, now) || ((s.cutForModes ?? []).includes(mode) && inConsensus(s, "season_long", now));
}

/** Stale across EVERY supported mode (a dynasty+redraft source with expired
 *  redraft entries but a live dynasty window is not flagged). */
export function isSourceStaleForModes(
  lastChangedAt: Date | string | null | undefined,
  modes?: string[] | null,
  now: Date = new Date(),
): boolean {
  if (!modes || modes.length === 0) return isSourceStale(lastChangedAt, now);
  return modes.every((m) => isSourceStale(lastChangedAt, now, m));
}

// ── Pick Your Sources: the freshness slider ──────────────────────────────────
// A Pro member narrows a consensus to the lists that changed in the last N days
// (a reader's request, Nov 20 2026). These are the slider's rules, kept here so
// the day count printed beside a source and the day count the slider cuts on
// are the same number.

const DAY_MS = 24 * 60 * 60 * 1000;

type DatedSource = { id: string; lastChangedAt?: Date | string | null };

/** Whole days since a source's list last changed, or null when it has no change date. */
export function sourceAgeDays(lastChangedAt: Date | string | null | undefined, now: Date = new Date()): number | null {
  if (!lastChangedAt) return null;
  const t = typeof lastChangedAt === "string" ? new Date(lastChangedAt).getTime() : lastChangedAt.getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((now.getTime() - t) / DAY_MS));
}

/**
 * The days the freshness slider runs between for these sources. The low end is the tightest window that still
 * leaves `minSources` lists, and the high end is the oldest dated list, where every source counts ("Any time").
 * Null when there is nothing to slide: too few dated sources, or all of them the same age.
 */
export function freshnessRange(sources: readonly DatedSource[], minSources: number, now: Date = new Date()): { minDays: number; maxDays: number } | null {
  const ages = sources
    .map((s) => sourceAgeDays(s.lastChangedAt, now))
    .filter((a): a is number => a != null)
    .sort((a, b) => a - b);
  if (minSources < 1 || ages.length < minSources) return null;
  const minDays = ages[minSources - 1];
  const maxDays = ages[ages.length - 1];
  return minDays < maxDays ? { minDays, maxDays } : null;
}

/**
 * What a freshness window of `days` selects. `days` is the window in force after it is held inside the slider's
 * range, and `ids` the sources whose list changed within it. At the top of the range every source counts, dated or
 * not, so both are null: the standard consensus. A source with no change date counts only there.
 */
export function freshnessSelection(sources: readonly DatedSource[], days: number, minSources: number, now: Date = new Date()): { days: number | null; ids: string[] | null } {
  const range = freshnessRange(sources, minSources, now);
  if (!range || !(days < range.maxDays)) return { days: null, ids: null };
  const held = Math.max(range.minDays, Math.floor(days));
  const ids = sources
    .filter((s) => {
      const age = sourceAgeDays(s.lastChangedAt, now);
      return age != null && age <= held;
    })
    .map((s) => s.id);
  return { days: held, ids };
}

/** The day counts offered as one-tap picks beside the Freshness slider. */
export const FRESHNESS_QUICK_PICK_DAYS = [30, 60, 90] as const;

/**
 * Each quick pick and whether it would do anything for these sources. A pick below the slider's range would leave
 * too few lists, and one at or past its top keeps every list, which is "Any time", so neither is offered.
 */
export function freshnessQuickPicks(sources: readonly DatedSource[], minSources: number, now: Date = new Date()): { days: number; usable: boolean }[] {
  const range = freshnessRange(sources, minSources, now);
  return FRESHNESS_QUICK_PICK_DAYS.map((days) => ({ days, usable: !!range && days >= range.minDays && days < range.maxDays }));
}
