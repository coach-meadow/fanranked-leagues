/**
 * League message board and polls (dynasty build plan 7.1). Pure: post and
 * poll validation, and the poll tally.
 */
export interface Poll { question: string; options: string[]; multi: boolean; closesAt: string | null }

export const TITLE_MAX = 120, BODY_MAX = 4000, OPTION_MAX = 80, OPTIONS_MAX = 8;

export function validatePost(v: any, isThread: boolean): string | null {
  if (v == null || typeof v !== "object") return "post must be an object";
  const body = String(v.body ?? "").trim();
  if (!body && !(isThread && v.poll)) return "write something";
  if (body.length > BODY_MAX) return `posts run up to ${BODY_MAX} characters`;
  if (isThread) {
    const title = String(v.title ?? "").trim();
    if (!title && !v.poll?.question) return "a thread needs a title";
    if (title.length > TITLE_MAX) return `titles run up to ${TITLE_MAX} characters`;
    if (v.poll != null) { const p = validatePoll(v.poll); if (p) return p; }
  } else if (v.poll != null) return "polls go on the thread, not a reply";
  return null;
}

/** Every word a post puts on the board, for the chat filter: title, body and any poll. */
export function postWords(v: any): string {
  const poll = v?.poll;
  return [v?.title, v?.body, poll?.question, ...(Array.isArray(poll?.options) ? poll.options : [])].filter((s) => typeof s === "string").join("\n");
}

export function validatePoll(v: any): string | null {
  if (v == null || typeof v !== "object") return "poll must be an object";
  if (typeof v.question !== "string" || v.question.trim().length < 2 || v.question.length > TITLE_MAX) return "a poll needs a question";
  if (!Array.isArray(v.options) || v.options.length < 2 || v.options.length > OPTIONS_MAX) return `a poll needs 2 to ${OPTIONS_MAX} options`;
  if (v.options.some((o: any) => typeof o !== "string" || !o.trim() || o.length > OPTION_MAX)) return "every option needs text";
  if (new Set(v.options.map((o: string) => o.trim().toLowerCase())).size !== v.options.length) return "options repeat";
  if (v.multi != null && typeof v.multi !== "boolean") return "multi must be true or false";
  if (v.closesAt != null && (typeof v.closesAt !== "string" || Number.isNaN(Date.parse(v.closesAt)))) return "closesAt must be a date";
  return null;
}

export function normalizePoll(v: any): Poll {
  return { question: String(v.question).trim(), options: v.options.map((o: string) => o.trim()), multi: v.multi === true, closesAt: v.closesAt ? new Date(v.closesAt).toISOString() : null };
}

/** Printed in place of the board until its tables are in (migration 0070). */
export const BOARD_OFF_LINE = "The message board starts once the database is updated.";
/** Printed on a board with no threads. */
export const BOARD_EMPTY_LINE = "Nothing posted yet. Start a thread or a poll.";

/** The name a post shows under: the one it was saved with, else "A manager". */
export const boardAuthorName = (displayName: string | null | undefined): string => displayName ?? "A manager";

/** A thread's heading: its title, else its poll's question (a thread saved before titles were required). */
export const boardThreadTitle = (t: { title?: string | null; poll?: { question?: string } | null }): string => t.title ?? t.poll?.question ?? "Thread";

export const pollOpen = (poll: Poll | null | undefined, nowMs = Date.now()) => !!poll && (poll.closesAt == null || Date.parse(poll.closesAt) > nowMs);

export interface PollTally { counts: number[]; total: number; voters: number; mine: number[]; leader: number | null; pct: number[] }

/** Votes as (userId, optionIdx) pairs. */
export function tallyPoll(poll: Poll, votes: { userId: string; optionIdx: number }[], me: string | null): PollTally {
  const counts = poll.options.map(() => 0);
  const voters = new Set<string>();
  for (const v of votes) { if (v.optionIdx >= 0 && v.optionIdx < counts.length) { counts[v.optionIdx]++; voters.add(v.userId); } }
  const total = counts.reduce((a, b) => a + b, 0);
  const max = Math.max(...counts, 0);
  const leader = max > 0 ? counts.indexOf(max) : null;
  return { counts, total, voters: voters.size, mine: me ? votes.filter((v) => v.userId === me).map((v) => v.optionIdx) : [], leader, pct: counts.map((c) => (voters.size ? Math.round((c / voters.size) * 100) : 0)) };
}
