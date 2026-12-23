/** Loading the players, and where their values come from. */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Progress } from "@/components/ui/progress";
import { SETUP_OPTIONS } from "@shared/hosted/setupOptions";
import type { ValueSheetProblem } from "@shared/hosted/valueSheet";
import { AskError } from "../ask";
import { Field } from "../accounts/fields";
import { finishStep, loadPlayers, readPlayers, readValues, saveValues, sendSheet, type ValuesView } from "./api";
import { Choice, Fact, Fields, FileField, Group, Heads, linkClass, Problem, Rows, StepForm, useWork } from "./parts";
import type { StepProps } from "./Setup";

const LOAD = ["setup", "players"];

export function Players({ step, next, refresh }: StepProps) {
  const client = useQueryClient();
  const { data: load, error } = useQuery({ queryKey: LOAD, queryFn: readPlayers, refetchInterval: (q) => (q.state.data?.status === "running" || q.state.data?.status === "never" ? 2_000 : false) });
  const { busy, error: refused, run } = useWork();
  const start = () => run(async () => {
    setSilent(false);
    client.setQueryData(LOAD, await loadPlayers());
    setTimeout(() => void client.invalidateQueries({ queryKey: LOAD }), 1_000);
  });
  // Nothing to choose: a site that has never loaded them starts by itself.
  const never = load?.status === "never";
  useEffect(() => { if (never) void start(); }, [never]);
  // The server says so within seconds of starting. When it never does, the host can press again.
  const [silent, setSilent] = useState(false);
  useEffect(() => {
    if (!never) return void setSilent(false);
    const t = setTimeout(() => setSilent(true), 20_000);
    return () => clearTimeout(t);
  }, [never, silent]);
  const finished = load?.status === "done";
  useEffect(() => { if (finished && !step.done) void refresh(); }, [finished]);
  const running = load?.status === "running" || (never && !silent) || busy;
  const stopped = load?.status === "failed" || load?.status === "stopped" || (never && silent);
  return (
    <>
      <Heads />
      <Group options={SETUP_OPTIONS.players}>{(o) => <Fact key={o.id} o={o} inUse />}</Group>
      {load && running && (
        <div className="mt-5" role="status">
          <Progress value={(100 * load.done) / Math.max(1, load.total)} className="h-2.5 bg-muted" aria-label="Players loaded" />
          <p className="mt-2 text-sm text-muted-foreground">{load.step ? `Reading: ${load.step}` : "Starting"}</p>
        </div>
      )}
      {load && !running && load.players > 0 && <Rows rows={[["Players", load.players.toLocaleString("en-US")]]} />}
      {stopped && <Problem>{load?.problem ?? (never ? "The load did not start." : "The load stopped before it was done.")}</Problem>}
      {(error || refused) && <Problem>{refused ?? error?.message}</Problem>}
      <StepForm go={stopped ? "Try again" : "Next"} blocked={!load} send={async () => { if (stopped) await start(); else await next("players"); }}
        beside={finished && <button type="button" className={linkClass} onClick={() => void start()}>Load again</button>} />
    </>
  );
}

/** `playersIn`: the player list is loaded, so a spreadsheet's names can be matched. */
type ValuesProps = StepProps & { playersIn: boolean };

export function Values(props: ValuesProps) {
  const { data, error } = useQuery({ queryKey: ["setup", "values"], queryFn: readValues, staleTime: 0, gcTime: 0 });
  if (error) return <Problem>{error.message}</Problem>;
  return data ? <ValuesForm now={data} {...props} /> : null;
}

function ValuesForm({ now, step, next, playersIn }: ValuesProps & { now: ValuesView }) {
  const [source, setSource] = useState(now.source);
  const [key, setKey] = useState(""), [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<{ saved: number; problems: ValueSheetProblem[] } | null>(null);
  const save = async () => {
    if (rows) return next("values");
    if (source === "sheet" && file) {
      if (!playersIn) throw new Error("The players are still loading. Add your spreadsheet when they are done.");
      const sent = await sendSheet(await file.text()).catch((e) => {
        if (e instanceof AskError && Array.isArray(e.answer.problems) && e.answer.problems.length) setBad(e.answer.problems as ValueSheetProblem[]);
        throw e;
      });
      await finishStep("values");
      // Stay to show the rows that were left out; the button then goes on.
      if (sent.problems.length) { setBad([]); setRows(sent); return; }
    } else {
      if (source === "sheet" && now.source !== "sheet") throw new Error("Choose your spreadsheet.");
      const saved = await saveValues({ source, ...(source === "fanranked" && key.trim() && { apiKey: key.trim() }) });
      if (saved.problem) throw new Error(saved.problem);
      await finishStep("values");
    }
    await next("values");
  };
  const [bad, setBad] = useState<ValueSheetProblem[]>([]);
  const pick = (to: ValuesView["source"]) => { setSource(to); setRows(null); setBad([]); };
  const listed = rows?.problems ?? bad;
  return (
    <StepForm go={rows ? "Next" : "Save and continue"} send={save}>
      <Heads />
      <div role="radiogroup" aria-label="Player values">
        <Group options={SETUP_OPTIONS.values}>{(o) => <Choice key={o.id} o={o} name="values" checked={source === o.id} onPick={() => pick(o.id as ValuesView["source"])} />}</Group>
      </div>
      {source === "fanranked" && <Fields><Field label="FanRanked Key" autoComplete="off" spellCheck={false} required={!now.hasKey} placeholder={now.hasKey ? "Saved. Paste a new one to change it" : "frv_"} value={key} onValue={setKey} /></Fields>}
      {source === "sheet" && (
        <Fields>
          <FileField label="Spreadsheet (CSV)" accept=".csv,text/csv" onFile={(f) => { setFile(f); setRows(null); setBad([]); }} />
        </Fields>
      )}
      {step.done && now.problem && source === now.source && !listed.length && <Problem>{now.problem}</Problem>}
      {rows && <p role="status" className="mt-4 font-semibold">{rows.saved.toLocaleString("en-US")} players saved, {rows.problems.length.toLocaleString("en-US")} left out</p>}
      {listed.length > 0 && (
        <div className="mt-3 max-h-72 overflow-y-auto rounded-lg border border-border bg-background" tabIndex={0} role="region" aria-label="Rows left out">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-border">{["Line", "Player", "Problem"].map((h) => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
            <tbody>{listed.map((p) => <tr key={p.line} className="border-b border-border align-top last:border-0"><td className="px-3 py-2">{p.line}</td><td className="whitespace-nowrap px-3 py-2">{p.player}</td><td className="px-3 py-2">{p.problem}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </StepForm>
  );
}
