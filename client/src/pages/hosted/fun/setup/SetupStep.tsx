import { siteName } from "../../../../../../league-site/identity";
/**
 * One step of the setup wizard, laid out the same way on every step: the step's name and one line about it, "Put This Step Back to Standard" when that would change
 * anything, its problems and warnings, its one group of big choice cards, what the step adds itself (the Season
 * Calendar, the Keeper Preview, the roster counts), then the table with one row per setting. Review lists every step
 * in words instead. The rows come from setupRows.ts; each step's own pieces from its Step*.tsx file.
 */
import type { ReactNode } from "react";
import { LEAGUE_TYPE_FIXED } from "@shared/hosted/setup";
import { TREASURY_PARTNER_NAME } from "@shared/hosted/duesCollection";
import { RowCards, RowTable, type RowAct, type RowGo } from "./SetupRowTable";
import { reviewLines, type RowContext, type RowEditor, type RowStep, type SetupRow } from "./setupRows";
import { contractPlainWords } from "@shared/hosted/contractMode";
import { type WizardConstitutionChoice, STEP_LABEL, stepLabel, createBody, draftStepSub, leagueTypeLabel, rostersStepSub, seasonStepSub, wizardContracts, type StepKey, type WizardProblem, type WizardState, type WizardWarning } from "./wizardState";
import type { EditorProps, StepPart } from "./stepParts";
import { scoringStep } from "./StepScoring";
import { seasonStep } from "./StepSeason";
import { rostersStep, lineupsStep } from "./StepRosters";
import { freeAgentsStep } from "./StepFreeAgents";
import { draftStep } from "./StepDraft";
import { keepersStep } from "./StepKeepers";
import { moneyStep } from "./StepMoney";
import { GrandPrizeReviewNote } from "@/lib/siteContest";
import { WizardConstitution } from "./WizardConstitution";
import { StepHead } from "../StepFrame";
import { RowListPhone, RowOptionsPhone } from "./SetupRowPhone";

/** Each step's own pieces. Basics draws its name boxes through `basicsTop`; Trades is rows alone. */
const STEP_PARTS: Partial<Record<StepKey, Pick<StepPart, "top"> & { editors: Partial<Record<RowEditor, (p: EditorProps) => ReactNode>> }>> = {
  scoring: scoringStep, season: seasonStep, rosters: rostersStep, lineups: lineupsStep, freeagents: freeAgentsStep, draft: draftStep, keepers: keepersStep, money: moneyStep,
};

/** The line under each step's name. */
export function stepSub(s: WizardState, step: StepKey): string {
  switch (step) {
    case "basics": return "The name, the league type and how many teams. Every other step opens on the Standard answer, so you only change what your league does differently.";
    case "scoring": return "How the standings are decided. You can change it later on the league's Settings tab.";
    case "season": return seasonStepSub(s);
    case "rosters": return rostersStepSub(s);
    case "lineups": return "How often managers set a lineup, when it locks and what stops a spot from scoring.";
    case "freeagents": return "How teams pick up players nobody owns, and players who were just dropped.";
    case "trades": return "How trades are reviewed, the deadline and what teams may trade.";
    case "draft": return draftStepSub(s);
    case "keepers": return "Who stays on a team from one season to the next, and what it costs.";
    case "money": return `Dues and who collects them: the commissioner, or ${TREASURY_PARTNER_NAME}. ${siteName()} never holds the money.`;
    case "review": return "Every choice, in words. Edit any row, then create the league.";
  }
}

/** A step's problems in red; Next and Create wait until they are fixed. With `go`, each names its step and links to it (Review). */
export function Problems({ list, go, s }: { list: WizardProblem[]; go?: (k: StepKey) => void; /** The league as answered, for each step's name (stepLabel). */ s?: Pick<WizardState, "leagueType"> }) {
  if (!list.length) return null;
  return (
    <ul role="alert" id="setup-problems" className="grid scroll-mt-24 gap-1 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-[13px] text-destructive">
      {list.map((p, i) => <li key={i}>{go ? <>{s ? stepLabel(s, p.step) : STEP_LABEL[p.step]}: {p.message} <button type="button" onClick={() => go(p.step)} className="font-bold underline">Fix It</button></> : p.message}</li>)}
    </ul>
  );
}

/** Things worth a look in amber (wizardWarnings); Next and Create never wait on them. On the step itself, a warning that offers a change gets its button. */
export function Warnings({ list, go, change, s }: { list: WizardWarning[]; go?: (k: StepKey) => void; change?: (patch: Partial<WizardState>, what: string) => void; /** The league as answered, for each step's name (stepLabel). */ s?: Pick<WizardState, "leagueType"> }) {
  if (!list.length) return null;
  return (
    <ul role="status" className="grid gap-1 rounded-md border border-warning/40 bg-warning/15 px-3 py-2 text-[13px] text-warning">
      {list.map((w, i) => <li key={i}>{go ? <>{s ? stepLabel(s, w.step) : STEP_LABEL[w.step]}: {w.message} <button type="button" onClick={() => go(w.step)} className="font-bold underline">Check It</button></>
        : <>{w.message}{w.action && change && <> <button type="button" onClick={() => change(w.action!.patch, w.action!.label)} className="font-bold underline">{w.action.label}</button></>}</>}</li>)}
    </ul>
  );
}

export interface SetupStepProps {
  s: WizardState;
  step: RowStep;
  rows: SetupRow[];
  /** The keys of this step's rows that differ from FanRanked Standard. */
  changed: ReadonlySet<string>;
  openRow: string | null;
  onToggleRow: (key: string) => void;
  ringRow: string | null;
  act: RowAct;
  change: (patch: Partial<WizardState>, what: string) => void;
  /** Puts the step back to standard; absent when that would change nothing. */
  onReset?: () => void;
  problems: WizardProblem[];
  warnings: WizardWarning[];
  compact: boolean;
  ctx: RowContext;
  /** Basics: Describe Your League and the name boxes. */
  basicsTop?: ReactNode;
  goBasics: () => void;
  /** Where a row's link goes (a Keepers row that says a contract league is picked on Basics). */
  go: RowGo;
  /** Hosted Leagues on Phones (an admin with the switch on): the step in the phone's cards and option rows. */
  look?: "phone";
}

export function SetupStep({ s, step, rows, changed, openRow, onToggleRow, ringRow, act, change, onReset, problems, warnings, compact, ctx, basicsTop, goBasics, go, look }: SetupStepProps) {
  const part = STEP_PARTS[step];
  const cards = rows.filter((r) => r.kind === "card");
  const table = rows.filter((r) => r.kind !== "card");
  const editor = (row: SetupRow) => (row.editor ? part?.editors[row.editor]?.({ s, row, set: (patch) => act(patch, row), compact, ctx }) ?? null : null);
  if (look === "phone") {
    // The step's name is the title bar's line; Basics opens straight on its fields (the spec's Step 1), every other step
    // on its one line and the way back to standard.
    return (
      <div>
        {step !== "basics" && (
          <div className="pad" style={{ paddingTop: 10 }}>
            {step === "keepers" && <div className="xs" style={{ fontWeight: 600, marginBottom: 2 }}>{leagueTypeLabel(s.leagueType)} League · <button type="button" onClick={goBasics} className="link" style={{ fontSize: 11 }}>Set on Basics</button></div>}
            <div className="sm">{stepSub(s, step)}</div>
            {onReset && <button type="button" onClick={onReset} className="link" style={{ display: "inline-block", marginTop: 8 }}>Put This Step Back to Standard</button>}
          </div>
        )}
        {basicsTop}
        {(problems.length > 0 || warnings.length > 0) && <div className="hpo-today" style={{ display: "grid", gap: 8, margin: "10px 10px 0" }}><Problems list={problems} /><Warnings list={warnings} change={change} /></div>}
        {cards.map((row) => <RowOptionsPhone key={row.key} row={row} act={act} ring={ringRow === row.key} />)}
        {part?.top && <div className="hpo-today" style={{ margin: "12px 10px 0" }}>{part.top({ s, change, compact, ctx })}</div>}
        {tableGroups(table).map(({ group, rows: list }) => (
          <RowListPhone key={group ?? "rows"} head={group ?? (step === "basics" ? null : `More ${stepLabel(s, step)} Settings`)} rows={list} openKey={openRow} onToggle={onToggleRow} changed={changed} ringKey={ringRow} act={act} editor={editor} go={go} />
        ))}
      </div>
    );
  }
  return (
    <div className="grid gap-[18px]">
      <StepHead title={stepLabel(s, step)} sub={stepSub(s, step)} onReset={onReset}>
        {step === "keepers" && <div className="mb-1 text-[13px] font-semibold text-muted-foreground">{leagueTypeLabel(s.leagueType)} League · <button type="button" onClick={goBasics} className="font-semibold text-primary hover:underline">Set on Basics</button></div>}
      </StepHead>
      {basicsTop}
      <Problems list={problems} />
      <Warnings list={warnings} change={change} />
      {cards.map((row) => <RowCards key={row.key} row={row} act={act} compact={compact} ring={ringRow === row.key} />)}
      {part?.top?.({ s, change, compact, ctx })}
      {/* Rows that name a group (a contract league's Contracts step) sit in one table per group, under its heading. */}
      {tableGroups(table).map(({ group, rows: list }) => (
        <RowTable key={group ?? "rows"} head={group ?? (step === "basics" ? "Setting" : `More ${stepLabel(s, step)} Settings`)} rows={list} openKey={openRow} onToggle={onToggleRow} changed={changed} ringKey={ringRow} act={act} compact={compact} editor={editor} go={go} />
      ))}
    </div>
  );
}

/** The table rows in runs of the same group, in order; rows with no group make one run. */
function tableGroups(rows: SetupRow[]): { group: string | null; rows: SetupRow[] }[] {
  const out: { group: string | null; rows: SetupRow[] }[] = [];
  for (const r of rows) {
    const group = r.group ?? null;
    const last = out[out.length - 1];
    if (last && last.group === group) last.rows.push(r); else out.push({ group, rows: [r] });
  }
  return out;
}

/** Review: every step in one line of words, with its problems and warnings first. */
export function ReviewStep({ s, go, problems, warnings, ctx, look, constitution }: { s: WizardState; go: (k: StepKey) => void; problems: WizardProblem[]; warnings: WizardWarning[]; ctx: RowContext; /** The phone's cards (Hosted Leagues on Phones). */ look?: "phone"; /** The constitution's switch and answers; the wizard holds them. */ constitution?: { choice: WizardConstitutionChoice; onChange: (c: WizardConstitutionChoice) => void } }) {
  const constitutionCard = constitution && <WizardConstitution body={createBody(s)} choice={constitution.choice} onChange={constitution.onChange} leagueName={s.name.trim()} />;
  if (look === "phone") {
    return (
      <div>
        <div className="pad" style={{ paddingTop: 10 }}><div className="sm">{stepSub(s, "review")}</div></div>
        {(problems.length > 0 || warnings.length > 0) && <div className="hpo-today" style={{ display: "grid", gap: 8, margin: "10px 10px 0" }}><Problems list={problems} go={go} s={s} /><Warnings list={warnings} go={go} s={s} /></div>}
        <div className="sh"><span className="h3">Every Choice</span><span className="m2" /></div>
        <div className="stack"><div className="card">
          {reviewLines(s, ctx).map((r) => (
            <button key={r.step} type="button" className="fl" aria-label={`Edit ${r.label}`} onClick={() => go(r.step)}>
              <span><b>{r.label}</b><span className="d" style={{ overflowWrap: "anywhere" }}>{r.value}</span>{r.tag && <span className="d">{r.tag}</span>}</span>
              <span className="link">Edit</span>
            </button>
          ))}
        </div></div>
        {wizardContracts(s) && (
          <>
            <div className="sh"><span className="h3">Contracts in Plain Words</span><span className="m2" /></div>
            <div className="stack"><div className="card"><ul className="cb sm" style={{ display: "grid", gap: 4, paddingLeft: 30, listStyle: "disc" }}>{contractPlainWords({ keepers: s.keeperSettings }, s.teamCount).map((line) => <li key={line}>{line}</li>)}</ul></div></div>
          </>
        )}
        <div className="hpo-today" style={{ margin: "12px 10px 0" }}><GrandPrizeReviewNote body={createBody(s)} /></div>
        {constitutionCard && <div style={{ margin: "12px 10px 0" }}>{constitutionCard}</div>}
        <div className="onl">{`${LEAGUE_TYPE_FIXED} You can change most other settings later on the league's Settings tab. Friends join free with the invite link you get next.`}</div>
      </div>
    );
  }
  return (
    <div className="grid gap-[18px]">
      <StepHead title={STEP_LABEL.review} sub={stepSub(s, "review")} />
      <Problems list={problems} go={go} s={s} />
      <Warnings list={warnings} go={go} s={s} />
      <div className="overflow-hidden rounded-lg border border-border">
        {reviewLines(s, ctx).map((r, i) => (
          <div key={r.step} className={`grid grid-cols-[84px_minmax(0,1fr)_auto] items-start gap-3 px-3 py-2.5 text-[13px] md:grid-cols-[96px_minmax(0,1fr)_auto] ${i > 0 ? "border-t border-border/70" : ""}`}>
            <span className="font-semibold">{r.label}</span>
            <span className="min-w-0"><span className="block [overflow-wrap:anywhere]">{r.value}</span>{r.tag && <span className="text-[12px] text-muted-foreground">{r.tag}</span>}</span>
            <button type="button" aria-label={`Edit ${r.label}`} onClick={() => go(r.step)} className="min-h-11 text-right text-[12.5px] font-bold text-primary md:min-h-0">Edit</button>
          </div>
        ))}
      </div>
      {/* A contract league: how its contracts work, in the rule sentences the Rules tab will print. */}
      {wizardContracts(s) && (
        <div className="rounded-lg border border-border px-3 py-2.5 text-[13px]">
          <div className="font-semibold">Contracts in Plain Words</div>
          <ul className="mt-1 grid list-disc gap-1 pl-5 text-muted-foreground">{contractPlainWords({ keepers: s.keeperSettings }, s.teamCount).map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
      )}
      {/* The Grand Prize: the server says whether this league would be eligible, and to whom it shows. */}
      <GrandPrizeReviewNote body={createBody(s)} />
      {constitutionCard}
      <div className="text-[13px] text-muted-foreground">{`${LEAGUE_TYPE_FIXED} You can change most other settings later on the league's Settings tab. Friends join free with the invite link you get next.`}</div>
    </div>
  );
}
