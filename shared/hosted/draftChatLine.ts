/**
 * A draft room chat line before it is stored (FR-SOC-1), pure: what POST /api/hosted/drafts/:id/chat checks, and the
 * name the line carries. The website's route and the app's (server/mobile/appDraftWrites.ts) both read it. Moved out of
 * the website route unchanged. The word filter runs after this (server/hosted/chatSafety.ts assertChatClean).
 */
import { chatAuthorName } from "./leagueChat";
import { outsideRulesIfAny } from "./outsideRules";

/** The longest line the room keeps; a longer one is cut, not refused. */
export const DRAFT_CHAT_MAX = 500;

/** The line as stored (trimmed, cut to DRAFT_CHAT_MAX), or why it cannot be sent: empty, or not one of a football room's Quick Chat lines. */
export function draftChatLine(settings: unknown, raw: unknown): { body: string; problem: null } | { body: null; problem: string } {
  const body = String(raw ?? "").trim().slice(0, DRAFT_CHAT_MAX);
  if (!body) return { body: null, problem: "Empty message" };
  const roomChat = outsideRulesIfAny()?.chatProblem(settings, body);
  if (roomChat) return { body: null, problem: roomChat };
  return { body, problem: null };
}

/** The name a line carries into the room's stream: league chat's rule (shared/hosted/leagueChat.ts chatAuthorName). */
export const draftChatName = chatAuthorName;
