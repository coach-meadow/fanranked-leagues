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
import { DEMO_BUILD_QUIET_NOTE } from "./demoLeagues";

/** The note notifySender leaves on a row the member's own switches muted. */
export const MUTED_BY_MEMBER_NOTE = "muted by member";

/** `where` for the rows an inbox lists: sent, and not held back by the sender. */
export const inboxDelivered = (): SQL => and(
  eq(hostedNotifications.status, "sent"),
  sql`coalesce(${hostedNotifications.error}, '') not in (${MUTED_BY_MEMBER_NOTE}, ${TEST_LEAGUE_NOTICE_NOTE}, ${DEMO_BUILD_QUIET_NOTE})`,
)!;
