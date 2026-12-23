/**
 * The Ask log on the server, over the rules in shared/hosted/settingsAskLog.ts: recording what each
 * Ask question, change request and Describe Your League fill came to. The admin's list of them is ./settingsAskLogList.ts.
 *
 * Probed on migration 0123 (hand-applied, like every migration). Until it runs nothing is recorded and the list says
 * ready: false. The Ask box never depends on the log: a missing table or a failed write leaves the answer as it was.
 */
import { settingsAskLog, SETTINGS_ASK_LOG_TABLE } from "@shared/models/settingsAskLog";
import { ASK_LOG_SKIPPED_CODES, askLogQuestion, type AskLogPlace, type AskLogResult } from "@shared/hosted/settingsAskLog";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { tableExists } from "./schemaProbe";

export const askLogReady = (db: HostedDb): Promise<boolean> => tableExists(db, SETTINGS_ASK_LOG_TABLE);

export interface AskLogEntry extends AskLogResult {
  place: AskLogPlace;
  leagueId: string | null;
  question: string;
}

/** One row. Never throws: the answer has already been worked out, and the log must not cost the person it. */
export async function recordAsk(db: HostedDb, entry: AskLogEntry): Promise<void> {
  try {
    if (!(await askLogReady(db))) return;
    await (db as any).insert(settingsAskLog).values({
      place: entry.place,
      leagueId: entry.leagueId,
      question: entry.question,
      outcome: entry.outcome,
      answer: entry.answer,
      settings: entry.settings,
    });
  } catch (e) {
    console.warn("[ask-log] could not record a question:", (e as Error)?.message ?? e);
  }
}

/**
 * Runs one Ask call and records what it came to: `summarize` for a reply, Failed with the reason for an error (then
 * the error goes on to the person as before). A question refused before the model is asked is not recorded.
 */
export async function withAskLog<T>(
  db: HostedDb,
  where: { place: AskLogPlace; leagueId?: string | null; question: unknown },
  run: () => Promise<T>,
  summarize: (out: T) => AskLogResult,
): Promise<T> {
  const base = { place: where.place, leagueId: where.leagueId ?? null, question: askLogQuestion(where.question) };
  let out: T;
  try {
    out = await run();
  } catch (e) {
    const code = e instanceof DraftEngineError ? e.code : null;
    if (!code || !ASK_LOG_SKIPPED_CODES.includes(code)) {
      await recordAsk(db, { ...base, outcome: "failed", answer: String((e as Error)?.message ?? e).slice(0, 2000), settings: [] });
    }
    throw e;
  }
  await recordAsk(db, { ...base, ...summarize(out) });
  return out;
}
