/** Where the setup stands, read from the site itself rather than remembered, so it can never say something untrue. */
import { count, desc } from "drizzle-orm";
import { players } from "../../../shared/schema";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import { addressProblem } from "../../../shared/hosted/siteHealth";
import { SETUP_OPTIONS } from "../../../shared/hosted/setupOptions";
import { SETUP_STEPS, type SetupStep, type SetupStepId } from "../../../shared/hosted/siteSetup";
import { db } from "../../../server/db";
import { readPlayerLoad } from "../../../server/players/loadProgress";
import { siteSettings } from "../settings";
import { valueSettings, type ValueChoice } from "../values/store";
import { noticesResult } from "./notices";

/** What the setup calls each choice. */
export const valuesTitle = (choice: ValueChoice): string => SETUP_OPTIONS.values.find((o) => o.id === choice)!.title;

/** `built`: the database has its tables. Before that there is nothing to read. */
export async function setupSteps(built: boolean): Promise<SetupStep[]> {
  const address = process.env.PUBLIC_SITE_URL!, problem = addressProblem(address);
  const results: Partial<Record<SetupStepId, string>> = { online: `${new URL(address).host}${problem ? `. ${problem}` : ""}`, yours: "Confirmed" };
  if (built) {
    const { adminEmails, name, choices } = siteSettings();
    const [load, [loaded], values, [league]] = await Promise.all([
      readPlayerLoad(), db.select({ n: count() }).from(players), valueSettings(),
      db.select({ name: hostedLeagues.name }).from(hostedLeagues).orderBy(desc(hostedLeagues.createdAt)).limit(1),
    ]);
    results.database = "Every table created";
    if (adminEmails[0]) results.signIn = adminEmails[0];
    // A later day's refresh that is running or failed does not undo the first load.
    if (load.finishedAt && loaded.n > 0) results.players = `${loaded.n.toLocaleString("en-US")} players`;
    if (choices.steps?.values) results.values = valuesTitle(values.source);
    if (choices.steps?.name && name) results.name = name;
    if (choices.steps?.notices) results.notices = noticesResult();
    if (league) results.league = league.name;
  }
  return SETUP_STEPS.map(({ id }) => ({ id, done: results[id] !== undefined, result: results[id] ?? null }));
}
