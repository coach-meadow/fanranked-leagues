/**
 * The Rosters step: the roster's shape at a glance, and the editors its Open rows draw. Hitting
 * Spots, Pitching Spots and Bench and Reserve Spots all open the one spot grid; Custom Spots, the Player Pool and each
 * part of the roster rules open the editors League Settings uses. The Lineups and Free Agents steps open the same rule
 * editor on their own parts (rulesEditor).
 */
import { slotColumnTotals, slotName, slotCountName, SLOT_HELP } from "@shared/hosted/setup";
import { slotCountMax } from "@shared/hosted/settingsValidation";
import { autoSetLineupOffered } from "@shared/hosted/bestBallLeague";
import type { LeagueRules } from "@shared/hosted/rules";
import { ColumnHead } from "../SettingsGroups";
import { Num } from "../Sheet";
import { InfoTipButton, InfoTipText, useInfoTip } from "../InfoTip";
import { CustomSlotsEditor } from "../RosterShapeEditors";
import { PoolPicker } from "../PoolPicker";
import { LockDaysPicker, RulesEditor, type RulesPart } from "../RulesEditor";
import { isDraftAndHold, rosterRuleParts, rulesOf, sentPeriod, wizardCustomSlots, wizardPeriod, wizardSlotColumns, type WizardState } from "./wizardState";
import type { EditorProps, StepPart } from "./stepParts";

/** One spot count; bench and reserve spots carry an info tip saying who fits them. */
function SlotCountRow({ slot, value, onChange }: { slot: string; value: number; onChange: (n: number) => void }) {
  const help = SLOT_HELP[slot];
  const tip = useInfoTip();
  return (
    <div className="rounded-md border border-border bg-background px-2.5 py-1 text-[13px]">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <span className="min-w-0"><span className="font-bold">{slot}</span> <span className="text-[12px] text-muted-foreground">{slotName(slot)}</span>{help && <InfoTipButton k={help} open={tip.open} onToggle={tip.toggle} controls={tip.id} />}</span>
        <Num value={value} max={slotCountMax(slot)} aria-label={slotCountName(slot)} className="h-7 w-14 shrink-0 rounded border border-border bg-background px-1.5 text-right tabular-nums" onChange={onChange} />
      </div>
      {help && tip.open && <div className="pb-1"><InfoTipText k={help} id={tip.id} /></div>}
    </div>
  );
}

/** A best ball roster has no IL or minors spots (W082), so its reserve column is the bench alone. */
const reservesLabel = (s: WizardState) => (isDraftAndHold(s) ? "Bench" : "Bench and Reserve Spots");

/** The spot grid: spots run down the page, hitters in one column and pitchers in the other. A count changed by hand makes the roster custom. */
function SpotGrid({ s, set }: EditorProps) {
  const totals = slotColumnTotals(s.slots, wizardCustomSlots(s));
  const cols = wizardSlotColumns(s);
  const row = (k: string) => <SlotCountRow key={k} slot={k} value={s.slots[k] ?? 0} onChange={(n) => set({ rosterPreset: "custom", slots: { ...s.slots, [k]: n } })} />;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="grid content-start gap-1.5"><ColumnHead>Hitters ({totals.hitters})</ColumnHead>{cols.hitters.map(row)}</div>
      <div className="grid content-start gap-1.5">
        <ColumnHead>Pitchers ({totals.pitchers})</ColumnHead>{cols.pitchers.map(row)}
        <ColumnHead className="mt-3">{reservesLabel(s)} ({totals.reserves})</ColumnHead>{cols.reserves.map(row)}
      </div>
    </div>
  );
}

/** One part of the rules editor, as its row's editor: the parts and fields the league type has, less the fields with a row of their own. */
export const rulesEditor = (part: RulesPart) => ({ s, set }: EditorProps) => (
  <RulesEditor part={part} value={rulesOf(s) as Partial<LeagueRules>} previewSeason={s.seasonYear} format={s.scoring.format} guillotine={s.leagueType === "guillotine"} bestBall={autoSetLineupOffered(s.scoring.format, isDraftAndHold(s))} slots={s.slots} period={sentPeriod(s)}
    omit={rosterRuleParts(s).omit} onChange={(rules) => set({ adv: { ...(s.adv ?? {}), rules } })} />
);

export const rostersStep: StepPart<"rosters"> = {
  top: ({ s }) => {
    const totals = slotColumnTotals(s.slots, wizardCustomSlots(s));
    return (
      <div className="grid grid-cols-3 gap-2" aria-live="polite">
        {([["Hitters", totals.hitters], ["Pitchers", totals.pitchers], [reservesLabel(s), totals.reserves]] as const).map(([label, n]) => (
          <div key={label} className="rounded-md border border-border px-3 py-2">
            <div className="text-[22px] font-bold leading-none tabular-nums">{n}</div>
            <div className="mt-1 text-[12px] text-muted-foreground">{label}</div>
          </div>
        ))}
      </div>
    );
  },
  editors: {
    spots: (p) => <SpotGrid {...p} />,
    customSpots: ({ s, set }) => <CustomSlotsEditor value={s.adv?.customSlots ?? []} onChange={(customSlots) => set({ adv: { ...(s.adv ?? {}), customSlots } })} pad="" />,
    pool: ({ s, set }) => <PoolPicker value={s.pool ?? { mode: "all", teams: [] }} onChange={(pool) => set({ pool })} />,
    "rules:eligibility": rulesEditor("eligibility"),
    "rules:rookies": rulesEditor("rookies"),
    "rules:il": rulesEditor("il"),
    "rules:minors": rulesEditor("minors"),
    "rules:offseason": rulesEditor("offseason"),
  },
};

/** Lineups: the lineup rules (who sees a lineup before it locks, Auto-Set Best Lineup, lock times by day and the scoring caps). */
export const lineupsStep: StepPart<"lineups"> = {
  editors: {
    // Extra Lock Days: the days a weekly lineup locks on beside the week's start.
    lockDays: ({ s, set }) => <LockDaysPicker start={wizardPeriod(s).startDay} value={s.lockDays ?? []} onChange={(days) => set({ lockDays: days.length ? days : undefined })} />,
    "rules:lineups": rulesEditor("lineups"),
  },
};
