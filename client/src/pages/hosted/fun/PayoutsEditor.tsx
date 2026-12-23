/**
 * Payouts by place: a row for each place the pot pays, any place the league has, and in a league whose
 * places pay the final finish a Regular Season row (the choices say which). The setup wizard's
 * Money step and League Settings > Money both use it; the rows, labels, choices and total come from
 * shared/hosted/payouts.ts. It edits a list and prints shared strings; it computes no money. Callers pass the rows
 * already filtered with offeredPayouts, so it shows exactly what is saved.
 */
import { SmallButton } from "./AppShell";
import { Num, Select } from "./Sheet";
import { FIELD_HINT } from "./settingsRows";
import { PAYOUT_PCT_MAX, payoutKey, payoutLabel, payoutTotalLine, type PayoutChoice, type PayoutRule } from "@shared/hosted/payouts";

export function PayoutsEditor({ value, choices, note, onChange }: { value: PayoutRule[]; choices: PayoutChoice[]; note?: string | null; onChange: (next: PayoutRule[]) => void }) {
  const used = new Set(value.map(payoutKey));
  const unused = choices.filter((c) => !used.has(c.key));
  const replace = (i: number, row: PayoutRule) => onChange(value.map((r, j) => (j === i ? row : r)));
  return (
    <div className="grid gap-2">
      {value.length === 0 && <div className={FIELD_HINT}>No payouts yet. Add a row for each place the pot pays.</div>}
      {value.map((r, i) => {
        const key = payoutKey(r);
        return (
          <div key={key} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2">
            {/* The row's own place, plus every place no other row uses. */}
            <Select aria-label="Payout Place" value={key} onChange={(k) => { const c = choices.find((x) => x.key === k); if (c) replace(i, { ...c.rule, pct: r.pct }); }}>
              {choices.filter((c) => c.key === key || !used.has(c.key)).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </Select>
            <Num aria-label={`${payoutLabel(r)} Percent`} value={r.pct} min={0} max={PAYOUT_PCT_MAX} suf="%" className="w-24" onChange={(pct) => replace(i, { ...r, pct })} />
            <SmallButton variant="ghost" size="xs" onClick={() => onChange(value.filter((_, j) => j !== i))}>Remove<span className="sr-only"> {payoutLabel(r)}</span></SmallButton>
          </div>
        );
      })}
      {(value.length > 0 || unused.length > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {value.length > 0 && <span className={FIELD_HINT}>{payoutTotalLine(value)}</span>}
          {unused.length > 0 && <SmallButton variant="outline" onClick={() => onChange([...value, { ...unused[0].rule, pct: 0 }])}>Add Payout</SmallButton>}
        </div>
      )}
      {note && <div className={FIELD_HINT}>{note}</div>}
    </div>
  );
}
