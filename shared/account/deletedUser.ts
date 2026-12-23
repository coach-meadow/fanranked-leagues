/** What stands in for a person who deleted their account. What happens to each table that names them is ./deletionPlan.ts. */

/** Stands in for a person in a NOT NULL id column. Never a real user id: those are uuids. */
export const DELETED_USER_ID = "deleted-user";
export const DELETED_USER_LABEL = "Deleted User";

/** The name a stored id shows as, when that id is the stand-in. */
export const deletedUserName = (userId: string | null | undefined): string | null => (userId === DELETED_USER_ID ? DELETED_USER_LABEL : null);
