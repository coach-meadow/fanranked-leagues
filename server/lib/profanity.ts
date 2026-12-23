/**
 * The hosted routes' profanity refusal over the shared screen (shared/hosted/profanity.ts, W024), which holds the word
 * list, the folding and the message.
 */
import { DraftEngineError } from "../hosted/core/errors";
import { languageProblem } from "../../shared/hosted/profanity";

/** Throws DraftEngineError("profanity") so the hosted routes answer 409 with a clean message. */
export function assertClean(name: string, what = "That name") {
  const problem = languageProblem(name, what);
  if (problem) throw new DraftEngineError("profanity", problem);
}
