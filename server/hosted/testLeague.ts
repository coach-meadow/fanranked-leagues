/**
 * Admin test leagues in SQL: the one fragment every raw league query uses to leave them out of
 * user-facing lists and the admin's stats. The marker and the row-level check live in shared/hosted/testDraft.ts
 * (TEST_DRAFT_KEY, isTestLeague); the runner that makes these leagues is server/hosted/testDraft.ts.
 */
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { TEST_DRAFT_KEY, isTestLeague } from "../../shared/hosted/testDraft";

export { isTestLeague };

/** True for a league that is not an admin test league; `settings` is the league's settings column (or `l.settings`). */
export function notTestLeagueSql(settings: SQLWrapper | SQL): SQL {
  // The key is a constant, inlined: a bound parameter would leave `jsonb -> unknown` ambiguous (text or int).
  return sql`(${settings} -> ${sql.raw(`'${TEST_DRAFT_KEY}'`)}) is null`;
}
