/**
 * Extra FAAB by Finish: the way the bonus is given, its amounts, and which finish sets it, with the whole
 * scale as one line under the choice. The rule and its words are shared/hosted/faabByFinish.ts; League Settings shows
 * this editor in Waivers and Free Agents, and the setup wizard's Free Agents step opens its places grid.
 */
import { Field, Num, Select } from "./Sheet";
import {
  FAAB_BY_FINISH_DEFAULTS, FAAB_BY_FINISH_METHODS, FAAB_BY_FINISH_METHOD_LABELS, FINISH_BASES, FINISH_BASIS_LABELS, FINISH_PCT_MAX, faabByFinishPreview,
  type FaabByFinish, type FaabByFinishMethod, type FinishBasis,
} from "@shared/hosted/faabByFinish";
import { FAAB_BUDGET_MAX } from "@shared/hosted/waivers";
import { ordinal } from "@shared/hosted/ordinal";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";

/** Every place's amount, 1st through last, in one box each (Set Each Place). */
export function FinishPlacesGrid({ places, teamCount, onChange }: { places: readonly number[]; teamCount: number; onChange: (places: number[]) => void }) {
  const n = Math.max(1, teamCount);
  const set = (i: number, amount: number) => onChange(Array.from({ length: n }, (_, j) => (j === i ? amount : places[j] ?? 0)));
  return (
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
      {Array.from({ length: n }, (_, i) => (
        <label key={i} className="grid gap-1 text-[12px] text-muted-foreground">
          <span>{ordinal(i + 1)}</span>
          <Num value={places[i] ?? 0} max={FAAB_BUDGET_MAX} pre="$" onChange={(v) => set(i, v)} aria-label={`${ordinal(i + 1)} place`} />
        </label>
      ))}
    </div>
  );
}

export function FaabByFinishEditor({ value, budget, teamCount, onChange }: { value: FaabByFinish; budget: number; teamCount: number; onChange: (v: FaabByFinish) => void }) {
  const d = FAAB_BY_FINISH_DEFAULTS;
  const set = (patch: Partial<FaabByFinish>) => onChange({ ...value, ...patch });
  const m = value.method;
  const preview = faabByFinishPreview(value, teamCount, budget);
  const places = Array.from({ length: Math.max(1, teamCount) }, (_, i) => i + 1);
  return (
    <>
      <Field label={SETTINGS_HELP.faabByFinish.label} help="faabByFinish" changed={m !== d.method} hint={preview ?? "Every team starts the next season with the same FAAB budget."}>
        <Select value={m} onChange={(v) => set({ method: v as FaabByFinishMethod })}>{FAAB_BY_FINISH_METHODS.map((k) => <option key={k} value={k}>{FAAB_BY_FINISH_METHOD_LABELS[k]}</option>)}</Select>
      </Field>
      {(m === "same" || m === "step" || m === "percent") && (
        <Field label={SETTINGS_HELP.faabByFinishFrom.label} help="faabByFinishFrom" changed={value.fromPlace !== d.fromPlace} hint="This place and every place below it get extra.">
          <Select value={String(value.fromPlace)} onChange={(v) => set({ fromPlace: Number(v) })}>{places.map((p) => <option key={p} value={String(p)}>{ordinal(p)}</option>)}</Select>
        </Field>
      )}
      {m === "same" && <Field label={SETTINGS_HELP.faabByFinishAmount.label} help="faabByFinishAmount" changed={value.amount !== d.amount}><Num value={value.amount} max={FAAB_BUDGET_MAX} pre="$" onChange={(n) => set({ amount: n })} /></Field>}
      {m === "step" && <Field label={SETTINGS_HELP.faabByFinishStart.label} help="faabByFinishStart" changed={value.start !== d.start}><Num value={value.start} max={FAAB_BUDGET_MAX} pre="$" onChange={(n) => set({ start: n })} /></Field>}
      {m === "step" && <Field label={SETTINGS_HELP.faabByFinishStep.label} help="faabByFinishStep" changed={value.step !== d.step}><Num value={value.step} max={FAAB_BUDGET_MAX} pre="$" onChange={(n) => set({ step: n })} /></Field>}
      {m === "percent" && <Field label={SETTINGS_HELP.faabByFinishStartPct.label} help="faabByFinishStartPct" changed={value.startPct !== d.startPct}><Num value={value.startPct} max={FINISH_PCT_MAX} suf="%" onChange={(n) => set({ startPct: n })} /></Field>}
      {m === "percent" && <Field label={SETTINGS_HELP.faabByFinishStepPct.label} help="faabByFinishStepPct" changed={value.stepPct !== d.stepPct}><Num value={value.stepPct} max={FINISH_PCT_MAX} suf="%" onChange={(n) => set({ stepPct: n })} /></Field>}
      {m === "each" && <Field as="div" label={SETTINGS_HELP.faabByFinishPlaces.label} help="faabByFinishPlaces" changed={value.places.some((x) => x > 0)} hint="Leave a place at $0 for no extra."><FinishPlacesGrid places={value.places} teamCount={teamCount} onChange={(p) => set({ places: p })} /></Field>}
      {m !== "off" && (
        <Field label={SETTINGS_HELP.faabByFinishBasis.label} help="faabByFinishBasis" changed={value.finish !== d.finish} hint={value.finish === "final" ? "The playoffs set the top places; the teams that missed come after them. With no final finish, the regular-season standings decide." : "The regular-season standings decide, whatever the playoffs did."}>
          <Select value={value.finish} onChange={(v) => set({ finish: v as FinishBasis })}>{FINISH_BASES.map((k) => <option key={k} value={k}>{FINISH_BASIS_LABELS[k]}</option>)}</Select>
        </Field>
      )}
    </>
  );
}
