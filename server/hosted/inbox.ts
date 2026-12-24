/**
 * The in-app inbox's rule (hardening plan 4.2), one home for the website's per-league inbox
 * (GET /api/hosted/leagues/:id/fun/inbox) and the iPhone app's inbox across leagues (server/mobile/appInbox.ts).
 *
 * TEAM-10 / NOTIF-13: only what reached the member. A pending, failed or superseded row (a clock warning the pick
 * overtook) is not a notification yet or any more, and a row the sender held back (muted by the member, a test
 * league's notice, or a demo league's Mid-Season build history: notifySender's notes) never went out.
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import { hostedNotifications } from "../../shared/models/hostedLeagues";
import { TEST_LEAGUE_NOTICE_NOTE } from "../../shared/hosted/testDraft";
import type { InboxKind } from "../../shared/hosted/inboxKinds";
import { DEMO_BUILD_QUIET_NOTE } from "./demoLeagues";
import { noticeGroupOf, type NoticeGroup } from "./fun/notifyPrefs";

/** The note notifySender leaves on a row the member's own switches muted. */
export const MUTED_BY_MEMBER_NOTE = "muted by member";

/** `where` for the rows an inbox lists: sent, and not held back by the sender. */
export const inboxDelivered = (): SQL => and(
  eq(hostedNotifications.status, "sent"),
  sql`coalesce(${hostedNotifications.error}, '') not in (${MUTED_BY_MEMBER_NOTE}, ${TEST_LEAGUE_NOTICE_NOTE}, ${DEMO_BUILD_QUIET_NOTE})`,
)!;

/** Notices about who is on the team and where he may sit, which the switches file under lineup alerts. */
const ROSTER_NOTICES: ReadonlySet<string> = new Set(["legality_issue", "promotion_alert", "il_alert", "team_locked", "team_unlocked", "team_permissions_changed", "cant_drop_added"]);
const KIND_OF_GROUP: Record<NoticeGroup, InboxKind> = { draft: "draft", trades: "trades", claims: "waivers", lineup: "lineup", league: "league", recap: "league" };

/** Which tab of the desktop inbox a notice sits under: the switches' own group, with the roster's notices apart. */
export const inboxKindOf = (type: string): InboxKind => (ROSTER_NOTICES.has(type) ? "roster" : KIND_OF_GROUP[noticeGroupOf(type)]);
