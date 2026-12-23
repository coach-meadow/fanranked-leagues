/** Handing the rest of the setup to an AI agent: a prompt to paste, and how far it has got. */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { finishPrompt } from "@shared/hosted/agentPrompt";
import { SETUP_STEPS, type SetupView } from "@shared/hosted/siteSetup";
import { startAgent, stopAgent } from "./api";
import { Problem, useWork } from "./parts";
import { nextStep } from "./rules";

const box = "mt-5 rounded-xl border border-border bg-card px-5 py-4";

/** `code`: the one-time code just typed, which an agent can use too until the site has an owner. */
export function Agent({ view, code, prompt, onPrompt, refresh }: { view: SetupView; code: string | null; prompt: string | null; onPrompt: (prompt: string | null) => void; refresh: () => Promise<unknown> }) {
  const [copied, setCopied] = useState(false);
  const { busy, error, run } = useWork();
  /** Steps done when the prompt was handed over: more than that and the agent is at work. */
  const [doneThen, setDoneThen] = useState<number | null>(null);
  const done = view.steps.filter((s) => s.done).length;
  const copy = async (text: string) => { await navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1_600); }, () => {}); };
  const give = () => run(async () => {
    const key = view.you === "admin" ? (await startAgent()).key : code!;
    const text = finishPrompt({ address: window.location.origin, key });
    onPrompt(text); setDoneThen(done);
    await copy(text);
    await refresh();
  });
  const takeOver = () => run(async () => { if (view.agent) await stopAgent(); onPrompt(null); await refresh(); });
  const working = view.agent !== null || prompt !== null;
  if (!working && ((view.you === "code" && !code) || view.finished || done === view.steps.length)) return null;
  const left = nextStep(view.steps), title = SETUP_STEPS.find((s) => s.id === left)?.title;
  return (
    <section className={box} aria-label="AI agent">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="min-w-0 flex-[1_1_260px]" role="status">
          {!working ? <><h2 className="font-semibold">Have an AI Agent Finish It</h2><p className="text-sm text-muted-foreground">Paste a prompt into Claude Code, Codex, Cursor or another agent that can run commands.</p></>
            : <><p className="font-semibold">{!left ? "Your agent finished the setup" : doneThen !== null && done <= doneThen ? "Waiting for your agent" : `Your agent is working on: ${title}`}</p>
              <p className="text-sm text-muted-foreground">Steps check themselves off as it goes.</p></>}
        </div>
        <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => void (working ? takeOver() : give())}>{working ? "Take over" : "Copy the prompt"}</Button>
      </div>
      {error && <Problem>{error}</Problem>}
      {prompt && (
        <>
          <pre className="mt-4 whitespace-pre-wrap rounded-lg border border-border bg-background p-3.5 text-sm [overflow-wrap:anywhere]" tabIndex={0} aria-label="Prompt for your agent">{prompt}</pre>
          <Button type="button" className="mt-3" onClick={() => void copy(prompt)}>{copied ? "Copied" : "Copy the prompt"}</Button>
        </>
      )}
    </section>
  );
}
