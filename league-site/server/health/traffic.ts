/**
 * How much the server has sent this month. Counted on the connections themselves, so it is what went out after
 * compression, headers and live streams included. Saved once a minute with the site's other beat.
 */
import { sql } from "drizzle-orm";
import type { Server } from "http";
import type { Socket } from "net";
import { db } from "../../../server/db";

const KEY = "site_traffic";
const open = new Set<Socket>();
let closedBytes = 0;
let savedBytes = 0;

export function countTraffic(server: Server): void {
  server.on("connection", (socket) => {
    open.add(socket);
    socket.once("close", () => { open.delete(socket); closedBytes += socket.bytesWritten; });
  });
}

const sent = () => Array.from(open).reduce((n, s) => n + s.bytesWritten, closedBytes);
const monthNow = () => new Date().toISOString().slice(0, 7);

/** Adds what went out since the last save. Two copies of the site during an update both add theirs. */
export async function saveTraffic(): Promise<void> {
  const now = sent(), more = now - savedBytes, month = monthNow();
  if (more <= 0) return;
  savedBytes = now;
  try {
    await db.execute(sql`
      insert into projection_config (config_key, config_value, updated_by) values (${KEY}, ${JSON.stringify({ month, bytes: more })}::jsonb, 'site-health')
      on conflict (config_key) do update set updated_at = now(), config_value = jsonb_build_object('month', ${month}::text, 'bytes', ${more}::bigint +
        case when projection_config.config_value->>'month' = ${month} then (projection_config.config_value->>'bytes')::bigint else 0 end)`);
  } catch (e) {
    savedBytes -= more;
    throw e;
  }
}

export async function trafficThisMonth(): Promise<{ month: string; used: number }> {
  const { rows } = await db.execute<{ month: string; bytes: string }>(sql`select config_value->>'month' as month, config_value->>'bytes' as bytes from projection_config where config_key = ${KEY}`);
  const month = monthNow();
  return { month, used: (rows[0]?.month === month ? Number(rows[0].bytes) : 0) + sent() - savedBytes };
}
