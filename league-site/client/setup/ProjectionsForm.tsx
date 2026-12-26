/** Next season's projected stats from the host's own files: hitters, pitchers or both at once. */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ValueSheetProblem } from "@shared/hosted/valueSheet";
import { AskError } from "../ask";
import { dropProjections, sendProjections } from "./api";
import { Fields, linkClass, Problem, StepForm, useWork } from "./parts";
import { RowsLeftOut } from "./RowsLeftOut";

interface Sent { file: string; text: string; problems: ValueSheetProblem[] }

/** `has`: there is something to remove. */
export function ProjectionsForm({ has }: { has: boolean }) {
  const client = useQueryClient();
  const [files, setFiles] = useState<File[]>([]), [sent, setSent] = useState<Sent[]>([]);
  const remove = useWork();
  const refresh = () => client.invalidateQueries({ queryKey: ["/api/setup/sources"] });
  const send = async () => {
    if (!files.length) throw new Error("Choose a spreadsheet.");
    setSent([]);
    for (const file of files) {
      const said: Sent = await sendProjections(await file.text())
        .then((r) => ({ file: file.name, text: `${r.saved.toLocaleString("en-US")} ${r.side} saved${r.problems.length ? `, ${r.problems.length.toLocaleString("en-US")} rows left out` : ""}`, problems: r.problems }))
        .catch((e) => ({ file: file.name, text: e instanceof Error ? e.message : "Something went wrong. Try again.", problems: e instanceof AskError && Array.isArray(e.answer.problems) ? e.answer.problems as ValueSheetProblem[] : [] }));
      setSent((before) => [...before, said]);
    }
    await refresh();
  };
  return (
    <StepForm go="Upload" send={send} beside={has && <button type="button" className={linkClass} disabled={remove.busy} onClick={() => void remove.run(async () => { await dropProjections(); setSent([]); await refresh(); })}>Remove projections</button>}>
      <Fields>
        <label className="block space-y-1.5 text-sm font-medium">
          <span className="block">Hitters and Pitchers (CSV, One File Each)</span>
          <input type="file" multiple accept=".csv,text/csv" onChange={(e) => { setFiles(Array.from(e.target.files ?? [])); setSent([]); }}
            className="block w-full text-sm file:mr-3 file:min-h-9 file:rounded-md file:border file:border-solid file:border-input file:bg-background file:px-3 file:text-sm file:font-medium file:text-foreground" />
        </label>
      </Fields>
      {sent.map((s) => <div key={s.file} role="status" className="mt-4 text-sm"><p><span className="font-semibold">{s.file}</span>: {s.text}</p><RowsLeftOut rows={s.problems} /></div>)}
      {remove.error && <Problem>{remove.error}</Problem>}
    </StepForm>
  );
}
