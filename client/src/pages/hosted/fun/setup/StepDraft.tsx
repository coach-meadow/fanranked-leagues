/** The Draft step's editors: early rounds on their own clock, and the weekdays a slow draft's clock never runs. */
import { roundClockThroughMax } from "@shared/hosted/setup";
import { DAY_SHORT } from "@shared/hosted/etTime";
import { LIVE_CLOCK_MAX_MINUTES, PICK_CLOCK_MAX_HOURS } from "@shared/hosted/funDraftClock";
import { Field, Num, Toggle, ToggleChip } from "../Sheet";
import type { WizardState } from "./wizardState";
import type { StepPart } from "./stepParts";

const withDraft = (s: WizardState, patch: Partial<WizardState["draft"]>): Partial<WizardState> => ({ draft: { ...s.draft, ...patch } });

export const draftStep: StepPart<"draft"> = {
  editors: {
    roundClock: ({ s, set }) => {
      const d = s.draft;
      const live = d.key === "live_snake";
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><Toggle label="Clock by Round" help="clockByRound" hint="Early rounds get their own clock; the rest use the Pick Clock." checked={!!d.roundClock} onChange={(v) => set(withDraft(s, { roundClock: v ? { throughRound: Math.min(2, roundClockThroughMax(d.rounds)), clock: live ? 3 : 12 } : null }))} /></div>
          {d.roundClock && <>
            <Field label="Early Rounds Through" hint={`Rounds 1 to ${d.roundClock.throughRound}; round ${d.roundClock.throughRound + 1} on uses the main clock.`}><Num value={d.roundClock.throughRound} min={1} max={roundClockThroughMax(d.rounds)} onChange={(n) => set(withDraft(s, { roundClock: { ...d.roundClock!, throughRound: n } }))} /></Field>
            <Field label={live ? "Early Pick Clock (Minutes)" : "Early Pick Clock (Hours)"}><Num value={d.roundClock.clock} min={1} max={live ? LIVE_CLOCK_MAX_MINUTES : PICK_CLOCK_MAX_HOURS} onChange={(n) => set(withDraft(s, { roundClock: { ...d.roundClock!, clock: n } }))} /></Field>
          </>}
        </div>
      );
    },
    // An even grid (a phone wraps four and three, aligned), so Saturday never sits alone on a line of its own.
    daysOff: ({ s, set }) => {
      const off = s.draft.daysOff ?? [];
      return (
        <div className="grid max-w-[520px] grid-cols-4 gap-1.5 sm:grid-cols-7">
          {DAY_SHORT.map((label, i) => { const on = off.includes(i); return <ToggleChip key={label} on={on} onClick={() => set(withDraft(s, { daysOff: on ? off.filter((x) => x !== i) : [...off, i].sort() }))}>{label}</ToggleChip>; })}
        </div>
      );
    },
  },
};
