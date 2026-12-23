/** What the setup page decides for itself: which steps can be opened now, which comes next, and whether a restart is over. */
import type { SetupStep, SetupStepId, SetupView } from "@shared/hosted/siteSetup";

/** A step opens once what it stands on is there. The two that prove something have nothing to change afterwards. */
export function canOpen(id: SetupStepId, view: SetupView): boolean {
  const done = (step: SetupStepId) => view.steps.some((s) => s.id === step && s.done);
  switch (id) {
    case "online": return true;
    case "yours": return view.you === "stranger";
    // Until there is an owner a backup can still go in.
    case "database": return view.you === "code";
    case "signIn": return view.you === "admin" || (view.you === "code" && done("database"));
    default: return view.you === "admin";
  }
}

/** The first step left to do, from the one after `after` and round again; null when all are done. */
export function nextStep(steps: readonly SetupStep[], after?: SetupStepId): SetupStepId | null {
  const from = after ? steps.findIndex((s) => s.id === after) + 1 : 0;
  return [...steps.slice(from), ...steps.slice(0, from)].find((s) => !s.done && s.id !== after)?.id ?? null;
}

/** /healthz answers with the server's age. It is the new server once that is less than the time since it was told to stop. */
export const isNewServer = (health: { status?: string; uptime?: number }, sinceMs: number): boolean =>
  health.status === "ok" && typeof health.uptime === "number" && health.uptime * 1000 < sinceMs;
