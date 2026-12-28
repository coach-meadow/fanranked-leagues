/**
 * The commissioner sets who owns each draft pick. Every change of one save lands together or
 * none does, and a pick moves as a trade moves it (tradeExecution.ts): its custody is written, open offers that counted
 * on it close, a running draft's clock and board follow it. The rules and words are shared/hosted/pickOwners.ts.
 */
import { and, eq, inArray } from "drizzle-orm";
import { hostedDraftPicks, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { parsePickOwnerChanges, pickKeyOf, pickOwnerLine, pickOwnersText, pickRoundText } from "@shared/hosted/pickOwners";
import { clockNow } from "../lib/clock";
import type { HostedDb } from "./core/db";
import { err } from "./core/errors";
import { lockLeagueDraftRows } from "./draftEvents";
import { equalRosterTradeProblem } from "./draftPickOwners";
import { announcePicksTraded, reassignClockAfterPickTrade } from "./draftTradedPicks";
import { postSystemMessage } from "./fun/onboarding";
import { closeOffersNaming } from "./offerClosing";
import { teamNamesOf } from "./rows";

export async function setPickOwners(db: HostedDb, leagueId: string, actorUserId: string, body: { changes?: unknown }, nowMs = clockNow()): Promise<{ changed: number }> {
  const changes = parsePickOwnerChanges(body?.changes);
  if ("error" in changes) throw err("invalid", changes.error);
  const teams: { id: string; name: string }[] = await teamNamesOf(db, leagueId);
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const team = (id: string) => names.get(id) ?? "A team";
  if (changes.some((c) => !names.has(c.to))) throw err("bad_team", "That team is not in this league.");
  const lines = changes.map((c) => pickOwnerLine(c, team));
  await db.transaction(async (tx: HostedDb) => {
    // The drafts lock before their picks, as a trade takes them, so a pick being made this moment is spent first or waits.
    await lockLeagueDraftRows(tx, leagueId);
    const rows: (typeof hostedDraftPicks.$inferSelect)[] = await tx.select().from(hostedDraftPicks)
      .where(and(eq(hostedDraftPicks.leagueId, leagueId), inArray(hostedDraftPicks.season, Array.from(new Set(changes.map((c) => c.season)))))).for("update");
    const byKey = new Map(rows.map((p) => [pickKeyOf({ season: p.season, round: p.round, original: p.originalFranchiseId }), p]));
    const at = new Date(nowMs).toISOString();
    const moved: string[] = [];
    for (const c of changes) {
      const pick = byKey.get(pickKeyOf(c));
      const what = `The ${pickRoundText(c)} round pick ${team(c.original)} started with`;
      if (!pick) throw err("not_found", `${what} is not on the board.`);
      if (pick.usedByDraftId) throw err("used", `${what} has been used in a draft.`);
      if (pick.currentFranchiseId !== c.from) throw err("stale", `${what} went to ${team(pick.currentFranchiseId)} while you were choosing. Reload the page and try again.`);
      const over = await equalRosterTradeProblem(tx, leagueId, pick.id, c.to);
      if (over) throw err("equal_rosters", over);
      // No `source`: that marks an old host's own hop, and this one was made here (hostResync.ts pickTradedHere).
      const provenance = [...((pick.provenance as unknown[] | null) ?? []), { fromFranchiseId: c.from, toFranchiseId: c.to, at, commissioner: true }];
      await tx.update(hostedDraftPicks).set({ currentFranchiseId: c.to, provenance }).where(eq(hostedDraftPicks.id, pick.id));
      moved.push(pick.id);
    }
    await reassignClockAfterPickTrade(tx, leagueId, moved, nowMs);
    await announcePicksTraded(tx, leagueId, moved);
    for (const pickId of moved) await closeOffersNaming(tx, leagueId, { pickId }, null, nowMs);
    await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "pick_owners_set", payload: { changes, lines } });
  });
  await postSystemMessage(db, leagueId, `${pickOwnersText(lines)}.`).catch((e: unknown) => console.warn("[pick-owners] league line not posted:", e));
  return { changed: changes.length };
}
