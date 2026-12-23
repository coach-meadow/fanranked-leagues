import { siteAddress } from "../../league-site/identity";
/**
 * Chat safety I/O (App Review Guideline 1.2, Nov 6 2026), over the rules in shared/hosted/chatSafety.ts and the word
 * filter in shared/hosted/profanity.ts: reports and the email they send, blocks, who a reader's blocks hide, and
 * taking a message down. The admin's side, the reports list and suspending a member, is ./chatReports.ts.
 *
 * Probed on migration 0118 (hand-applied, like every migration). Until it runs nobody's lines are hidden, the writes
 * answer 503 {"error":"not_ready"} and the lists say ready: false. Chat itself never depends on these tables: a missing
 * table or a failed read hides nobody. Taking a message down and the word filter use no new table, so they work today.
 */
import { and, desc, eq, inArray, notInArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { escapeHtml } from "@shared/escapeHtml";
import {
  REPORT_KIND_LABEL, blockProblem, reportInputProblem, reportReasonLabel, reportTargetProblem,
  type ReportKind, type ReportReason,
} from "@shared/hosted/chatSafety";
import { isUuid } from "@shared/uuid";
import { hostedBoardPosts } from "@shared/models/hostedBoard";
import { CHAT_REPORTS_TABLE, USER_BLOCKS_TABLE, hostedChatReports, hostedUserBlocks } from "@shared/models/hostedChatSafety";
import { hostedLeagueChat } from "@shared/models/hostedLeagueChat";
import { hostedDraftChat, hostedDrafts, hostedLeagueAudit, hostedNotifications } from "@shared/models/hostedLeagues";
import { etDate } from "@shared/hosted/etTime";
import { REPORTS_PAGE, reportsAddress } from "../email/brand";
import { sendEmail } from "../email/resend";
import { clockNow } from "../lib/clock";
import { boardOn, removePost } from "./board";
import { ChatSafetyError } from "./chatSafetyError";
import { removeChatMessage } from "./draftEngine";
import type { HostedDb } from "./core/db";
import { pushHiddenUsers } from "./draftStream";
import { managerNames } from "./managerNames";
import { isSample } from "./leagueViewer";
import { columnExists, tableExists } from "./schemaProbe";
import { discordInBackground, unmirrorChat } from "./discord";
import { isTeamManager } from "../../shared/hosted/coManagers";

const SITE = `${siteAddress()}`;

export { ChatSafetyError, assertChatClean, chatSafetyResponse } from "./chatSafetyError";
export const refuse = (status: number, error: string, code: string) => new ChatSafetyError(status, { error, code });
export const notReady = () => new ChatSafetyError(503, { error: "not_ready" });

export const chatSafetyReady = async (db: HostedDb): Promise<boolean> =>
  (await tableExists(db, CHAT_REPORTS_TABLE)) && (await tableExists(db, USER_BLOCKS_TABLE));

// ── Who a reader's blocks hide ───────────────────────────────────────────────

/** Chat never waits on these tables: a missing table or a failed read hides nobody. */
async function blockRows<T>(db: HostedDb, read: () => Promise<T[]>): Promise<T[]> {
  try {
    return (await chatSafetyReady(db)) ? await read() : [];
  } catch (e: any) {
    console.warn("[chat-safety] blocks read:", e?.message ?? e);
    return [];
  }
}

/** The users this reader blocked. Empty until migration 0118 is applied. */
export async function hiddenUsersFor(db: HostedDb, userId: string): Promise<ReadonlySet<string>> {
  const rows = await blockRows<{ blockedUserId: string }>(db, () => (db as any).select({ blockedUserId: hostedUserBlocks.blockedUserId }).from(hostedUserBlocks).where(eq(hostedUserBlocks.blockerUserId, userId)));
  return new Set(rows.map((r) => r.blockedUserId));
}

/** Which of these users blocked the author: an @mention from someone you blocked never reaches you. */
export async function blockersAmong(db: HostedDb, authorId: string, userIds: string[]): Promise<string[]> {
  if (!userIds.length) return [];
  const rows = await blockRows<{ blockerUserId: string }>(db, () => (db as any).select({ blockerUserId: hostedUserBlocks.blockerUserId }).from(hostedUserBlocks)
    .where(and(eq(hostedUserBlocks.blockedUserId, authorId), inArray(hostedUserBlocks.blockerUserId, userIds))));
  return rows.map((r) => r.blockerUserId);
}

/** `where` for a chat read: leaves out the reader's blocked users. Undefined, so no filter, when there are none. */
export const notHidden = (userIdColumn: AnyPgColumn, hidden: ReadonlySet<string>): SQL | undefined =>
  hidden.size ? notInArray(userIdColumn, Array.from(hidden)) : undefined;

// ── Content, by kind ─────────────────────────────────────────────────────────

interface Content { userId: string; displayName: string | null; text: string; draftId?: string }

/** A message or post in this league, or null. Ids from outside the league read as not there. */
async function findContent(db: HostedDb, leagueId: string, kind: ReportKind, id: string): Promise<Content | null> {
  if (!isUuid(id)) return null;
  const d = db as any;
  if (kind === "league_chat") {
    const [m] = await d.select({ userId: hostedLeagueChat.userId, displayName: hostedLeagueChat.displayName, body: hostedLeagueChat.body }).from(hostedLeagueChat)
      .where(and(eq(hostedLeagueChat.id, id), eq(hostedLeagueChat.leagueId, leagueId)));
    return m ? { userId: m.userId, displayName: m.displayName, text: m.body } : null;
  }
  if (kind === "draft_chat") {
    const [m] = await d.select({ userId: hostedDraftChat.userId, body: hostedDraftChat.body, draftId: hostedDraftChat.draftId }).from(hostedDraftChat)
      .innerJoin(hostedDrafts, eq(hostedDrafts.id, hostedDraftChat.draftId))
      .where(and(eq(hostedDraftChat.id, id), eq(hostedDrafts.leagueId, leagueId)));
    return m ? { userId: m.userId, displayName: null, text: m.body, draftId: m.draftId } : null;
  }
  if (!(await boardOn(db))) return null;
  const [p] = await d.select({ userId: hostedBoardPosts.userId, displayName: hostedBoardPosts.displayName, title: hostedBoardPosts.title, body: hostedBoardPosts.body }).from(hostedBoardPosts)
    .where(and(eq(hostedBoardPosts.id, id), eq(hostedBoardPosts.leagueId, leagueId)));
  return p ? { userId: p.userId, displayName: p.displayName, text: [p.title, p.body].filter(Boolean).join("\n") } : null;
}

/** The author has a line in this league, in any of its chats. */
async function authoredIn(db: HostedDb, leagueId: string, userId: string): Promise<boolean> {
  const d = db as any;
  const [chat] = await d.select({ id: hostedLeagueChat.id }).from(hostedLeagueChat).where(and(eq(hostedLeagueChat.leagueId, leagueId), eq(hostedLeagueChat.userId, userId))).limit(1);
  if (chat) return true;
  const [line] = await d.select({ id: hostedDraftChat.id }).from(hostedDraftChat).innerJoin(hostedDrafts, eq(hostedDrafts.id, hostedDraftChat.draftId))
    .where(and(eq(hostedDrafts.leagueId, leagueId), eq(hostedDraftChat.userId, userId))).limit(1);
  if (line) return true;
  if (!(await boardOn(db))) return false;
  const [post] = await d.select({ id: hostedBoardPosts.id }).from(hostedBoardPosts).where(and(eq(hostedBoardPosts.leagueId, leagueId), eq(hostedBoardPosts.userId, userId))).limit(1);
  return !!post;
}

// ── Taking a message down ────────────────────────────────────────────────────

/**
 * The one way a message comes down, for a commissioner and for a resolved report: a board post through the board's own
 * removePost (its replies and votes go too), a draft line through the draft engine (its event log loses the words), a
 * league line here with any @mention notice carrying its words. False when it is already gone. A league line's copy in
 * the league's Discord comes down with it (in the background, best effort): the copy FanRanked posted, or the member's
 * own message when the line was written in Discord. Board and draft lines already posted to Discord stay there.
 */
export async function removeContent(db: HostedDb, input: { leagueId: string; kind: ReportKind; contentId: string; actorUserId: string; via: "commissioner" | "report" }): Promise<boolean> {
  const { leagueId, kind, contentId, actorUserId, via } = input;
  const d = db as any;
  const content = await findContent(db, leagueId, kind, contentId);
  if (!content) return false;
  if (kind === "board_post") {
    await removePost(db, leagueId, contentId, { userId: actorUserId, displayName: null, isCommissioner: true });
    return true;
  }
  if (kind === "draft_chat") await removeChatMessage(db, content.draftId!, contentId);
  else {
    // Read before the row goes: a line written in Discord carries that message's id (migration 0086, probed).
    const discordMessageId = (await columnExists(db, "hosted_league_chat", "discord_message_id"))
      ? ((await d.execute(sql`select discord_message_id from hosted_league_chat where id = ${contentId}::uuid`).then((r: any) => (r?.rows ?? r ?? [])[0]?.discord_message_id).catch(() => null)) ?? null)
      : null;
    // And its chat channel (migration 0125, probed): a member's own Discord message is found in that channel's pair.
    const channelId: string | null | undefined = (await columnExists(db, "hosted_league_chat", "channel_id"))
      ? ((await d.execute(sql`select channel_id from hosted_league_chat where id = ${contentId}::uuid`).then((r: any) => (r?.rows ?? r ?? [])[0]?.channel_id).catch(() => undefined)) ?? null)
      : undefined;
    await d.delete(hostedLeagueChat).where(and(eq(hostedLeagueChat.id, contentId), eq(hostedLeagueChat.leagueId, leagueId)));
    discordInBackground(unmirrorChat(db, leagueId, { chatId: contentId, discordMessageId, channelId }));
    await d.delete(hostedNotifications).where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, "chat_mention"), sql`${hostedNotifications.payload}->>'messageId' = ${contentId}`));
  }
  await d.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "chat_removed", payload: { kind, messageId: contentId, via } });
  return true;
}

/** A commissioner's delete: the same removal, and a message that is not there is a 404. */
export async function commissionerRemove(db: HostedDb, input: { leagueId: string; kind: ReportKind; contentId: string; actorUserId: string }): Promise<{ removed: true }> {
  if (!(await removeContent(db, { ...input, via: "commissioner" }))) throw refuse(404, "That message is gone", "not_found");
  return { removed: true };
}

// ── Reports ──────────────────────────────────────────────────────────────────

interface ReportEmail { report: { id: string; kind: ReportKind; reason: string; note: string | null; text: string }; league: { id: string; name: string }; reporter: { userId: string; name: string | null; email: string | null }; reported: { userId: string; name: string | null } }

/** The email a report sends. Everything in it came from a user, so all of it goes through escapeHtml. */
export function reportEmail({ report, league, reporter, reported }: ReportEmail): { subject: string; html: string; text: string } {
  const rows: [string, string][] = [
    ["League", `${league.name} (${league.id})`],
    ["Where", REPORT_KIND_LABEL[report.kind]],
    ["Reported By", `${reporter.name ?? "A manager"} (${reporter.email ?? reporter.userId})`],
    ["Reported User", `${reported.name ?? "A manager"} (${reported.userId})`],
    ["Reason", reportReasonLabel(report.reason)],
    ...(report.note ? [["Note", report.note] as [string, string]] : []),
  ];
  // A league site has no reports page: its commissioner removes the message in the chat.
  const page = REPORTS_PAGE ? { url: `${SITE}${REPORTS_PAGE}`, name: "Chat Reports", lead: "Remove it, dismiss it or suspend the member" }
    : { url: `${SITE}/leagues/fun/${league.id}`, name: "the League's Page", lead: "The commissioner can delete it in the chat" };
  const resolve = `${page.lead} at ${page.url} (report ${report.id}).`;
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f6f7f9;">
<div style="max-width:560px;margin:0 auto;padding:28px 20px;font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#1a2433;">
  ${rows.map(([label, value]) => `<p style="margin:0 0 6px;"><strong>${label}:</strong> ${escapeHtml(value)}</p>`).join("\n  ")}
  <blockquote style="margin:14px 0 16px;padding:10px 14px;border-left:3px solid #c0392b;background:#ffffff;white-space:pre-wrap;">${escapeHtml(report.text)}</blockquote>
  <p style="margin:0;font-size:13px;color:#6b7683;">${page.lead} on <a href="${page.url}" style="color:#1a2433;">${page.name}</a> (report ${escapeHtml(report.id)}).</p>
</div>
</body></html>`;
  return {
    subject: `Chat report in ${league.name}: ${reportReasonLabel(report.reason)}`,
    html,
    text: `${rows.map(([label, value]) => `${label}: ${value}`).join("\n")}\n\nMessage:\n${report.text}\n\n${resolve}`,
  };
}

/**
 * The most report emails one reporter's sample league reports send in a day (Eastern), Nov 9 2026. Anyone signed in may
 * report a sample's lines (sample.ts SAMPLE_SAFETY_WRITES), so past this the reports still land in the queue the admin
 * page reads, without an email each. A real league's reports email every time.
 */
export const SAMPLE_REPORT_EMAILS_PER_DAY = 10;

/** Sample league report emails sent today, per reporter. In memory, per process: a restart or a second server only lets more through. */
const sampleEmails = { day: "", sent: new Map<string, number>() };

/** Counts a sample league report email for this reporter today; false once they are past the day's allowance. */
function sampleReportEmailAllowed(reporterId: string, nowMs: number): boolean {
  const day = etDate(nowMs);
  if (sampleEmails.day !== day) { sampleEmails.day = day; sampleEmails.sent.clear(); }
  const sent = sampleEmails.sent.get(reporterId) ?? 0;
  if (sent >= SAMPLE_REPORT_EMAILS_PER_DAY) return false;
  sampleEmails.sent.set(reporterId, sent + 1);
  if (sent + 1 === SAMPLE_REPORT_EMAILS_PER_DAY) console.warn(`[chat-safety] ${reporterId} reached ${SAMPLE_REPORT_EMAILS_PER_DAY} sample report emails today; further sample reports wait in the admin list without an email`);
  return true;
}

/** For tests: forget today's sample report email counts. */
export function resetSampleReportEmails(): void { sampleEmails.day = ""; sampleEmails.sent.clear(); }

/** What the app gets back from a report. */
const reportView = (r: typeof hostedChatReports.$inferSelect) => ({ id: r.id, contentKind: r.contentKind, contentId: r.contentId, reason: r.reason, status: r.status, createdAt: r.createdAt });

/**
 * A member reports a message or post. The author and the words come from the row, never the request. A second report
 * of the same thing answers with the first and sends nothing. The email goes out after the answer: a mail outage costs
 * the note to the inbox, never the report, which waits in the admin list either way. In a sample league a reporter's
 * reports past SAMPLE_REPORT_EMAILS_PER_DAY in a day send no email; they wait in the admin list all the same.
 */
export async function reportContent(db: HostedDb, input: {
  league: { id: string; name: string; visibility?: string | null };
  franchises: { userId?: string | null; name: string; coManagerUserIds?: readonly string[] | null }[];
  reporter: { userId: string; name: string | null; email: string | null };
  body: unknown;
}) {
  const { league, franchises, reporter } = input;
  if (!(await chatSafetyReady(db))) throw notReady();
  const body = input.body as { contentKind: ReportKind; contentId: string; reason: ReportReason; note?: string | null };
  const problem = reportInputProblem(body);
  if (problem) throw refuse(400, problem, "bad_report");
  const content = await findContent(db, league.id, body.contentKind, body.contentId);
  if (!content) throw refuse(404, "That message is gone", "not_found");
  const targetProblem = reportTargetProblem(reporter.userId, content.userId);
  if (targetProblem) throw refuse(400, targetProblem, "bad_target");
  const d = db as any;
  const note = body.note?.trim() || null;
  const [row] = await d.insert(hostedChatReports).values({
    leagueId: league.id, reporterUserId: reporter.userId, reportedUserId: content.userId,
    contentKind: body.contentKind, contentId: body.contentId, contentText: content.text, reason: body.reason, note,
  }).onConflictDoNothing().returning();
  if (!row) {
    const [had] = await d.select().from(hostedChatReports).where(and(eq(hostedChatReports.reporterUserId, reporter.userId), eq(hostedChatReports.contentKind, body.contentKind), eq(hostedChatReports.contentId, body.contentId)));
    return { report: reportView(had), alreadyReported: true };
  }
  if (isSample(league) && !sampleReportEmailAllowed(reporter.userId, clockNow())) return { report: reportView(row), alreadyReported: false };
  const reported = { userId: content.userId, name: content.displayName ?? franchises.find((f) => isTeamManager(f, content.userId))?.name ?? null };
  const email = reportEmail({ report: { id: row.id, kind: body.contentKind, reason: body.reason, note, text: content.text }, league, reporter, reported });
  const to = reportsAddress();
  if (to) void sendEmail({ ...email, to, replyTo: reporter.email ?? undefined, category: "internal", tags: [{ name: "kind", value: "chat-report" }] })
    .catch((e) => console.error("[chat-safety] report email:", e?.message ?? e));
  return { report: reportView(row), alreadyReported: false };
}

// ── Blocks ───────────────────────────────────────────────────────────────────

/**
 * A member blocks someone they share this league with: a manager, the commissioner, or anyone with a line here (a
 * manager who left, a Discord member). Blocks hold across every league. Blocking twice is one block. Open draft streams
 * pick it up from their next event.
 */
export async function blockUser(db: HostedDb, input: { league: { id: string; commissionerUserId: string }; franchises: { userId?: string | null }[]; blockerId: string; blockedId: unknown }) {
  const { league, franchises, blockerId } = input;
  if (!(await chatSafetyReady(db))) throw notReady();
  const problem = blockProblem(blockerId, input.blockedId);
  if (problem) throw refuse(400, problem, "bad_block");
  const blockedId = input.blockedId as string;
  const here = blockedId === league.commissionerUserId || franchises.some((f) => f.userId === blockedId) || await authoredIn(db, league.id, blockedId);
  if (!here) throw refuse(404, "That manager is not in this league", "not_found");
  await (db as any).insert(hostedUserBlocks).values({ blockerUserId: blockerId, blockedUserId: blockedId }).onConflictDoNothing();
  pushHiddenUsers(blockerId, await hiddenUsersFor(db, blockerId));
  return { blocked: true, userId: blockedId };
}

/** Lifts a block. Not tied to a league, so it still works after leaving the one you blocked them in. */
export async function unblockUser(db: HostedDb, blockerId: string, blockedId: string) {
  if (!(await chatSafetyReady(db))) throw notReady();
  await (db as any).delete(hostedUserBlocks).where(and(eq(hostedUserBlocks.blockerUserId, blockerId), eq(hostedUserBlocks.blockedUserId, blockedId)));
  pushHiddenUsers(blockerId, await hiddenUsersFor(db, blockerId));
  return { blocked: false, userId: blockedId };
}

/** Everyone this user blocked, newest first, named where the site knows their name. */
export async function listBlocks(db: HostedDb, blockerId: string) {
  if (!(await chatSafetyReady(db))) return { ready: false, blocks: [] };
  const rows: { blockedUserId: string; createdAt: Date }[] = await (db as any).select({ blockedUserId: hostedUserBlocks.blockedUserId, createdAt: hostedUserBlocks.createdAt }).from(hostedUserBlocks)
    .where(eq(hostedUserBlocks.blockerUserId, blockerId)).orderBy(desc(hostedUserBlocks.createdAt));
  const names = await managerNames(db, null, rows.map((r) => ({ id: r.blockedUserId, userId: r.blockedUserId })));
  return { ready: true, blocks: rows.map((r) => ({ userId: r.blockedUserId, displayName: names.get(r.blockedUserId) ?? null, createdAt: r.createdAt })) };
}
