/**
 * The check a deal gets before it is sent or accepted (trade engine plan 1.4, 3.4), as POST
 * /api/hosted/leagues/:id/trades/preview and the app's POST /api/app/v1/leagues/:id/trades/preview answer it: each team's
 * roster count after the deal and the drops it still needs, every team's cap room after it with the cap rules it breaks,
 * the vetoes that would stop it under a league vote, and the keeper side. It writes nothing.
 */
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { tradeKeeperFor } from "./keeperOutlook";
import { acceptDropsNeeded, capCheckTrade, rosterPreview, tradeBlockers, vetoesNeededFor } from "./transactionEngine";
import { clockNow } from "../lib/clock";
import { dealSizeProblem } from "@shared/hosted/trades";

/**
 * `actor`: the team sending the deal (the viewer's acting team); `byCommissioner`: sent as the commissioner. They decide
 * the `blockers` (respec Must Fix 6): what stops Send, each with its fix, so the builder keeps Send off until they clear.
 */
export async function tradePreview(db: HostedDb, league: any, assets: any[], opts: { actor?: string | null; byCommissioner?: boolean } = {}) {
  // A deal past the size any proposal may have is refused before one roster is read per team it names.
  const size = dealSizeProblem(assets);
  if (size) throw new DraftEngineError("bad_request", size);
  // Trade engine plan 1.4: roster counts after the deal ride along with the cap check.
  const sane = assets.filter((a: any) => a && typeof a.from === "string" && typeof a.to === "string");
  const counts = await rosterPreview(db, league, sane, clockNow()).catch(() => []);
  // How many more drops each team needs to fit (0 when it fits or the league's roster limit is off), so the trade
  // table can hold Send until the proposer has picked them; the engine refuses the same case (`full`).
  const rosters = await Promise.all(counts.map(async (r) => ({ ...r, dropsNeeded: r.after > r.max ? await acceptDropsNeeded(db, league, sane, r.franchiseId).catch(() => r.after - r.max) : 0 })));
  // The vetoes that would stop this deal under a league vote (capped at the eligible voters), for the Accept sheet.
  const vetoesNeeded = await vetoesNeededFor(db, league, sane).catch(() => null);
  // Keeper and Dynasty Values, Phase 3: each player's next-season cost, value and surplus, each team's Keeper
  // Value, the salary in the deal and each team's cap next season before and after; null where keepers cost nothing.
  const keeper = await tradeKeeperFor(db, league, sane).catch((err) => { console.warn("[trades/preview] keeper side unavailable:", err?.message ?? err); return null; });
  const blockers = await tradeBlockers(db, league, sane, { stage: "propose", actor: opts.actor ?? null, byCommissioner: !!opts.byCommissioner, nowMs: clockNow() }).catch((err) => { console.warn("[trades/preview] blockers unavailable:", err?.message ?? err); return []; });
  try { return { ...(await capCheckTrade(db, league.id, assets)), rosters, vetoesNeeded, keeper, blockers }; }
  catch (e: any) { if (e instanceof DraftEngineError && (e.code === "cap_over" || e.code === "bad_asset")) return { after: [], problems: [e.message], rosters, vetoesNeeded, keeper, blockers }; throw e; }
}
export type TradePreview = Awaited<ReturnType<typeof tradePreview>>;
