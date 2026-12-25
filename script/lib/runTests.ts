/**
 * Runs test files, sharing processes where they can (see runTests). `npm run test:affected` hands it the files a branch
 * can break; the league site's own repo hands it every test it has.
 */
import { spawn } from "child_process";
import { existsSync, readFileSync, rmSync } from "fs";
import os from "os";
import path from "path";
import { pathToFileURL } from "url";
import { lanes, needsOwnProcess, shardOf } from "./testProcesses";

const ROOT = process.cwd();
const read = (file: string): string => readFileSync(path.join(ROOT, file), "utf8");

function runNode(extraArgs: string[], files: string[]): Promise<number> {
  const args = [
    "--import",
    "tsx",
    "--test",
    "--experimental-test-module-mocks",
    // The nightly report reads this format, and Node 22 picks another one when output goes to a file.
    "--test-reporter=spec",
    ...extraArgs,
    ...files,
  ];
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: "postgres://test:test@127.0.0.1:1/test" },
  });
  return new Promise((resolve) => child.on("exit", (code) => resolve(code ?? 1)));
}

/** One run after another; the first failing exit code, or 0. */
async function runSeries(extraArgs: string[], runs: string[][]): Promise<number> {
  let failed = 0;
  for (const run of runs) {
    const code = await runNode(extraArgs, run);
    if (code !== 0 && failed === 0) failed = code;
  }
  return failed;
}

// Most test files one process takes: bounds its memory and keeps a Windows command line short.
const MOST_PER_RUN = 150;
const FAILED_FILES_REPORTER = pathToFileURL(path.join(ROOT, "script", "lib", "failedFilesReporter.mjs")).href;
let sharedRuns = 0;

/**
 * A run of shared files. A file that fails there runs again in a process of its own,
 * and that verdict is the one that counts, so sharing never fails a PR that a
 * process per file would pass. Some modules keep state for the life of a process
 * (a schema probe's answers, read caches), which a file can lean on without saying
 * so. A file that passes alone is named, to mark `test-isolation: own-process`.
 */
async function runShared(run: string[], perFile: string[]): Promise<{ code: number; passedAlone: string[] }> {
  const out = path.join(os.tmpdir(), `fr-failed-files-${process.pid}-${++sharedRuns}.txt`);
  rmSync(out, { force: true });
  const code = await runNode(
    ["--experimental-test-isolation=none", "--test-reporter-destination=stdout", `--test-reporter=${FAILED_FILES_REPORTER}`, `--test-reporter-destination=${out}`],
    run,
  );
  if (code === 0) return { code, passedAlone: [] };
  const named = new Set(
    existsSync(out) ? readFileSync(out, "utf8").split(/\r?\n/).filter(Boolean).map((f) => path.resolve(f)) : [],
  );
  rmSync(out, { force: true });
  // A crash, or a failure outside any listed file, names nothing to retry: the whole run goes again.
  const failed = run.filter((f) => named.has(path.resolve(ROOT, f)));
  const again = failed.length > 0 ? failed : run;
  console.log(`\n${again.length} test file(s) failed in a shared process; running them again, each in its own.`);
  const alone = await runNode(perFile, again);
  return alone === 0 ? { code: 0, passedAlone: again } : { code: alone, passedAlone: [] };
}

/**
 * What each test file costs, in seconds, for sharing the work out. slowTests.json names the few that take 5 seconds or
 * more; the rest weigh what a typical file of their kind takes. An out-of-date number only makes the parts less even.
 */
const SLOW_TESTS = path.join(ROOT, "script", "lib", "slowTests.json");
const OWN_PROCESS_SECONDS = 1.5;
const SHARED_SECONDS = 0.5;

function weigher(isolate: boolean): (file: string) => number {
  const slow: Record<string, number> = existsSync(SLOW_TESTS) ? JSON.parse(readFileSync(SLOW_TESTS, "utf8")) : {};
  return (file) => slow[file] ?? (isolate || needsOwnProcess(read(file)) ? OWN_PROCESS_SECONDS : SHARED_SECONDS);
}

/**
 * Shared processes (Dec 2026). Loading a test file's imports through tsx costs far
 * more than its tests: a hosted-league test loads about 500 modules, 18 of its 24
 * seconds. So most files run in long-lived processes
 * (`--experimental-test-isolation=none`) that load each module once, one lane of
 * them per worker, and only the files that need a fresh process (needsOwnProcess)
 * get one each, as every file did before. `--isolate` runs every file in its own
 * process again.
 */
export async function runTests(targets: string[], concurrency: number, shard: string | null, isolate: boolean): Promise<number> {
  // Children inherit the lower priority, so the test workers do too.
  try {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // Not permitted on some systems; run at normal priority.
  }
  const weigh = weigher(isolate);
  const files = shardOf(targets, shard, weigh);
  const perFile = [`--test-concurrency=${concurrency}`];
  if (isolate) return runSeries(perFile, lanes(files, 1, MOST_PER_RUN)[0] ?? []);

  const own = files.filter((f) => needsOwnProcess(read(f)));
  const ownSet = new Set(own);
  const shared = lanes(files.filter((f) => !ownSet.has(f)), concurrency, MOST_PER_RUN, weigh);
  console.log(`${files.length - own.length} test files in ${shared.length} shared lanes, ${own.length} in processes of their own.`);
  const passedAlone: string[] = [];
  const codes = await Promise.all(
    shared.map(async (runs) => {
      let failed = 0;
      for (const run of runs) {
        const result = await runShared(run, perFile);
        passedAlone.push(...result.passedAlone);
        if (result.code !== 0 && failed === 0) failed = result.code;
      }
      return failed;
    }),
  );
  codes.push(await runSeries(perFile, lanes(own, 1, MOST_PER_RUN)[0] ?? []));
  if (passedAlone.length > 0) {
    const note = `Passed in a process of their own after failing in a shared one (mark them \`test-isolation: own-process\`): ${passedAlone.join(", ")}`;
    console.log(process.env.GITHUB_ACTIONS ? `::warning::${note}` : `\n${note}`);
  }
  return codes.find((c) => c !== 0) ?? 0;
}
