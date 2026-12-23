/**
 * A link that sets a new password, made on the server itself: for an owner who forgot theirs where the site sends no
 * email and there is no Supabase project to reset it in.
 *
 *   docker compose exec site node --env-file=/keys/site.env index.cjs reset-link you@example.com
 */
import { sql } from "drizzle-orm";
import { db, endPool } from "../../../server/db";
import { makeResetLink, resetUrl } from "./members";

export async function resetCommand(email: string | undefined): Promise<void> {
  const { rows: [person] } = await db.execute<{ id: string }>(sql`select id from users where lower(email) = ${email?.trim().toLowerCase() ?? ""}`);
  if (person) console.log(`Open this within a day to choose a new password:\n${resetUrl((await makeResetLink(db, person.id)).token)}`);
  else console.log("No account here has that email.");
  await endPool(3_000);
  process.exit(person ? 0 : 1);
}
