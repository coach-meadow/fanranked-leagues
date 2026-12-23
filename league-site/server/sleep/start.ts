/**
 * Starting the site's clock work: register the jobs, catch up on what was missed, then start the workers and let the
 * jobs run on time. From then on, once a minute, the site notes that it is up and when it is next needed (wake.ts).
 */
import { db } from "../../../server/db";
import { lookupPlayerFacts } from "../../../server/hosted/fun/playerFacts";
import { listJobSpecs, runJobNow, startAllJobs } from "../../../server/jobs/registry";
import { isTransientDbError } from "../../../server/lib/dbPoolConfig";
import { SITE_JOB_MODULES } from "../jobs";
import { beforeDraftStart, funDeps, loadMissedResults, rankedPool, startLeagueWorkers } from "../workers";
import { catchUp } from "./catchUp";
import { saveTraffic } from "../health/traffic";
import { clockWork, nextDue } from "./due";
import { lastRuns, markUp, recordJobRun } from "./siteLog";
import { createWaker } from "./wake";

const BEAT_MS = 60_000;
const RETRY_MS = 30_000;
/** A catch-up that keeps failing for its own reasons lets the site go on after this many tries. */
const TRIES = 3;

const works = clockWork({
  db, rankedPool, beforeDraftStart, lookup: lookupPlayerFacts, fun: funDeps,
  cronOf: (job) => listJobSpecs().find((s) => s.name === job)?.cron ?? null,
  runJob: async (job, atMs) => {
    const r = await runJobNow(job, "catchup", atMs);
    if (r.status === "fail") throw new Error(r.error ?? "failed");
  },
});

const siteUrl = process.env.PUBLIC_SITE_URL;
export const waker = createWaker({
  db, siteUrl: siteUrl ?? "", secret: process.env.WAKE_SECRET,
  nextDue: (nowMs) => nextDue(db, works, nowMs),
  ...(siteUrl ? {} : { visit: async () => undefined }),
});

let beat: NodeJS.Timeout | null = null;
/** A backup is being put back: when the site was last up is the backup's to say, so what came due since is caught up. */
let paused = false;
export const pauseBeat = (on: boolean): void => { paused = on; };
const noteUp = async () => {
  if (paused) return;
  await markUp().catch((e) => console.warn("[sleep] could not note that the site is up:", e instanceof Error ? e.message : e));
  await waker.refresh();
  await saveTraffic().catch((e) => console.warn("[health] this minute's traffic was not saved:", e instanceof Error ? e.message : e));
};

/** While the database cannot be reached there is nothing to catch up from, so it waits for it. */
async function catchUpWhenReachable(): Promise<void> {
  for (let tries = 1; ; tries++) {
    try {
      await catchUp({ db, works, ...(await lastRuns()), loadResults: loadMissedResults, doneBefore: (ms) => markUp(ms - 1) });
      return;
    } catch (e) {
      if (!isTransientDbError(e) && tries >= TRIES) throw e;
      console.warn(`[catch-up] trying again in ${RETRY_MS / 1000} s:`, e instanceof Error ? e.message : e);
      await new Promise((r) => setTimeout(r, RETRY_MS));
    }
  }
}

/** `caughtUp` is called once nothing is owed any more, before the workers start. */
export async function startClockWork(opts: { workers: boolean; caughtUp: () => void }): Promise<void> {
  await startAllJobs({
    modules: SITE_JOB_MODULES,
    loadRunLog: async () => ({ recordJobRun, lastSuccessfulJobStarts: async () => (await lastRuns()).lastOk }),
    catchUp: catchUpWhenReachable,
  });
  opts.caughtUp();
  if (opts.workers) await startLeagueWorkers();
  await noteUp();
  beat = setInterval(() => void noteUp(), BEAT_MS);
}

/** As the server stops: the last word on when it was up and when it is next needed. */
export async function stopClockWork(): Promise<void> {
  if (!beat) return; // Still catching up: what was missed has to stay missed.
  clearInterval(beat);
  beat = null;
  await noteUp();
}
