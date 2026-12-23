/**
 * Setting rows. Inside <SettingRows>, every Field
 * and Toggle from Sheet.tsx draws as one row: the Title Case label with its
 * InfoTip button, one line of help, then the control. Wide screens give the
 * help its own column; narrower ones stack it under the label. A dot before
 * the label marks a value changed from the FanRanked default.
 *
 * Outside <SettingRows> (sheets, the setup wizard, the fun-format settings)
 * Field and Toggle keep their stacked form, so this changes nothing there.
 *
 * League Settings in the setup wizard's frame. Inside <SettingsTable>, under a <RowTableScope>,
 * the same Field, Toggle and SettingBlock draw as the wizard's rows instead: the setting's name, the league's answer
 * in words and Change, closed until it is opened in place (RowShell.tsx, the one look both screens share). The words
 * are read off the control the field already holds (controlWords), or the field says them (`says`). One row is open
 * at a time; the scope holds which.
 */
import { Children, Fragment, cloneElement, createContext, isValidElement, useContext, useId, type ReactElement, type ReactNode } from "react";
import type { SettingsHelpKey } from "@shared/hosted/settingsHelp";
import { InfoTip, InfoTipButton, InfoTipText, useInfoTip } from "./InfoTip";
import { ROW_BODY, RowChoice, RowShell, RowTableFrame } from "./RowShell";

const RowsCtx = createContext(false);
export const useSettingRows = () => useContext(RowsCtx);

export function SettingRows({ children, pad = "px-6", className = "" }: { children: ReactNode; pad?: string; className?: string }) {
  return <RowsCtx.Provider value={true}><div className={`${pad} pb-2 ${className}`}>{children}</div></RowsCtx.Provider>;
}

// ── Rows in a table (League Settings in the setup wizard's frame) ─────────────────────────────────────────────────────

/**
 * Which row of the page is open and which is outlined, by row name; `toggle` opens a row or closes the open one.
 * `words` is the page's own list of answers by setting name (League Settings' sheet, from the settings catalog): a
 * row whose setting is on it says the catalog's words ("No limit", "$100", "3:00 AM") rather than its control's.
 */
export interface RowTableState { open: string | null; ring: string | null; toggle: (name: string) => void; words?: ReadonlyMap<string, string> }
const TableCtx = createContext<RowTableState | null>(null);
/** The rows under it draw closed and open in place. `value` null draws them as plain setting rows again (inside an open panel). */
export function RowTableScope({ value, children }: { value: RowTableState | null; children: ReactNode }) {
  return <TableCtx.Provider value={value}>{children}</TableCtx.Provider>;
}
export const useRowTable = () => useContext(TableCtx);

/**
 * A row's name in the scope: its help entry and its label, so two rows never share one. The page finds a row again by
 * the attributes rowAttrs writes (data-row-help, data-row-label) and opens it by data-row-name.
 */
export const rowName = (help: SettingsHelpKey | undefined, label: ReactNode, fallback: string): string => `${help ?? ""}|${typeof label === "string" ? label : fallback}`;
const rowAttrs = (name: string, help: SettingsHelpKey | undefined, label: ReactNode): Record<string, string | undefined> => ({ "data-row-name": name, "data-row-help": help, "data-row-label": typeof label === "string" ? label : undefined });

const textOf = (n: ReactNode): string => (n == null || typeof n === "boolean" ? "" : typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(textOf).join("") : isValidElement<{ children?: ReactNode }>(n) ? textOf(n.props.children) : "");
function optionsOf(n: ReactNode, out: { value: string; label: string }[] = []): { value: string; label: string }[] {
  Children.forEach(n, (c) => {
    if (!isValidElement<{ value?: unknown; children?: ReactNode }>(c)) return;
    if (c.type === "option") out.push({ value: String(c.props.value ?? textOf(c.props.children)), label: textOf(c.props.children) });
    else if (c.type === Fragment || c.type === "optgroup") optionsOf(c.props.children, out);
  });
  return out;
}
/** What a control's props can say about it. */
type ControlProps = { type?: string; checked?: boolean; value?: unknown; children?: ReactNode; placeholder?: string; pre?: string; suf?: string; items?: { key: string; label: string }[] };

/**
 * A field's answer in words, read off the one control it holds: On or Off for a checkbox, the chosen option's text for
 * a select or a segmented control, the number or text of a box (with what the box prints before and after it), and
 * what an empty box stands for (its placeholder, else None for a number box and Not set for a text box). Empty when
 * the field holds anything else: such a field says its own words (`says`) or shows none. Presentation only: the words
 * are the ones the control itself would show.
 */
export function controlWords(children: ReactNode): string {
  if (!isValidElement<ControlProps>(children)) return "";
  const p = children.props;
  if (p.type === "checkbox" || typeof p.checked === "boolean") return p.checked ? "On" : "Off";
  if (Array.isArray(p.items) && "value" in p) return p.items.find((i) => i.key === p.value)?.label ?? "";
  const options = optionsOf(p.children);
  if (options.length) return options.find((o) => o.value === String(p.value ?? ""))?.label ?? "";
  if (!("value" in p)) return "";
  if (p.value == null || p.value === "") return p.placeholder ? String(p.placeholder) : typeof children.type === "string" ? "Not set" : "None";
  return `${p.pre ?? ""}${String(p.value)}${p.suf ? (/^[A-Za-z]/.test(p.suf) ? ` ${p.suf}` : p.suf) : ""}`;
}

/** The section head a table's rows sit under. No line under the head, as in the wizard: each row has its own help. */
export function SettingsTable({ head, children }: { head: ReactNode; children: ReactNode }) {
  // A note or a panel among the rows (anything that is not a row and holds none) gets a row's edge and padding. The
  // class names are written out whole: Tailwind only makes the ones it can read in the source.
  const strays = "[&>:not([data-setting-row]):not(:has([data-setting-row]))]:border-t [&>:not([data-setting-row]):not(:has([data-setting-row]))]:border-border/70 [&>:not([data-setting-row]):not(:has([data-setting-row]))]:px-3.5 [&>:not([data-setting-row]):not(:has([data-setting-row]))]:py-2.5";
  return (
    <RowTableFrame head={head}>
      <RowsCtx.Provider value={true}><div className={strays}>{children}</div></RowsCtx.Provider>
    </RowTableFrame>
  );
}

/** The inside of an open row: the control, the hint and the setting's tip, as the wizard's open rows draw them. */
function OpenRow({ label, hint, hintId, help, children }: { label: ReactNode; hint?: ReactNode; hintId?: string; help?: SettingsHelpKey; children: ReactNode }) {
  return (
    <div className={ROW_BODY}>
      <div className="min-w-0">{children}</div>
      {hint && <div id={hintId} className="text-[12.5px] text-muted-foreground">{hint}</div>}
      {help && <div className="text-[12.5px] text-muted-foreground" data-setting-label="">What is {label}<InfoTip k={help} /></div>}
    </div>
  );
}

/** One setting as a table row. `wide` lets the control take the row's width (a grid, a chip list). */
function TableSettingRow({ table, label, hint, help, changed, says, as = "label", wide = false, children }: { table: RowTableState; label: ReactNode; hint?: ReactNode; help?: SettingsHelpKey; changed?: boolean; says?: string; as?: "label" | "div"; wide?: boolean; children: ReactNode }) {
  const baseId = useId();
  const name = rowName(help, label, baseId);
  // The row's name names its control: a single control is wired to it, anything else is a named group.
  const w = fieldWiring(children, { as: wide ? "div" : as, help: true, hint, baseId });
  const body = w.path === "control" ? <div className="max-w-[420px]">{w.control}</div> : <div role="group" aria-labelledby={w.labelId} aria-describedby={w.hintId} className={wide ? "min-w-0" : "max-w-[520px]"}>{w.control}</div>;
  return (
    <RowShell label={label} labelId={w.labelId} value={says ?? (typeof label === "string" ? table.words?.get(label) : undefined) ?? controlWords(children)} bold={!!changed} action="Change" open={table.open === name} onToggle={() => table.toggle(name)} ring={table.ring === name} attrs={rowAttrs(name, help, label)}>
      <OpenRow label={label} hint={hint} hintId={w.hintId} help={help}>{body}</OpenRow>
    </RowShell>
  );
}

/** An on or off setting in a table row: Off and On as the wizard's two choices. */
export function OnOffChoice({ checked, onChange, disabled = false, "aria-labelledby": labelledBy }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean } & ControlAria) {
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className="grid max-w-[520px] gap-1.5">
      <RowChoice label="Off" on={!checked} off={disabled && checked ? "Fixed for this league." : undefined} onPick={() => onChange(false)} />
      <RowChoice label="On" on={checked} off={disabled && !checked ? "Fixed for this league." : undefined} onPick={() => onChange(true)} />
    </div>
  );
}

/**
 * The type of a stacked field's label and of a help line under a field, outside the rows (the setup wizard, sheets,
 * the fun-format settings). Type only: every site keeps its own layout and margin classes. 12px like a settings row's
 * help; the hint carries its own line height, so a Toggle's hint in its 14px row spaces like a Field's
 *.
 */
export const FIELD_LABEL = "text-[12px] font-bold text-muted-foreground";
export const FIELD_HINT = "text-[12px] leading-snug text-muted-foreground";

/** A field's label row outside the rows: FIELD_LABEL's words, always 20px tall, so a label with an InfoTip button lines up with one without. */
export const LABEL_ROW = `flex min-h-5 items-center leading-4 ${FIELD_LABEL}`;

/**
 * How a field's words reach its control. Three paths:
 * - control: one input, select or textarea, or one component (which must put id and the aria props on its control).
 *   The field is a <label htmlFor> and the control is cloned with an id, aria-labelledby (unless it names itself) and
 *   aria-describedby, so the InfoTip button inside the label is not the control's name and does not take its click.
 * - wrap: no help and anything else (a wrapper div, several children): a plain <label>, which names and focuses the
 *   first control inside, as before.
 * - group: as="div", or help with anything but one control: a named role="group"; every control inside names itself.
 */
export type FieldPath = "control" | "wrap" | "group";
export type FieldOuterSpec =
  | { tag: "label"; props: { htmlFor?: string } }
  | { tag: "div"; props: { role: "group"; "aria-labelledby": string; "aria-describedby"?: string } };
export interface FieldWiring { path: FieldPath; control: ReactNode; labelId: string; hintId?: string; outer: FieldOuterSpec }

const CONTROL_TAGS = new Set(["input", "select", "textarea"]);
/** The id and accessible-name props a field gives its control, in their native spellings; a component control forwards them to its element. */
export type ControlAria = { id?: string; "aria-label"?: string; "aria-labelledby"?: string; "aria-describedby"?: string };

/** The field's one control, or null when it holds anything else. */
function singleControl(children: ReactNode): ReactElement<ControlAria> | null {
  if (!isValidElement<ControlAria>(children)) return null;
  const t = children.type;
  if (typeof t === "string") return CONTROL_TAGS.has(t) ? children : null;
  if (t === Fragment) return null;
  return typeof t === "function" || (typeof t === "object" && t !== null) ? children : null;
}

/** Pure: the path, the (cloned) control, the ids and the outer element for a field. `baseId` comes from useId(). */
export function fieldWiring(children: ReactNode, { as = "label", help, hint, baseId }: { as?: "label" | "div"; help?: unknown; hint?: unknown; baseId: string }): FieldWiring {
  const labelId = `${baseId}-label`;
  const hintId = hint ? `${baseId}-hint` : undefined;
  const one = as === "label" ? singleControl(children) : null;
  if (one) {
    const own = one.props;
    const id = own.id ?? `${baseId}-control`;
    const named = own["aria-label"] != null || own["aria-labelledby"] != null;
    const describedBy = [own["aria-describedby"], hintId].filter(Boolean).join(" ") || undefined;
    const control = cloneElement(one, { id, ...(named ? {} : { "aria-labelledby": labelId }), ...(describedBy ? { "aria-describedby": describedBy } : {}) });
    return { path: "control", control, labelId, hintId, outer: { tag: "label", props: { htmlFor: id } } };
  }
  if (as === "label" && !help) return { path: "wrap", control: children, labelId, hintId, outer: { tag: "label", props: {} } };
  return { path: "group", control: children, labelId, hintId, outer: { tag: "div", props: { role: "group", "aria-labelledby": labelId, ...(hintId ? { "aria-describedby": hintId } : {}) } } };
}

/** A field's outer element as fieldWiring picked it. */
export function FieldOuter({ outer, className, children }: { outer: FieldOuterSpec; className?: string; children: ReactNode }) {
  // data-setting-row: the row a search pick outlines (settingFlash.ts).
  return outer.tag === "label" ? <label {...outer.props} data-setting-row="" className={className}>{children}</label> : <div {...outer.props} data-setting-row="" className={className}>{children}</div>;
}

/** A value changed from the FanRanked default. */
export function ChangedDot({ on }: { on?: boolean }) {
  if (!on) return null;
  return <span role="img" aria-label="Changed from the default" title="Changed from the default" className="mr-1.5 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />;
}

/** One setting: label, help and control. `narrow` is for a checkbox, which needs no control column. */
export function SettingRow({ label, hint, help, changed, narrow = false, as = "label", says, children }: { label: ReactNode; hint?: ReactNode; help?: SettingsHelpKey; changed?: boolean; narrow?: boolean; as?: "label" | "div"; /** The answer in words, for a table row whose control cannot say it (controlWords). */ says?: string; children: ReactNode }) {
  const tip = useInfoTip();
  const baseId = useId();
  const table = useRowTable();
  if (table) return <TableSettingRow table={table} label={label} hint={hint} help={help} changed={changed} says={says} as={as}>{children}</TableSettingRow>;
  const w = fieldWiring(children, { as, help, hint, baseId });
  const cols = narrow ? "sm:grid-cols-[minmax(0,1fr)_auto] xl:grid-cols-[200px_minmax(0,1fr)_auto]" : "sm:grid-cols-[minmax(0,1fr)_minmax(0,240px)] xl:grid-cols-[200px_minmax(0,1fr)_240px]";
  return (
    <FieldOuter outer={w.outer} className={`grid gap-x-5 gap-y-1 border-t border-border/70 py-3 sm:items-center ${cols}`}>
      <div className="flex min-w-0 items-center text-[13px] font-semibold text-foreground sm:col-start-1 sm:row-start-1">
        <ChangedDot on={changed} /><span id={w.labelId} className="min-w-0">{label}</span>
        {help && <InfoTipButton k={help} open={tip.open} onToggle={tip.toggle} controls={tip.id} />}
      </div>
      {hint ? <div id={w.hintId} className="min-w-0 text-[12px] leading-snug text-muted-foreground sm:col-start-1 sm:row-start-2 xl:col-start-2 xl:row-start-1">{hint}</div> : <div className="hidden xl:block xl:col-start-2 xl:row-start-1" />}
      <div className={`min-w-0 sm:col-start-2 sm:row-span-2 sm:row-start-1 xl:col-start-3 xl:row-span-1 ${narrow ? "justify-self-start sm:justify-self-end" : ""}`}>{w.control}</div>
      {help && tip.open && <div className="sm:col-span-2 xl:col-span-3"><InfoTipText k={help} id={tip.id} /></div>}
    </FieldOuter>
  );
}

/** A setting whose control is too wide for the control column (a grid of slots, a chip list): the control goes under the label. */
/** It is a named group: its label names the group and each control inside names itself. */
export function SettingBlock({ label, hint, help, changed, says, children }: { label: ReactNode; hint?: ReactNode; help?: SettingsHelpKey; changed?: boolean; /** The answer in words, for a table row. */ says?: string; children: ReactNode }) {
  const tip = useInfoTip();
  const rows = useSettingRows();
  const baseId = useId();
  const table = useRowTable();
  if (rows && table) return <TableSettingRow table={table} label={label} hint={hint} help={help} changed={changed} says={says} wide>{children}</TableSettingRow>;
  const labelId = `${baseId}-label`;
  const hintId = hint ? `${baseId}-hint` : undefined;
  // Outside the rows (the setup wizard, the fun-format settings) it keeps the small field label those screens use.
  if (!rows) return (
    <div role="group" aria-labelledby={labelId} aria-describedby={hintId} data-setting-row="">
      <div className={`mb-1 ${LABEL_ROW}`}><ChangedDot on={changed} /><span id={labelId} className="min-w-0">{label}</span>{help && <InfoTipButton k={help} open={tip.open} onToggle={tip.toggle} controls={tip.id} />}</div>
      {hint && <div id={hintId} className={`mb-2 ${FIELD_HINT}`}>{hint}</div>}
      {help && tip.open && <InfoTipText k={help} id={tip.id} />}
      {children}
    </div>
  );
  return (
    <div role="group" aria-labelledby={labelId} aria-describedby={hintId} data-setting-row="" className="border-t border-border/70 py-3">
      <div className="flex items-center text-[13px] font-semibold text-foreground"><ChangedDot on={changed} /><span id={labelId} className="min-w-0">{label}</span>{help && <InfoTipButton k={help} open={tip.open} onToggle={tip.toggle} controls={tip.id} />}</div>
      {hint && <div id={hintId} className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{hint}</div>}
      {help && tip.open && <InfoTipText k={help} id={tip.id} />}
      <div className="mt-2">{children}</div>
    </div>
  );
}

/** Anything else inside the rows (a panel, a note): full width with the row divider. */
export function RowBlock({ children }: { children: ReactNode }) {
  const table = useRowTable();
  return <div className={table ? "border-t border-border/70 px-3.5 py-2.5" : "border-t border-border/70 py-3"}>{children}</div>;
}
