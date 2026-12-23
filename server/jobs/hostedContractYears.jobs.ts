/**
 * Set Contract Years and the contract offseason: every hour, each deal won at an auction whose team did not pick
 * its years by its league's deadline becomes the 1-year deal it already is (contract_type standard), logged once per league. The
 * owner is server/hosted/contractMode.ts finalizeContractYears; every read already counts such a deal as one year, so an
 * hour's wait changes nothing a team sees except the Set Years panel's list. Then runContractOffseason
 * (server/hosted/contractOffseason.ts): a closed Decision Window lets go every undecided deal, and its notices and the
 * Roster Deadline's go out once each. Step 2b (each off unless the league turns it on): a closed arbitration window lands
 * its raises (server/hosted/arbitration.ts runArbitration). Restricted free agency (server/hosted/contractRfa.ts runRfa)
 * left the rules in v2: no league runs it now (resolveContracts answers the switch off), so its step finds nothing to do.
 */
import { db } from "../db";
import { registerJob } from "./registry";
import { finalizeContractYears } from "../hosted/contractMode";
import { runContractOffseason } from "../hosted/contractOffseason";
import { runArbitration } from "../hosted/arbitration";
import { runRfa } from "../hosted/contractRfa";
import { clockNow } from "../lib/clock";

export const HOSTED_CONTRACT_YEARS_JOB = "hosted-contract-years";
export const HOSTED_CONTRACT_YEARS_CRON = "25 * * * *";

export function registerHostedContractYearsJobs(): void {
  registerJob({
    name: HOSTED_CONTRACT_YEARS_JOB,
    cron: HOSTED_CONTRACT_YEARS_CRON,
    timeoutMs: 5 * 60 * 1000,
    // Safe to run any number of times: a deal's years are set once, and a set deal is never touched.
    catchUp: true,
    run: async () => {
      const r = await finalizeContractYears(db as any, clockNow());
      if (r.players) console.log(`[contract-years] ${r.players} deal(s) in ${r.leagues} league(s) signed for 1 year when their time to pick years passed`);
      // Step 2: the Decision Window's close lets go what is undecided; the offseason's notices go out.
      const o = await runContractOffseason(db as any, clockNow());
      if (o.letGo || o.notices) console.log(`[contract-offseason] ${o.letGo} let go, ${o.notices} notice(s) in ${o.leagues} contract league(s)`);
      // Step 2b: arbitration's close and restricted free agency's 24-hour matches.
      const a = await runArbitration(db as any, clockNow());
      if (a.raised) console.log(`[arbitration] ${a.raised} salary raise(s) landed in ${a.leagues} league(s)`);
      const f = await runRfa(db as any, clockNow());
      if (f.picks || f.notices) console.log(`[contract-rfa] ${f.picks} pick(s) taken, ${f.notices} notice(s) in ${f.leagues} league(s)`);
      return { ...r, offseason: o, arbitration: a, rfa: f };
    },
  });
}
