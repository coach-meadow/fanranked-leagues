/**
 * Waking the server when something is due. Once a minute, and as it stops, the server writes the next instant it is
 * needed into the database (league_wake.state, league-site/setup/wake.sql). The database's own scheduler looks at that
 * row every minute and calls POST /api/wake two minutes ahead, which starts a sleeping server and keeps a busy one up.
 *
 * Without that setup nothing breaks: the site catches up when someone visits. While a draft or games are live the
 * server also calls its own address, which counts as a visit, so the host does not put it to sleep in the middle.
 */
import { createHash, timingSafeEqual } from "crypto";
import type { RequestHandler } from "express";
import { sql } from "drizzle-orm";
import type { HostedDb } from "../../../server/hosted/core/db";
import type { NextDue } from "./due";
import { rowsOf } from "./due";

const MINUTE = 60_000;
/** Render sleeps after 15 minutes with no visit; a visit every ten holds it. */
const SELF_VISIT_EVERY_MS = 10 * MINUTE;

const digest = (s: string) => createHash("sha256").update(s).digest();
/** Compares digests, so the time taken says nothing about the secret or its length. */
export const secretMatches = (header: string | undefined, secret: string): boolean =>
  timingSafeEqual(digest(header ?? ""), digest(`Bearer ${secret}`));

export interface Waker {
  /** Works out the next thing due, stores it and visits the site if it must stay up. Never throws. */
  refresh(): Promise<void>;
  /** POST /api/wake: answers from memory, so it never waits on the database. */
  route: RequestHandler;
}

export function createWaker(opts: {
  db: HostedDb;
  nextDue: (nowMs: number) => Promise<NextDue>;
  siteUrl: string;
  secret: string | undefined;
  now?: () => number;
  visit?: (url: string) => Promise<unknown>;
}): Waker {
  const now = opts.now ?? Date.now;
  const visit = opts.visit ?? ((url: string) => fetch(url, { signal: AbortSignal.timeout(30_000) }));
  let next: NextDue | null = null;
  let visitedAt = now();
  return {
    async refresh() {
      try {
        next = await opts.nextDue(now());
        await storeNext(opts.db, next);
        if (next.at <= now() + SELF_VISIT_EVERY_MS && now() - visitedAt >= SELF_VISIT_EVERY_MS) {
          visitedAt = now();
          await visit(`${opts.siteUrl.replace(/\/+$/, "")}/healthz`);
        }
      } catch (e) {
        console.warn("[wake] next wake-up not updated:", e instanceof Error ? e.message : e);
      }
    },
    route(req, res) {
      if (!opts.secret) return void res.status(404).json({ error: "Not found" });
      if (!secretMatches(req.headers.authorization, opts.secret)) return void res.status(401).json({ error: "Unauthorized" });
      visitedAt = now();
      res.json({ awake: true, next: next ? { at: new Date(next.at).toISOString(), what: next.what } : null });
    },
  };
}

/** Does nothing on a database where wake.sql has not run. */
async function storeNext(db: HostedDb, next: NextDue): Promise<void> {
  const [t] = rowsOf(await db.execute(sql`select to_regclass('league_wake.state') is not null as there`));
  if (t?.there !== true) return;
  await db.execute(sql`update league_wake.state set next_at = ${new Date(next.at).toISOString()}::timestamptz, what = ${next.what}, told_at = now()`);
}
