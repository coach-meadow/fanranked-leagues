/** The setup wizard: one checklist, where a step opens in place and the next one follows it (league-site/server/setup). */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { SETUP_STEPS, type SetupStep, type SetupStepId, type SetupView } from "@shared/hosted/siteSetup";
import { SignInForm } from "../accounts/SignInForm";
import { SOURCES_PATH } from "../admin/siteAdmin";
import { Page } from "../Page";
import { Agent } from "./Agent";
import { DailyCount } from "./DailyCount";
import { finishSetup, readSetup } from "./api";
import { NameSite } from "./NameSite";
import { Notices } from "./Notices";
import { Problem, useWork } from "./parts";
import { Players, Values } from "./playerSteps";
import { canOpen, nextStep } from "./rules";
import { StartLeague } from "./StartLeague";
import { Database, Online, SignIn, Yours } from "./startSteps";

export interface StepProps {
  step: SetupStep;
  /** Reads where setup stands again and opens the next step left. */
  next: (after: SetupStepId) => Promise<void>;
  refresh: () => Promise<unknown>;
}

/** While an agent works, its steps are read this often. */
const WATCH_MS = 4_000;
/** And while the players load behind the other steps. */
const LOAD_WATCH_MS = 10_000;
const TITLE = "Set Up Your Site";
/** A stranger is told no more than this: the site is up. */
const FOR_A_STRANGER: SetupStep[] = SETUP_STEPS.map(({ id }) => ({ id, done: id === "online", result: id === "online" ? window.location.host : null }));

export default function Setup() {
  const { user, isLoading } = useAuth();
  const [prompt, setPrompt] = useState<string | null>(null);
  const setup = useQuery({
    queryKey: ["/api/setup", user?.id ?? null], queryFn: readSetup, enabled: !isLoading, staleTime: 0, placeholderData: (before) => before,
    refetchInterval: (q) => {
      const now = q.state.data;
      return prompt || now?.agent ? WATCH_MS : now?.you === "admin" && !now.steps.find((s) => s.id === "players")?.done ? LOAD_WATCH_MS : false;
    },
  });
  const view = setup.data;
  if (setup.error && !view) return <Page title={TITLE} noIndex wide><Problem>{setup.error.message}</Problem></Page>;
  if (!view || (view.you !== "admin" && setup.isPlaceholderData)) return <Page title={TITLE} noIndex wide><Skeleton className="mt-6 h-96 w-full" /></Page>;
  if (view.you === "stranger" && view.owned) return (
    <Page title={TITLE} noIndex wide>
      {user ? <p className="mt-3 text-muted-foreground">Only the site's owner can change its setup.</p>
        : <Card className="mt-6 max-w-sm"><CardContent className="pt-6"><SignInForm from="/setup" making={false} onMaking={() => {}} /></CardContent></Card>}
    </Page>
  );
  return <Checklist view={view.steps.length ? view : { ...view, steps: FOR_A_STRANGER }} prompt={prompt} onPrompt={setPrompt} refresh={setup.refetch} />;
}

function Checklist({ view, prompt, onPrompt, refresh }: { view: SetupView; prompt: string | null; onPrompt: (p: string | null) => void; refresh: () => Promise<{ data?: SetupView }> }) {
  const done = view.steps.filter((s) => s.done).length, all = view.steps.length;
  // Naming the site loads the page again, and says which step it came from. Site Health links to a step to change.
  const [{ after, asked }] = useState(() => {
    const q = new URLSearchParams(window.location.search), named = (key: string) => SETUP_STEPS.find((s) => s.id === q.get(key))?.id;
    return { after: named("after"), asked: named("step") };
  });
  const [code, setCode] = useState<string | null>(null);
  const [open, setOpen] = useState<SetupStepId | null>(() => asked ?? (view.finished ? null : nextStep(view.steps, after)));
  useEffect(() => { if (after || asked) window.history.replaceState(null, "", "/setup"); }, []);
  const rows = useRef<Partial<Record<SetupStepId, HTMLButtonElement | null>>>({});
  const moved = useRef(false);
  // Someone using the keyboard or a screen reader follows along to the step that opened.
  useEffect(() => { if (moved.current && open) rows.current[open]?.focus(); moved.current = false; }, [open]);
  const close = useWork();
  const watching = view.agent !== null || prompt !== null;

  const next = async (after: SetupStepId) => {
    const { data } = await refresh();
    moved.current = true;
    setOpen(nextStep((data?.steps.length ? data : view).steps, after));
  };
  const leave = () => close.run(async () => { await finishSetup(); window.location.assign("/"); });
  const body = (step: SetupStep) => {
    const props: StepProps = { step, next, refresh };
    switch (step.id) {
      case "online": return <Online />;
      case "yours": return <Yours {...props} onCode={setCode} />;
      case "database": return <Database {...props} />;
      case "signIn": return <SignIn {...props} />;
      case "players": return <Players {...props} />;
      case "values": return <Values {...props} playersIn={view.steps.some((s) => s.id === "players" && s.done)} />;
      case "name": return <NameSite />;
      case "notices": return <Notices {...props} />;
      case "league": return <StartLeague {...props} lastLeft={view.steps.every((s) => s.done || s.id === "league")} />;
    }
  };
  return (
    <Page title={TITLE} noIndex wide>
      <p className="mb-2 mt-2 text-sm text-muted-foreground">{done} of {all} done</p>
      <Progress value={(100 * done) / all} className="h-2.5 bg-muted" aria-label="Setup done" />
      {view.you !== "stranger" && <Agent view={view} code={code} prompt={prompt} onPrompt={onPrompt} refresh={refresh} />}
      {view.you !== "stranger" && (
        <Link href={SOURCES_PATH} className="mt-5 flex items-center justify-between gap-4 rounded-xl border border-border bg-card px-5 py-4 font-semibold hover:border-primary">
          <span>Data Sources<span className="block text-sm font-normal text-muted-foreground">Everything your site connects to, on one page</span></span>
          <span className="shrink-0 text-primary">Open</span>
        </Link>
      )}
      <ol className="mt-5 divide-y divide-border overflow-hidden rounded-xl border border-border">
        {SETUP_STEPS.map(({ id, title }, i) => {
          const step = view.steps.find((s) => s.id === id)!, can = !watching && canOpen(id, view), on = can && open === id;
          return (
            <li key={id} className={on ? "bg-card" : undefined}>
              <button type="button" ref={(b) => { rows.current[id] = b; }} disabled={!can} aria-expanded={can ? on : undefined} aria-controls={on ? `step-${id}` : undefined} onClick={() => setOpen(on ? null : id)}
                className="grid min-h-14 w-full grid-cols-[26px_minmax(0,1fr)_auto] items-center gap-x-3.5 px-3.5 py-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:grid-cols-[26px_minmax(0,240px)_minmax(0,1fr)_auto] sm:px-5">
                <span className={`inline-grid h-[26px] w-[26px] place-items-center rounded-full border text-[13px] font-semibold ${step.done ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/60 bg-background"}`}>
                  {step.done ? <Check className="h-3.5 w-3.5" strokeWidth={3} aria-label="Done" /> : i + 1}
                </span>
                <span className="font-semibold">{title}</span>
                <span className="col-start-2 row-start-2 break-words text-sm text-muted-foreground empty:hidden sm:col-start-3 sm:row-start-1">{step.result}</span>
                <span className="col-start-3 row-start-1 min-w-[42px] text-right font-semibold text-primary sm:col-start-4">{can ? (on ? "Close" : step.done && id !== "online" ? "Edit" : "Open") : ""}</span>
              </button>
              {on && <div id={`step-${id}`} className="px-3.5 pb-6 pt-1 sm:pb-7 sm:pl-[60px] sm:pr-8">{body(step)}</div>}
            </li>
          );
        })}
      </ol>
      {view.you === "admin" && !view.finished && !watching && (
        <div className="mt-6">
          {view.dailyCount !== null && <DailyCount on={view.dailyCount} className="mb-6 rounded-xl border border-border px-3.5 py-3.5 sm:px-5" />}
          <Button type="button" size="lg" className="min-h-11" variant={done === all ? "default" : "outline"} disabled={close.busy} onClick={() => void leave()}>{done === all ? "Go to your leagues" : "Finish later"}</Button>
          {close.error && <Problem>{close.error}</Problem>}
        </div>
      )}
    </Page>
  );
}
