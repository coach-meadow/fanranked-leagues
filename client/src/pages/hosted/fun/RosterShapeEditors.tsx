/**
 * Commissioner editors for the roster shape extras (Fantrax parity, Sep 26
 * 2026): custom starting slots (settings.roster.customSlots) and custom
 * roster columns (settings.roster.columns). Both save with the rest of the
 * league settings; the values in the columns are edited on the team page.
 */
import { Plus, Trash2 } from "lucide-react";
import { ACTIVE_SLOTS, MAX_CUSTOM_SLOTS, MAX_PER_SLOT, CUSTOM_LABEL_MAX, type CustomSlot, type CustomSlotKey, type SlotKey } from "@shared/hosted/rosterSlots";
import { COLUMN_KINDS, COLUMN_KIND_LABELS, COLUMN_LABEL_MAX, COLUMN_VISIBILITY_LABELS, MAX_ROSTER_COLUMNS, nextColumnId, type RosterColumn } from "@shared/hosted/rosterColumns";
import { Field, Num, ToggleChip, inputCls } from "./Sheet";

const nextSlotKey = (list: readonly CustomSlot[]): CustomSlotKey => {
  for (let i = 1; i <= MAX_CUSTOM_SLOTS; i++) if (!list.some((c) => c.key === `X${i}`)) return `X${i}` as CustomSlotKey;
  return "X9";
};

/** Custom starting slots: a label, the positions that fit, and how many each team carries. `pad` is all of the wrapper's padding (League Settings passes py-3; the wizard's fold none). */
export function CustomSlotsEditor({ value, onChange, pad }: { value: CustomSlot[]; onChange: (v: CustomSlot[]) => void; pad: string }) {
  const set = (i: number, patch: Partial<CustomSlot>) => onChange(value.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const toggle = (i: number, pos: SlotKey) => {
    const has = value[i].eligible.includes(pos);
    set(i, { eligible: has ? value[i].eligible.filter((e) => e !== pos) : [...value[i].eligible, pos] });
  };
  return (
    <div className={`grid gap-3 ${pad}`}>
      {value.length === 0 && <div className="text-[12px] text-muted-foreground">No custom slots. Add one for a spot the built-in list does not cover, for example a corner outfield spot that takes LF or RF.</div>}
      {value.map((c, i) => (
        <div key={c.key} className="grid gap-2 rounded-md border border-border p-3">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Label" className="min-w-[160px] flex-1">
              <input value={c.label} maxLength={CUSTOM_LABEL_MAX} onChange={(e) => set(i, { label: e.target.value })} placeholder="Corner OF" className={inputCls} />
            </Field>
            <Field label="Count" className="w-24">
              <Num value={c.count} max={MAX_PER_SLOT} onChange={(n) => set(i, { count: n })} />
            </Field>
            <button type="button" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={c.label.trim() ? `Remove ${c.label}` : `Remove custom slot ${i + 1}`} className="flex h-10 w-10 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
          </div>
          {/* W014: an unnamed slot waits for its label; it is never saved under its internal key. */}
          {!c.label.trim() && <div className="text-[12px] text-destructive">Give this slot a label.</div>}
          <Field as="div" label="Eligible Positions">
            <div className="flex flex-wrap gap-1.5">
              {ACTIVE_SLOTS.map((pos) => <ToggleChip key={pos} on={c.eligible.includes(pos)} onClick={() => toggle(i, pos)}>{pos}</ToggleChip>)}
            </div>
            {c.eligible.length === 0 && <div className="mt-1 text-[12px] text-destructive">Pick at least one position.</div>}
          </Field>
        </div>
      ))}
      {value.length < MAX_CUSTOM_SLOTS && (
        <button type="button" onClick={() => onChange([...value, { key: nextSlotKey(value), label: "", eligible: [], count: 1 }])} className="flex h-10 w-fit items-center gap-1.5 rounded-md border border-border px-3 text-[13px] font-semibold"><Plus className="h-4 w-4" />Add a Custom Slot</button>
      )}
    </div>
  );
}

/** Custom roster columns: a label, the kind of value, who sees it, and whether managers edit it. */
export function RosterColumnsEditor({ value, onChange, pad }: { value: RosterColumn[]; onChange: (v: RosterColumn[]) => void; pad: string }) {
  const set = (i: number, patch: Partial<RosterColumn>) => onChange(value.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <div className={`grid gap-3 ${pad}`}>
      {value.length === 0 && <div className="text-[12px] text-muted-foreground">No custom columns. Add one to track notes, a contract detail or a date on every roster. Values follow the player when he changes teams.</div>}
      {value.map((c, i) => (
        <div key={c.id} className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-[1fr_130px_170px_auto]">
          <label className="grid gap-1 text-[11px] font-bold text-muted-foreground">
            Label
            <input value={c.label} maxLength={COLUMN_LABEL_MAX} onChange={(e) => set(i, { label: e.target.value })} placeholder="Notes" className={inputCls} />
          </label>
          <label className="grid gap-1 text-[11px] font-bold text-muted-foreground">
            Kind
            <select value={c.kind} onChange={(e) => set(i, { kind: e.target.value as RosterColumn["kind"] })} className={inputCls}>{COLUMN_KINDS.map((k) => <option key={k} value={k}>{COLUMN_KIND_LABELS[k]}</option>)}</select>
          </label>
          <label className="grid gap-1 text-[11px] font-bold text-muted-foreground">
            Shown To
            <select value={c.visibility} onChange={(e) => set(i, { visibility: e.target.value as RosterColumn["visibility"], managerEdit: e.target.value === "commissioner" ? false : c.managerEdit })} className={inputCls}>
              {(["league", "commissioner"] as const).map((v) => <option key={v} value={v}>{COLUMN_VISIBILITY_LABELS[v]}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`Remove ${c.label || c.id}`} className="flex h-10 w-10 items-center justify-center self-end rounded-md border border-border text-muted-foreground hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
          {c.visibility === "league" && (
            <label className="flex min-h-10 items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-sm sm:col-span-4">
              Managers can edit this column for players on their own roster
              <input type="checkbox" checked={c.managerEdit} onChange={(e) => set(i, { managerEdit: e.target.checked })} className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" />
            </label>
          )}
        </div>
      ))}
      {value.length < MAX_ROSTER_COLUMNS && (
        <button type="button" onClick={() => onChange([...value, { id: nextColumnId(value), label: "", kind: "text", visibility: "league", managerEdit: false }])} className="flex h-10 w-fit items-center gap-1.5 rounded-md border border-border px-3 text-[13px] font-semibold"><Plus className="h-4 w-4" />Add a Column</button>
      )}
    </div>
  );
}
