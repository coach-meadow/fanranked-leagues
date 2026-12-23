/** The Free Agents step's editors: the days the claims run (one control, the seven day chips only for a custom pattern), the add limits and Extra FAAB by Finish's places. */
import { useState } from "react";
import { DAY_SHORT } from "@shared/hosted/etTime";
import { resolveWaiverSettings } from "@shared/hosted/waivers";
import { Select, ToggleChip } from "../Sheet";
import { RUN_DAY_PRESETS, presetFor, daysFor } from "../waiverPresets";
import { waiversOf, withAdvancedWaivers, wizardFaabByFinish } from "./wizardState";
import { FinishPlacesGrid } from "../FaabByFinishEditor";
import { rulesEditor } from "./StepRosters";
import type { EditorProps, StepPart } from "./stepParts";

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

function RunDays({ s, set }: EditorProps) {
  const w = resolveWaiverSettings({ waivers: waiversOf(s) }, "dynasty");
  const [custom, setCustom] = useState(false);
  const preset = custom ? "custom" : presetFor(w.runDays);
  const write = (runDays: number[]) => set(withAdvancedWaivers(s, { ...w, runDays }));
  const pickPreset = (k: string) => { const days = daysFor(k); if (!days) { setCustom(true); return; } setCustom(false); write(days); };
  // An empty list means every day, so the first click on a day takes that one day out rather than leaving only it.
  const toggleDay = (day: number) => {
    const cur = w.runDays.length === 0 ? ALL_DAYS : w.runDays;
    const next = cur.includes(day) ? cur.filter((x) => x !== day) : [...cur, day].sort();
    write(next.length === 7 ? [] : next);
  };
  return (
    <div className="max-w-[360px]">
      <Select value={preset} onChange={pickPreset} aria-label="Run days">{RUN_DAY_PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</Select>
      {preset === "custom" && <div className="mt-2 flex flex-wrap gap-1.5">
        {DAY_SHORT.map((label, day) => { const on = w.runDays.length === 0 || w.runDays.includes(day); return <ToggleChip key={day} on={on} onClick={() => toggleDay(day)}>{label}</ToggleChip>; })}
      </div>}
    </div>
  );
}

/** Extra FAAB by Finish's Set Each Place: an amount for every place, 1st to last. */
function ByFinishPlaces({ s, set }: EditorProps) {
  const b = wizardFaabByFinish(s);
  return <FinishPlacesGrid places={b.places} teamCount={s.teamCount} onChange={(places) => set({ adv: { ...(s.adv ?? {}), faabByFinish: { ...b, places } } })} />;
}

export const freeAgentsStep: StepPart<"freeagents"> = {
  editors: { runDays: (p) => <RunDays {...p} />, "rules:limits": rulesEditor("limits"), byFinishPlaces: (p) => <ByFinishPlaces {...p} /> },
};
