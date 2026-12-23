/**
 * The database handle every hosted-league module takes. A leaf module: it imports nothing
 * from server/hosted, so any module can depend on it without joining an import cycle.
 */
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

// Any drizzle pg database (node-postgres in prod, pglite in tests), or a transaction of one: the callback
// of `db.transaction` gets a PgTransaction, which is a PgDatabase too, so `tx` passes wherever `db` does.
// Every select, insert, update and delete is typed from the table it names. Two things are left open so
// both drivers fit: the driver's own result type (what `execute` and a write without `returning` answer
// with, `unknown` here: narrow it where it is read), and the relational schema, which the hosted code
// never reads (`db.query.*`); production passes the whole schema and the tests none.
export type HostedDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;
