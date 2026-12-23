/**
 * One row per setting: the step's table, "More <Step> Settings |
 * Your League". A row is the setting's name, the league's answer in words and one action: Change opens the row in
 * place (a list of choices, a number, a date or a time), Why says what an answer follows from, Open draws the
 * setting's full editor inside the row. One row is open at a time. The step's big choice draws as cards over the table
 * (RowCards). Both read the rows setupRows.ts builds; nothing here knows a league rule.
 */
import { useState, type ReactNode } from "react";
import { isoToZonedLocal, zonedLocalToIso, ET_ZONE } from "@shared/hosted/etTime";
import { PickCard, PickCards } from "../PickCard";
import { AskFirst } from "../AskFirst";
import { BigButton, SmallButton } from "../AppShell";
import { GroupLabel, Num, Select, inputCls } from "../Sheet";
import { InfoTip } from "../InfoTip";
import { ROW_BODY, RowChoice, RowShell, RowTableFrame } from "../RowShell";
import type { SetupRow } from "./setupRows";
import type { StepKey, WizardState } from "./wizardState";

/** Writes a row's change: the patch, and the row it came from, so Last Change can say whose it was. */
export type RowAct = (patch: Partial<WizardState>, row: SetupRow) => void;
/** Goes to a step, and to a row of it: a row's link to where the answer it follows from is picked. */
export type RowGo = (step: StepKey, row?: string) => void;

/** The action a closed row offers, by how it is changed. */
export const ACTION: Record<SetupRow["kind"], string> = { card: "Change", choice: "Change", number: "Change", text: "Change", date: "Change", datetime: "Change", time: "Change", info: "Why", editor: "Open" };
/** More choices than this draw as one select, not a list of buttons (the 61 team counts, the draft's rounds). */
const LIST_MAX = 7;

/** A pick that may ask first (a format change over changed categories): the question takes the place of the hint until it is answered. */
export function usePick(row: SetupRow, act: RowAct) {
  const [asking, setAsking] = useState<{ value: string; question: string } | null>(null);
  const pick = (value: string) => {
    const question = row.ask?.(value) ?? null;
    if (question) setAsking({ value, question });
    else { setAsking(null); if (row.set) act(row.set(value), row); }
  };
  const confirm = () => { if (asking && row.set) act(row.set(asking.value), row); setAsking(null); };
  return { asking, pick, confirm, cancel: () => setAsking(null) };
}

/** The step's big choice: one group of cards, named by the row. A choice that does not fit the league as answered so far is turned off and says why. */
export function RowCards({ row, act, compact, ring }: { row: SetupRow; act: RowAct; compact: boolean; ring: boolean }) {
  const p = usePick(row, act);
  return (
    <div id={`setup-row-${row.key}`} data-setting-row className={`-m-2 scroll-mt-24 rounded-lg p-2 transition-shadow duration-300 ${ring ? "bg-primary/5 ring-2 ring-primary" : ""}`}>
      <GroupLabel label={row.label} help={row.help} />
      <PickCards label={row.label} cols={row.cols ?? 2}>
        {(row.options ?? []).map((o) => <PickCard key={o.value} on={row.current === o.value} title={o.label} tag={o.tag} desc={o.off ?? o.desc ?? ""} note={o.off ? undefined : o.note} status={o.off ? undefined : o.status} disabled={!!o.off} onClick={() => p.pick(o.value)} />)}
      </PickCards>
      {p.asking && <div className="mt-2"><AskFirst question={p.asking.question} yes="Yes, change it" onYes={p.confirm} onNo={p.cancel} Button={compact ? BigButton : SmallButton} pair={compact} /></div>}
      {row.hint && <div className="mt-1.5 text-[12px] text-muted-foreground">{row.hint}</div>}
      {row.readMore && (
        <div className="mt-3 rounded-[9px] border border-border bg-card p-3 text-[13px] leading-relaxed">
          <div>{row.readMore.text}</div>
          <a href={row.readMore.href} target="_blank" rel="noopener" className="mt-1 inline-block font-bold text-primary hover:underline">{row.readMore.label}</a>
        </div>
      )}
    </div>
  );
}

/** What an open row draws for its kind; `editor` rows draw the editor the step hands in. */
export function RowBody({ row, act, compact, editor, go }: { row: SetupRow; act: RowAct; compact: boolean; editor: (row: SetupRow) => ReactNode; go?: RowGo }) {
  const p = usePick(row, act);
  const write = (value: unknown) => { if (row.set) act(row.set(value), row); };
  let control: ReactNode = null;
  if (row.kind === "choice") {
    const options = row.options ?? [];
    control = options.length > LIST_MAX
      ? <Select aria-label={row.label} value={row.current ?? ""} onChange={p.pick} className="max-w-[320px]">{options.map((o) => <option key={o.value} value={o.value} disabled={!!o.off}>{o.label}</option>)}</Select>
      : <div role="radiogroup" aria-label={row.label} className="grid max-w-[520px] gap-1.5">{options.map((o) => <RowChoice key={o.value} label={o.label} desc={o.desc} off={o.off} on={row.current === o.value} onPick={() => p.pick(o.value)} />)}</div>;
  } else if (row.kind === "number" && row.num) {
    const n = row.num;
    const step = n.step ?? 1;
    const move = (by: number) => write(Math.max(n.min, Math.min(n.max, (n.value ?? n.min) + by)));
    const stepBtn = "h-10 w-11 shrink-0 bg-card text-[18px] font-semibold disabled:opacity-40";
    control = (
      <div className="flex max-w-[280px] items-stretch overflow-hidden rounded-md border border-border">
        <button type="button" aria-label={`Lower ${row.label}`} className={stepBtn} disabled={n.value != null && n.value <= n.min} onClick={() => move(-step)}>−</button>
        <Num aria-label={row.label} value={n.value} min={n.min} max={n.max} decimals={n.decimals} nullable={n.nullable as false | undefined} placeholder={n.placeholder} pre={n.pre} suf={n.suf}
          className="h-10 w-full min-w-0 border-x border-border bg-background px-2 text-center text-sm font-semibold tabular-nums" onChange={write} />
        <button type="button" aria-label={`Raise ${row.label}`} className={stepBtn} disabled={n.value != null && n.value >= n.max} onClick={() => move(step)}>+</button>
      </div>
    );
  } else if (row.kind === "text" && row.input) {
    control = <input type={row.input.url ? "url" : "text"} inputMode={row.input.url ? "url" : undefined} aria-label={row.label} value={row.input.value} maxLength={row.input.maxLength} placeholder={row.input.placeholder} onChange={(e) => write(e.target.value)} className={`${inputCls} max-w-[420px]`} />;
  } else if (row.kind === "date" && row.input) {
    control = <input type="date" aria-label={row.label} value={row.input.value} min={row.input.min} max={row.input.max} onChange={(e) => write(e.target.value)} className={`${inputCls} max-w-[220px]`} />;
  } else if (row.kind === "time" && row.input) {
    control = <input type="time" aria-label={row.label} value={row.input.value} onChange={(e) => write(e.target.value)} className={`${inputCls} max-w-[160px]`} />;
  } else if (row.kind === "datetime" && row.input) {
    const zone = row.input.zone ?? ET_ZONE;
    control = (
      <div className="flex flex-wrap items-center gap-2">
        <input type="datetime-local" aria-label={row.label} value={isoToZonedLocal(row.input.value || null, zone)} onChange={(e) => write(e.target.value ? zonedLocalToIso(e.target.value, zone) : null)} className={`${inputCls} max-w-[280px]`} />
        {row.input.value && <button type="button" onClick={() => write(null)} className="min-h-11 text-[12.5px] font-bold text-primary md:min-h-0">Clear the Start Time</button>}
      </div>
    );
  } else if (row.kind === "editor") {
    control = <div className="min-w-0">{editor(row)}</div>;
  }
  return (
    <div className={ROW_BODY}>
      {row.kind === "info" && <div className="text-[13px] text-muted-foreground">{row.why}</div>}
      {row.link && go && <div><button type="button" onClick={() => go(row.link!.step, row.link!.row)} className="min-h-11 text-[12.5px] font-bold text-primary md:min-h-0">{row.link.label}</button></div>}
      {/* The settings an editor holds are easier to change on a wide screen (W090); said once, on a phone, where the editor opens. */}
      {compact && row.kind === "editor" && <div className="rounded-md bg-card px-3 py-2 text-[12px] text-muted-foreground">These settings are easier on a computer. The standard answers work well on a phone.</div>}
      {control}
      {p.asking && <AskFirst question={p.asking.question} yes="Yes, change it" onYes={p.confirm} onNo={p.cancel} Button={compact ? BigButton : SmallButton} pair={compact} />}
      {row.hint && <div className="text-[12.5px] text-muted-foreground">{row.hint}</div>}
      {row.help && row.kind !== "editor" && <div className="text-[12.5px] text-muted-foreground" data-setting-label="">What is {row.label}<InfoTip k={row.help} /></div>}
    </div>
  );
}

/**
 * The table. `openKey` is the one open row; `changed` the rows that differ from FanRanked Standard (their answer is
 * bold); `ringKey` the row someone was just taken to (from the sheet, the Ask box or a Fix It link), outlined a moment.
 */
export function RowTable({ head, rows, openKey, onToggle, changed, ringKey, act, compact, editor, go }: {
  head: string; rows: SetupRow[]; openKey: string | null; onToggle: (key: string) => void; changed: ReadonlySet<string>; ringKey: string | null; act: RowAct; compact: boolean; editor: (row: SetupRow) => ReactNode; /** Where a row's link goes. */ go?: RowGo;
}) {
  if (!rows.length) return null;
  return (
    <RowTableFrame head={head}>
      {rows.map((row) => {
        const open = openKey === row.key;
        return (
          <RowShell key={row.key} id={`setup-row-${row.key}`} label={row.label} value={row.value} bold={changed.has(row.key)} action={ACTION[row.kind]} open={open} onToggle={() => onToggle(row.key)} ring={ringKey === row.key}>
            <RowBody row={row} act={act} compact={compact} editor={editor} go={go} />
          </RowShell>
        );
      })}
    </RowTableFrame>
  );
}
