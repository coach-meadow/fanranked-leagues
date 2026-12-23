/**
 * The refusal chat safety throws (App Review Guideline 1.2), on its own so the engines that guard a write
 * (chatSuspension.ts, called from board.ts, draftEngine.ts and commish.ts; the word filter, called from
 * transactionEngine.ts and commish.ts) can throw it without importing chatSafety.ts, which imports them. chatSafety.ts
 * re-exports these names, so every existing import keeps working.
 */
import { chatLanguageProblem } from "@shared/hosted/profanity";

/** A refusal with its own status and body: engineErrors in hosted.routes.ts sends it as is. */
export class ChatSafetyError extends Error {
  constructor(readonly status: number, readonly body: { error: string; code?: string }) {
    super(body.error);
    this.name = "ChatSafetyError";
  }
}

/** HTTP status and body for a chat safety refusal, or null when the error is not one. */
export const chatSafetyResponse = (e: unknown) => (e instanceof ChatSafetyError ? { status: e.status, body: e.body } : null);

/** The word filter (shared/hosted/profanity.ts): refuses text with a slur or sexual violence, 422, and the line says why. */
export function assertChatClean(text: string): void {
  const problem = chatLanguageProblem(text);
  if (problem) throw new ChatSafetyError(422, { error: problem, code: "chat_refused" });
}
