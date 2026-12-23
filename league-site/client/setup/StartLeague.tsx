/** The last step: the league setup form, by hand or filled in from the host's own words with their Claude key. */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { SETUP_OPTIONS } from "@shared/hosted/setupOptions";
import { Field } from "../accounts/fields";
import { siteChanged } from "../siteFacts";
import { dropAi, finishSetup, readAi, saveAi } from "./api";
import { Choice, Fields, Group, Heads, linkClass, Rows, StepForm, useWork } from "./parts";
import type { StepProps } from "./Setup";

export function StartLeague({ step, lastLeft }: StepProps & { /** Every other step is done. */ lastLeft: boolean }) {
  const [, navigate] = useLocation();
  const [way, setWay] = useState<"form" | "describe">("form");
  const ai = useQuery({ queryKey: ["setup", "ai"], queryFn: readAi, staleTime: 0, enabled: way === "describe" });
  const [key, setKey] = useState("");
  const off = useWork();
  const start = async () => {
    if (way === "describe" && !ai.data?.on) { await saveAi(key.trim()); siteChanged({ ai: true }); }
    // The league form takes it from here, so the front door goes to the leagues from now on.
    if (lastLeft) await finishSetup();
    navigate("/leagues/new");
  };
  return (
    <StepForm go={step.done ? "Create another league" : "Create a league"} send={start}>
      <Heads />
      <div role="radiogroup" aria-label="How to start">
        <Group options={SETUP_OPTIONS.league}>{(o) => <Choice key={o.id} o={o} name="league" checked={way === o.id} onPick={() => setWay(o.id as "form")} />}</Group>
      </div>
      {way === "describe" && ai.data && (ai.data.on
        ? <Rows rows={[["Claude Key", ai.data.onHost ? <span className="text-muted-foreground">Set on your server</span>
          : <button type="button" className={linkClass} disabled={off.busy} onClick={() => void off.run(async () => { await dropAi(); siteChanged({ ai: false }); await ai.refetch(); })}>Remove</button>]]} />
        : <Fields>
          <Field label="Claude Key" type="password" autoComplete="off" spellCheck={false} placeholder="sk-ant-" value={key} onValue={setKey} />
          <a className={`${linkClass} text-sm`} href={SETUP_OPTIONS.league[1].url} target="_blank" rel="noopener">Get a key</a>
        </Fields>)}
      {(off.error || ai.error) && way === "describe" && <p role="alert" className="mt-3 text-sm text-destructive">{off.error ?? ai.error?.message}</p>}
    </StepForm>
  );
}
