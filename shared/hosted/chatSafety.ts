import { siteName } from "../../league-site/identity";
/**
 * Chat safety (App Review Guideline 1.2, Nov 6 2026): Apple wants filtering, reporting and blocking on anything users
 * write. Pure rules here: what can be reported and blocked, and what a blocked line turns into on the draft stream.
 * The word filter is shared/hosted/profanity.ts; the I/O around these rules is server/hosted/chatSafety.ts.
 */

/** Who wrote a FanRanked line in a league or draft chat. */
export const SYSTEM_USER = "system";

export const REPORT_KINDS = ["league_chat", "draft_chat", "board_post"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const REPORT_KIND_LABEL: Record<ReportKind, string> = { league_chat: "League Chat", draft_chat: "Draft Chat", board_post: "Board Post" };
export const isReportKind = (v: unknown): v is ReportKind => REPORT_KINDS.includes(v as ReportKind);

export const REPORT_REASONS = [
  { id: "harassment", label: "Harassment" },
  { id: "hate", label: "Hate Speech" },
  { id: "sexual", label: "Sexual Content" },
  { id: "spam", label: "Spam" },
  { id: "other", label: "Something Else" },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]["id"];
export const isReportReason = (v: unknown): v is ReportReason => REPORT_REASONS.some((r) => r.id === v);
export const reportReasonLabel = (id: string): string => REPORT_REASONS.find((r) => r.id === id)?.label ?? id;

export const REPORT_NOTE_MAX = 500;
export const USER_ID_MAX = 64;

export type ReportStatus = "open" | "removed" | "dismissed";
export const REPORT_STATUSES: readonly ReportStatus[] = ["open", "removed", "dismissed"];
/** The admin list's filter: one status, or every report (open first). */
export type ReportFilter = ReportStatus | "all";
/** The filter a request asked for; anything else reads as open, the list the admin acts on. */
export const reportFilterOf = (v: unknown): ReportFilter => (v === "all" || REPORT_STATUSES.includes(v as ReportStatus) ? (v as ReportFilter) : "open");
/** The admin page a report's email links to (client/src/pages/admin/adminSections.ts, section "chat-reports"). */
export const CHAT_REPORTS_ADMIN_PATH = "/admin/chat-reports";
export const REPORT_RESOLUTIONS = { dismiss: "dismissed", remove: "removed" } as const;
export type ReportResolution = keyof typeof REPORT_RESOLUTIONS;
export const isReportResolution = (v: unknown): v is ReportResolution => v === "dismiss" || v === "remove";

/** The trouble with a report's fields, or null. */
export function reportInputProblem(v: any): string | null {
  if (!isReportKind(v?.contentKind)) return "Report a league chat message, a draft chat message or a board post";
  if (typeof v?.contentId !== "string" || !v.contentId) return "Say which message to report";
  if (!isReportReason(v?.reason)) return "Pick a reason";
  if (v?.note != null && (typeof v.note !== "string" || v.note.trim().length > REPORT_NOTE_MAX)) return `Notes run up to ${REPORT_NOTE_MAX} characters`;
  return null;
}

/** Why this user cannot report this author's content, or null. */
export function reportTargetProblem(reporterId: string, authorId: string): string | null {
  if (authorId === SYSTEM_USER) return `That line comes from ${siteName()}, not a manager`;
  return authorId === reporterId ? "You cannot report your own message" : null;
}

/** Why this user cannot block that one, or null. */
export function blockProblem(blockerId: string, blockedId: unknown): string | null {
  if (typeof blockedId !== "string" || !blockedId || blockedId.length > USER_ID_MAX) return "Say who to block";
  if (blockedId === SYSTEM_USER) return `${siteName()} lines cannot be blocked`;
  return blockedId === blockerId ? "You cannot block yourself" : null;
}

/** A draft chat line the reader blocked: the event keeps its number and says nothing. */
export const CHAT_HIDDEN_EVENT = "chat_hidden";
/** A draft chat line a commissioner or an admin took down. Payload: { messageId }. */
export const CHAT_REMOVED_EVENT = "chat_removed";

/**
 * The draft event as this reader gets it. A blocked line is masked, not dropped: the room reads the whole draft again
 * on a skipped event number (client/src/pages/hosted/fun/draftCacheSync.ts), and a chatty blocked manager should not
 * cost that on every line.
 */
export function maskBlockedEvent<E extends { type: string; payload?: any }>(ev: E, hidden: ReadonlySet<string>): E {
  return ev.type === "chat" && hidden.has(ev.payload?.userId) ? { ...ev, type: CHAT_HIDDEN_EVENT, payload: {} } : ev;
}

// ── Suspension (App Review Guideline 1.2, Nov 8 2026) ────────────────────────

/** What a suspended member hears when they write anything others read. */
export const SUSPENDED_MESSAGE = "Your account can't post messages right now. If you think this is a mistake, tell whoever runs this site.";
export const SUSPENDED_CODE = "suspended";

/** Why this admin cannot suspend that user, or null. */
export function suspendProblem(adminId: string, userId: unknown): string | null {
  if (typeof userId !== "string" || !userId || userId.length > USER_ID_MAX) return "Say who to suspend";
  if (userId === SYSTEM_USER) return `${siteName()} lines come from no account`;
  return userId === adminId ? "You cannot suspend yourself" : null;
}

/** An optional note with words in it, read as the trade engine reads one (String, trimmed): an empty note says nothing. */
export const hasWords = (note: unknown): boolean => String(note ?? "").trim().length > 0;
