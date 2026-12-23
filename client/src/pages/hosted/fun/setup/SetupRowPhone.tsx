/**
 * A wizard step's rows on a phone, for an admin with the hosted phone switch on (Hosted Leagues on Phones, spec block
 * wizard, Step 1): the step's big choice as option rows with a radio in one white card (.opt), under its section head;
 * the step's other settings as rows in a card (.fl: the name, the answer under it, Change at the right) that open in
 * place with the same control the table opens (RowBody). Same rows, same picks and the same writes as RowCards and
 * RowTable (SetupRowTable.tsx); only the markup is the phone's.
 */
import { useState, type ReactNode } from "react";
import { LEAGUE_TYPE_FIXED } from "@shared/hosted/setup";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";
import { AskFirst } from "../AskFirst";
import { BigButton } from "../AppShell";
import { ACTION, RowBody, usePick, type RowAct, type RowGo } from "./SetupRowTable";
import type { SetupRow } from "./setupRows";

/** How many choices show before the rest fold behind a link (League Type: four, then Best Ball and Contract). */
const SHOWN = 4;

/** The section head's quiet line for a card row: the league type's fixed rule in two words, as the spec draws it. */
export const cardMeta = (row: SetupRow): string => (row.hint === LEAGUE_TYPE_FIXED ? "Set When Created" : "");

/** The fold link's words: the folded choices by name ("Best Ball and Contract"), or a count past two. */
export function foldLabel(labels: readonly string[]): string {
  if (labels.length <= 2) return labels.join(" and ");
  return `${labels.length} More Choices`;
}

export function RowOptionsPhone({ row, act, ring }: { row: SetupRow; act: RowAct; ring: boolean }) {
  const p = usePick(row, act);
  const options = row.options ?? [];
  const picked = options.findIndex((o) => o.value === row.current);
  const [more, setMore] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const help: { help: string; example?: string } | null = row.help ? SETTINGS_HELP[row.help] ?? null : null;
  const folds = options.length > SHOWN + 1 && picked < SHOWN && !more;
  const shown = folds ? options.slice(0, SHOWN) : options;
  const meta = cardMeta(row);
  return (
    <div id={`setup-row-${row.key}`} data-setting-row className="scroll-mt-24">
      <div className="sh"><span className="h3">{row.label}</span><span className="m2">{meta}</span></div>
      <div className="stack"><div className="card" role="radiogroup" aria-label={row.label} style={ring ? { boxShadow: "0 0 0 2px var(--green)" } : undefined}>
        {shown.map((o) => {
          const on = row.current === o.value;
          return (
            <button key={o.value} type="button" role="radio" aria-checked={on} disabled={!!o.off} className={`opt${on ? " on" : ""}`} onClick={on || o.off ? undefined : () => p.pick(o.value)}>
              <span className="rd" />
              <span><b>{o.label}</b>{o.tag && <span className="tag">{o.tag}</span>}
                {(o.off ?? o.desc) && <p>{o.off ?? o.desc}</p>}
                {!o.off && o.note && <p>{o.note}</p>}
                {!o.off && o.status && <p style={{ color: o.status.good ? "var(--ok)" : "var(--warn)", fontWeight: 600 }}>{o.status.text}</p>}
              </span>
            </button>
          );
        })}
        {folds && <button type="button" className="td link" onClick={() => setMore(true)}>{foldLabel(options.slice(SHOWN).map((o) => o.label))}</button>}
      </div></div>
      {p.asking && <div className="hpo-today" style={{ padding: "8px 10px 0" }}><AskFirst question={p.asking.question} yes="Yes, change it" onYes={p.confirm} onNo={p.cancel} Button={BigButton} pair /></div>}
      {row.hint && !meta && <div className="onl">{row.hint}</div>}
      {/* The row's help (today's "What is League Type" tip), as a quiet line under the card that opens in place. */}
      {help && (
        <div className="onl" data-testid={`setup-help-${row.key}`}>
          <button type="button" className="link" aria-expanded={helpOpen} onClick={() => setHelpOpen((o) => !o)}>{helpOpen ? "Hide" : "What is"} {row.label}</button>
          {helpOpen && <span role="note" style={{ display: "block", marginTop: 6, color: "var(--tx)" }}>{help.help}{help.example && <span style={{ display: "block", marginTop: 4, color: "var(--tx2)" }}>For example: {help.example}</span>}</span>}
        </div>
      )}
      {row.readMore && (
        <div className="stack" style={{ marginTop: 10 }}><div className="card"><div className="cb sm">
          <div>{row.readMore.text}</div>
          <a href={row.readMore.href} target="_blank" rel="noopener" className="link" style={{ display: "inline-block", marginTop: 4 }}>{row.readMore.label}</a>
        </div></div></div>
      )}
    </div>
  );
}

/**
 * The settings card. `head` is its section head (none on Basics, where the card sits right under League Type);
 * `openKey` the one open row; `changed` the rows off FanRanked Standard (their answer in the text color, bold).
 */
export function RowListPhone({ head, rows, openKey, onToggle, changed, ringKey, act, editor, go }: {
  head: string | null; rows: SetupRow[]; openKey: string | null; onToggle: (key: string) => void; changed: ReadonlySet<string>; ringKey: string | null; act: RowAct; editor: (row: SetupRow) => ReactNode; go?: RowGo;
}) {
  if (!rows.length) return null;
  return (
    <div>
      {head ? <div className="sh"><span className="h3">{head}</span><span className="m2" /></div> : null}
      <div className="stack" style={head ? undefined : { marginTop: 10 }}><div className="card">
        {rows.map((row) => {
          const open = openKey === row.key;
          return (
            <div key={row.key} id={`setup-row-${row.key}`} data-setting-row className={`flo scroll-mt-24${ringKey === row.key ? " ring" : ""}`}>
              <button type="button" className="fl" aria-expanded={open} onClick={() => onToggle(row.key)}>
                <span><b>{row.label}</b><span className={`d${changed.has(row.key) ? " chg" : ""}`}>{row.value}</span></span>
                <span className="link">{open ? "Close" : ACTION[row.kind]}</span>
              </button>
              {open && <div className="hpo-today"><div className="flb"><RowBody row={row} act={act} compact editor={editor} go={go} /></div></div>}
            </div>
          );
        })}
      </div></div>
    </div>
  );
}
