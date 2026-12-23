// A site's own catch-up (JobSite.catchUp) goes before anything the clock starts. In a file of its own: startAllJobs runs
// once a process.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { registerJob, runJobNow, startAllJobs, stopAllJobs } from "./registry";

after(() => stopAllJobs());
const until = async (seen: () => boolean) => { for (let i = 0; i < 500 && !seen(); i++) await new Promise((r) => setTimeout(r, 10)); };

test("interval runs wait for the site's catch-up, then go on as usual", async () => {
  const ran: string[] = [];
  let finish = () => {};
  const catching = new Promise<void>((resolve) => { finish = resolve; });
  const job = (name: string) => registerJob({ name, intervalMs: 20, run: async () => { ran.push(name); } });
  const started = startAllJobs({
    modules: [["test", async () => { job("caught-up"); job("waiting"); }]],
    catchUp: async () => { await catching; await runJobNow("caught-up", "catchup"); ran.push("done"); },
  });
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(ran.length, 0, "nothing runs while the site catches up");
  finish();
  await started;
  assert.equal(ran.slice(0, 2).join(), "caught-up,done");
  await until(() => ran.includes("waiting") && ran.filter((n) => n === "caught-up").length > 1);
  assert.ok(ran.includes("waiting"), "the one the catch-up did not run goes next");
  assert.ok(ran.filter((n) => n === "caught-up").length > 1, "and both go on as usual");
});
