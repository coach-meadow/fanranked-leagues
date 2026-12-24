/**
 * How many teams bid on each player the waivers have given out, and who.
 *
 * Who may read it is the league ledger's rule and nothing new: the rows go through visibleTransactions for this viewer,
 * as GET /transactions sends them. A claim still waiting on the run is another team's own until then, a cancelled one
 * always is, and a contest is only ever a player already awarded, so no blind bid leaves here before its run.
 *
 * Its own module, beside waiversRead.ts: that read also serves the app, which does not draw this.
 */
import { claimHasBid, resolveWaiverSettings } from "@shared/hosted/waivers";
import { claimContests, type ClaimContest } from "@shared/hosted/claimHistory";
import type { HostedDb } from "./core/db";
import { settingsViewerOf } from "./leagueApi";
import type { Membership } from "./membership";
import { claimsViewFor, listTransactions, visibleTransactions } from "./transactions";

/** As many ledger rows as GET /transactions will send, so every claim the card can list has its answer. */
const LEDGER_ROWS = 300;
const iso = (v: Date | string | null | undefined): string | null => (v ? new Date(v).toISOString() : null);

export async function waiverContests(db: HostedDb, m: Membership): Promise<ClaimContest[]> {
  const viewer = settingsViewerOf(m);
  const ws = resolveWaiverSettings(m.league.settings, m.league.kind ?? undefined);
  const all: any[] = await listTransactions(db, m.league.id, { limit: LEDGER_ROWS });
  const rows = visibleTransactions(all, [...viewer.franchiseIds], { isCommissioner: viewer.isCommissioner, othersClaims: claimsViewFor(m.league, viewer) });
  return claimContests(rows.map((r) => ({ ...r, claimId: r.ref?.claimId ?? null, createdAt: iso(r.createdAt), executedAt: iso(r.executedAt), updatedAt: iso(r.updatedAt) })), (c) => claimHasBid(ws, c));
}
