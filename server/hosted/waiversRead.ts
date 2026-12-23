/**
 * The league's Waivers list as one member reads it: the website's Waivers panel (GET /api/hosted/leagues/:id/waivers)
 * and the app's GET /api/app/v1/leagues/:id/waivers both serve this answer, so who sees which claim and which bid is
 * decided once, here.
 *
 * Who reads what: Pending Claims Visible To decides whether another team's pending claim reaches this
 * viewer (shared othersClaimsView), always with its bid blanked unless the viewer is the commissioner; Show Pending
 * High Bids is the one way a bid reaches the league, read from every claim; a manager's claim order, groups and
 * alternate drops stay their own. Other teams' decided claims reach the commissioner only.
 *
 * Its own module, not waiverEngine.ts: the engine runs claims, and this read joins it with the transaction engine's
 * FAAB, the player names and the cap's pickup salary, which the engine does not import.
 */
import { and, asc, eq, ne } from "drizzle-orm";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { CLAIM_CANCELLED, bidLimitOf, claimsForViewer, faabPoolClaims, highBidsVisibleTo, namedHighBids, ownClaimPlans, resolveWaiverSettings, type BidLimit } from "@shared/hosted/waivers";
import { hostedCapConfig } from "@shared/hosted/contracts";
import { fmtMoney } from "@shared/hosted/money";
import type { HostedDb } from "./core/db";
import type { Membership } from "./membership";
import { settingsViewerOf } from "./leagueApi";
import { claimDecideTimes, waiverInfo } from "./waiverEngine";
import { bidLeft } from "./transactionEngine";
import { pickupCost } from "./rosterEngine";
import { addsClosedProblem } from "./seasonMode";
import { clockNow } from "../lib/clock";
import { claimsViewFor, playerRowsFor, waiverPaidByClaim, type PlayerRow } from "./transactions";

type ClaimRow = typeof hostedWaiverClaims.$inferSelect;

export interface WaiversRead {
  /** The claims this viewer may read (claimsForViewer), a blanked bid as null. */
  claims: ClaimRow[];
  /** When each pending claim is decided: its own run, later than the league's next one for a held player. */
  decidesAt: Record<string, string | null>;
  /** What the acting team has left to bid: its FAAB, or in a contract league its cap room (`bidLimit` says which); null with no team. */
  faabRemaining: number | null;
  /** What `faabRemaining` is and what limits a bid here: "faab", or "cap_room" in a contract league (rules v2, Nov 17 2026). */
  bidLimit: BidLimit;
  playersById: Record<string, PlayerRow>;
  /**
   * Why nobody can claim or add right now, in the words the claim itself would be refused with (seasonMode.ts
   * addsClosedProblem: Offseason Mode with adds closed, best ball, a Free-Agent Auction still to finish); null while
   * claims are open. The list then offers no Claim a Player and names no next run.
   */
  addsClosed: string | null;
  /** The league's waiver settings, next run, order and holds, with only this viewer's own claim plans; null when it fails to build. */
  waivers: Awaited<ReturnType<typeof waiverInfo>> | null;
  mine: string | null;
  /** The salary each of the viewer's pending claims signs at in a cap league, by claim id. */
  signsAt: Record<string, string>;
  /** The top pending bid on each player with a claim in, by player id; null when the league keeps bids blind. */
  highBids: Record<string, { bid: number; franchiseId: string; team: string }> | null;
  /**
   * What each listed won claim paid, by claim id, from the
   * ledger (waiverPaidByClaim); a claim whose ledger row does not say is left out.
   */
  paid: Record<string, number>;
}

/** The Waivers list for this member (the website's GET .../waivers answer). */
export async function waiversRead(db: HostedDb, m: Membership, nowMs = clockNow()): Promise<WaiversRead> {
  const viewer = settingsViewerOf(m);
  // Pending Claims Visible To: the server decides who reads another team's claim, and blanks its bid.
  const others = claimsViewFor(m.league, viewer);
  const ws = resolveWaiverSettings(m.league.settings, m.league.kind ?? undefined);
  const showBids = highBidsVisibleTo(ws, viewer);
  const leagueWide = m.isCommissioner || others !== "hidden" || showBids;
  const rows: ClaimRow[] = await (db as any)
    .select()
    .from(hostedWaiverClaims)
    // A claim cancelled before the run is not part of the claim history.
    .where(and(ne(hostedWaiverClaims.status, CLAIM_CANCELLED), leagueWide
      ? eq(hostedWaiverClaims.leagueId, m.league.id)
      : and(eq(hostedWaiverClaims.leagueId, m.league.id), eq(hostedWaiverClaims.franchiseId, m.mine?.id ?? ""))))
    // Oldest first, so other teams' pending claims list in the order they came in.
    .orderBy(asc(hostedWaiverClaims.createdAt));
  const claims = claimsForViewer(rows, { isCommissioner: !!m.isCommissioner, mine: m.mine?.id ?? null, owned: viewer.franchiseIds }, others);
  // Show Pending High Bids: read from every claim, whoever may see the rest of them. Null when the league keeps bids blind.
  const highBids = showBids ? namedHighBids(faabPoolClaims(ws, rows), (id) => m.franchises.find((f) => f.id === id)?.name) : null;
  const faab = m.mine ? await bidLeft(db, m.league, m.mine.id) : null;
  const myClaims = m.isCommissioner ? claims : claims.filter((c) => c.franchiseId === m.mine?.id);
  const addsClosed = await addsClosedProblem(db, m.league, nowMs).catch(() => null);
  const open = await waiverInfo(db, m.league, nowMs).catch(() => null);
  // No run decides anything while claims are closed (a run refuses each one), so the list names none.
  const raw = open && addsClosed ? { ...open, nextRunAt: null, freeAgents: { ...open.freeAgents, runsAt: null } } : open;
  // Groups, alternate drops and claim order are a manager's own plan: a member sees theirs, the commissioner all.
  const info = raw ? ownClaimPlans(raw, { isCommissioner: !!m.isCommissioner, mine: m.mine?.id ?? null }, new Set(myClaims.map((c) => c.id))) : null;
  const names = await playerRowsFor(db, [...claims.flatMap((c) => [c.playerId, c.dropPlayerId ?? "", ...(info?.claimAltDrops[c.id] ?? [])]), ...Object.keys(highBids ?? {})]);
  // The salary each pending claim signs at in a cap league: its bid through the pickup rule the
  // waiver run charges (rosterEngine.pickupCost, which also gives a player his salary from earlier this season under
  // Salary Stays All Season).
  const cap = hostedCapConfig(m.league.settings);
  // Only for claims whose bid this viewer may read: the salary would give a blanked bid away.
  const signsAt: Record<string, string> = {};
  if (cap) for (const c of myClaims) if (c.status === "pending") signsAt[c.id] = fmtMoney((await pickupCost(db, m.league, cap, c.playerId, Number(c.bid))).salary, cap.config.capUnit);
  const paid = await waiverPaidByClaim(db, m.league.id, claims.filter((c) => c.status === "won").map((c) => c.id));
  return { claims, decidesAt: claimDecideTimes(m.league, claims), faabRemaining: faab, bidLimit: bidLimitOf(m.league.settings), playersById: names, addsClosed, waivers: info, mine: m.mine?.id ?? null, signsAt, highBids, paid };
}

