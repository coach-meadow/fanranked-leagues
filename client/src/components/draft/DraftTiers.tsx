import { useMemo } from "react";
import { Card } from "@/components/ui/card";
import {
  buildTierIndex, lastOfTierPlayers, overallRanks, runAlerts, runAlertText, tierEndings,
  type LastOfTier, type RunAlert, type TierEnding, type TierIndex, type TieredPlayer,
} from "@shared/mockDraft/tiers";
import { draftSport } from "@shared/mockDraft/types";
import type { DraftState } from "@shared/mockDraft/types";
import { roomTierView } from "@shared/mockDraft/roomTiers";

/**
 * Mock Draft v2 item 3, room pieces: tier bands, tier border colors, run
 * alert chips, "Last T2 WR" chips and the on-clock "Tier ending" card. All
 * presentation; the numbers come from shared/mockDraft/tiers.ts. Kept out
 * of MockDraftRoom.tsx so the room only wires them in.
 */

// ---------------------------------------------------------------------------
// Tier colors: one hue per tier, cycling after eight. Used as a left border
// on board cells and as the band's rule so a run of one tier reads at a
// glance after the fact.

const TIER_BORDER = [
  "border-l-emerald-500",
  "border-l-sky-500",
  "border-l-violet-500",
  "border-l-amber-500",
  "border-l-rose-500",
  "border-l-teal-500",
  "border-l-orange-500",
  "border-l-slate-400",
];

const TIER_TEXT = [
  "text-emerald-600 dark:text-emerald-400",
  "text-sky-600 dark:text-sky-400",
  "text-violet-600 dark:text-violet-400",
  "text-amber-600 dark:text-amber-400",
  "text-rose-600 dark:text-rose-400",
  "text-teal-600 dark:text-teal-400",
  "text-orange-600 dark:text-orange-400",
  "text-slate-500 dark:text-slate-400",
];

const TIER_RULE = [
  "bg-emerald-500/40",
  "bg-sky-500/40",
  "bg-violet-500/40",
  "bg-amber-500/40",
  "bg-rose-500/40",
  "bg-teal-500/40",
  "bg-orange-500/40",
  "bg-slate-400/40",
];

/** Left-border class for a board cell (empty string when untiered). */
export function tierBorderClass(tier: number | null | undefined): string {
  if (tier == null) return "";
  return `border-l-[3px] ${TIER_BORDER[(tier - 1) % TIER_BORDER.length]}`;
}

export function tierTextClass(tier: number): string {
  return TIER_TEXT[(tier - 1) % TIER_TEXT.length];
}

export function tierRuleClass(tier: number): string {
  return TIER_RULE[(tier - 1) % TIER_RULE.length];
}

// ---------------------------------------------------------------------------
// Hooks the room uses

export interface RoomTiers {
  /** Position tiers for every player (memoized on the pool). */
  index: TierIndex;
  /** The players list in tier order for the current chip, with tier numbers. */
  list: TieredPlayer[];
  /** playerIds that are the last one left in their position tier. */
  lastOfTierIds: Set<string>;
  /** Tiers about to close / just closed since your last pick. */
  endings: TierEnding[];
  /** Positional runs in the recent picks. */
  runs: RunAlert[];
  /** playerId -> overall rank on the room's board, drafted players counted (tiers.ts overallRanks). */
  overallRank: Map<string, number>;
  lastOf: (playerId: string) => LastOfTier | null;
}

/**
 * Everything the room needs from the tier engine, memoized so a re-render
 * that changes nothing costs nothing. `position` is the chip ("ALL" or a
 * position); baseball chips use any-eligibility so a 2B/SS keeps showing
 * under both chips, the way the filter always has.
 */
export function useRoomTiers(state: DraftState, position: string): RoomTiers {
  const sport = draftSport(state.config);
  // Tiers depend on the pool alone; availability and picks are re-read from
  // the state slices that actually change, so the deps are deliberate.
  /* eslint-disable react-hooks/exhaustive-deps */
  const index = useMemo(() => buildTierIndex(state), [state.pool]);
  const overallRank = useMemo(() => overallRanks(state), [state.pool]);
  const list = useMemo(() => roomTierView(state, position, sport), [state.pool, state.available, position, sport]);
  const lastPlayers = useMemo(() => lastOfTierPlayers(state, index), [state.available, index]);
  const lastOfTierIds = useMemo(() => new Set(lastPlayers.keys()), [lastPlayers]);
  const endings = useMemo(() => tierEndings(state, { index }), [state.picks, index]);
  const runs = useMemo(() => runAlerts(state), [state.picks]);
  /* eslint-enable react-hooks/exhaustive-deps */
  const lastOf = (playerId: string) => lastPlayers.get(playerId) ?? null;
  return { index, list, lastOfTierIds, endings, runs, lastOf, overallRank };
}

// ---------------------------------------------------------------------------
// Pieces

/** Band row between tiers in the players table: rule + "Tier N". */
export function TierBandRow({ tier, colSpan }: { tier: number; colSpan: number }) {
  return (
    <tr data-testid={`tier-band-${tier}`}>
      <td colSpan={colSpan} className="px-2 pb-0.5 pt-1.5">
        <div className="flex items-center gap-2">
          <span className={`text-[9px] font-bold ${tierTextClass(tier)}`}>Tier {tier}</span>
          <span className={`h-px flex-1 ${tierRuleClass(tier)}`} />
        </div>
      </td>
    </tr>
  );
}

/** Command Center tier line: "Tier 4 · 4 Left" in Title Case
 *  over a colored rule, no small-caps.
 */
/** `stickyClass` pins the line under a pinned table header (the fixed-height room). */
export function TierLineRow({ tier, left, colSpan, stickyClass }: { tier: number; left: number; colSpan: number; stickyClass?: string }) {
  return (
    <tr data-testid={`tier-line-${tier}`}>
      <td colSpan={colSpan} className={stickyClass ? `px-1.5 pb-0.5 pt-1.5 ${stickyClass}` : "px-1.5 pb-0.5 pt-1.5"}>
        <div className="flex items-center gap-2 text-[11px] font-bold">
          <span className={tierTextClass(tier)}>Tier {tier}</span>
          <span className="font-medium text-muted-foreground">{left} Left</span>
          <span className={`h-0.5 flex-1 rounded-sm ${tierRuleClass(tier)}`} />
        </div>
      </td>
    </tr>
  );
}

/** "Last T2 WR" chip: shown on the human's turn beside the player. */
export function LastOfTierChip({ flag }: { flag: LastOfTier }) {
  return (
    <span
      className={`inline-flex items-center rounded border border-border px-1 text-[9px] font-bold ${tierTextClass(flag.tier)}`}
      title={`Last player left in ${flag.position} tier ${flag.tier}`}
      data-testid={`chip-last-of-tier-${flag.position}-${flag.tier}`}
    >
      Last T{flag.tier} {flag.position}
    </span>
  );
}

/** Run alert chip: "RB run: 5 of the last 6 picks" / "QB run started at 3.04". */
export function RunChip({ state, alert, compact = false }: { state: DraftState; alert: RunAlert; compact?: boolean }) {
  const text = runAlertText(state, alert);
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded bg-warning/15 font-bold text-warning ${
        compact ? "px-1.5 py-px text-[10px]" : "px-2 py-0.5 text-[11px]"
      }`}
      title={text}
      data-testid={`chip-run-${alert.position}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-warning" />
      {text}
    </span>
  );
}

/** Row of run chips for the ticker; renders nothing when the room is calm. */
export function RunAlertStrip({ state, runs }: { state: DraftState; runs: RunAlert[] }) {
  if (runs.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1 px-1 pt-1" data-testid="run-alert-strip">
      {runs.map((a) => <RunChip key={a.position} state={state} alert={a} compact />)}
    </div>
  );
}

/** "WR T2 (1 left), TE T1 (0 left)" */
export function tierEndingText(endings: TierEnding[]): string {
  return endings.map((e) => `${e.position} T${e.tier} (${e.left} left)`).join(", ");
}

/**
 * On-clock card: what the board is doing while you decide. Tier endings
 * first (the actionable line), then any run alerts. Renders nothing when
 * there is nothing to say.
 */
export function OnClockTierCard({ state, endings, runs }: { state: DraftState; endings: TierEnding[]; runs: RunAlert[] }) {
  if (endings.length === 0 && runs.length === 0) return null;
  return (
    <Card className="p-3" data-testid="on-clock-tier-card">
      <h2 className="mb-1 text-[13px] font-bold">While you decide</h2>
      {endings.length > 0 && (
        <p className="text-[12px]" data-testid="tier-ending-line">
          <span className="font-semibold">Tier ending:</span>{" "}
          {endings.map((e, i) => (
            <span key={`${e.position}-${e.tier}`}>
              {i > 0 && ", "}
              <span className={`font-semibold ${tierTextClass(e.tier)}`}>{e.position} T{e.tier}</span>
              <span className="text-muted-foreground"> ({e.left} left)</span>
            </span>
          ))}
        </p>
      )}
      {runs.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {runs.map((a) => <RunChip key={a.position} state={state} alert={a} />)}
        </div>
      )}
    </Card>
  );
}
