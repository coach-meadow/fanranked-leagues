/**
 * The commissioner override's writes: put a player in a Minors or IL spot the league's rules
 * refuse. The rules, the shapes and the words are shared/hosted/slotOverrides.ts; who is covered on a day is read by
 * rosterStatus.ts, and the end-date move is newsFeed.ts activateByRule. Taking one off is the ordinary move back to
 * the bench, which clears it here (clearSlotOverrides).
 */
import { and, eq } from "drizzle-orm";
import { hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { resolveCalendar } from "@shared/hosted/calendar";
import { etDate, shiftIsoDay } from "@shared/hosted/etTime";
import { reserveCapacity, reserveRoomProblem } from "@shared/hosted/reserveSpots";
import { OVERRIDE_SLOTS, overrideSetText, overrideUntil, slotOverridesOf, type OverrideSlot, type SlotOverride } from "@shared/hosted/slotOverrides";
import { clockNow } from "../lib/clock";
import type { HostedDb } from "./core/db";
import { err } from "./core/errors";
import { dropFromPlans, refreshTeamDay } from "./dayLineups";
import { isDynasty } from "./fun/dynastyShell";
import { postSystemMessage } from "./fun/onboarding";
import { patchLeagueSettings } from "./leagueSettings";
import { rosterStatusFor } from "./rosterStatus";
import { savedCalendarOf, teamNamesOf, teamSlotsOf } from "./rows";
import { playerNamesFor } from "./transactions";
import { parkLockRefusal } from "./weeklyRoster";

type OverrideLeague = { id: string; kind?: string | null; mode?: string | null; seasonYear: number; settings: unknown; name?: string };

/** The league's Opening Day, the end the sheet offers first. */
export function overrideOpeningDay(league: Pick<OverrideLeague, "mode" | "seasonYear" | "settings">): string | null {
  return resolveCalendar(savedCalendarOf(league.settings), Number(league.seasonYear), league.mode === "postseason" ? "postseason" : "season").openingDay ?? null;
}

export async function setSlotOverride(db: HostedDb, league: OverrideLeague, actorUserId: string, body: { franchiseId?: unknown; playerId?: unknown; slot?: unknown; ends?: unknown; until?: unknown }, nowMs = clockNow()): Promise<{ override: SlotOverride }> {
  if (!isDynasty(league)) throw err("bad_request", "This league has no Minors or IL spots to override.");
  const playerId = String(body?.playerId ?? ""), franchiseId = String(body?.franchiseId ?? "");
  const slot = OVERRIDE_SLOTS.find((s) => s === body?.slot) as OverrideSlot | undefined;
  if (!slot) throw err("bad_request", "slot must be il, il60 or minors");
  const today = etDate(nowMs);
  const end = overrideUntil(body, overrideOpeningDay(league), today);
  if ("error" in end) throw err("invalid", end.error);
  const [row] = await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId), eq(hostedRosters.playerId, playerId)));
  if (!row) throw err("not_found", "That player is not on this team.");
  const locked = await parkLockRefusal(db, league, playerId, nowMs);
  if (locked) throw err("locked", locked);
  const full = reserveRoomProblem(slot, reserveCapacity(league.settings, slot), await teamSlotsOf(db, league.id, franchiseId), playerId);
  if (full) throw err("full", full);
  // Judged as a player on the bench: an earlier override or the IL grace he sits under is not the rule letting him in.
  const s = (await rosterStatusFor(db, league, [{ playerId, slot: "bench" }], { today, write: false })).get(playerId);
  if (slot === "minors" ? s?.minorsOk : slot === "il60" ? s?.il60Ok : s?.ilOk) throw err("invalid", "The league's rules already let him in that spot, so he needs no override.");
  const override: SlotOverride = { slot, franchiseId, ...end, at: new Date(nowMs).toISOString(), by: actorUserId };
  // Both or neither: a sweep between the two would find him in a spot he does not fit, or an override that covers nobody.
  await db.transaction(async (tx: HostedDb) => {
    await patchLeagueSettings(tx, league.id, (st) => ({ ...st, slotOverrides: { ...slotOverridesOf(st), [playerId]: override } }), nowMs);
    await tx.update(hostedRosters).set({ slot }).where(eq(hostedRosters.id, row.id));
  });
  // As the park route does: today's lineup takes the move now, and lineups saved for days ahead leave him there.
  await dropFromPlans(db, franchiseId, [playerId], shiftIsoDay(today, 1));
  await refreshTeamDay(db, league, franchiseId, nowMs);
  const [names, teams] = await Promise.all([playerNamesFor(db, [playerId]), teamNamesOf(db, league.id)]);
  const name = names[playerId] ?? "A player", team = teams.find((t: { id: string }) => t.id === franchiseId)?.name ?? "a team";
  await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "slot_override_set", payload: { franchiseId, franchiseName: team, playerId, name, from: row.slot, slot, ends: end.ends, until: end.until } });
  await postSystemMessage(db, league.id, `${overrideSetText(name, team, override)}.`).catch((e: unknown) => console.warn("[slot-override] league line not posted:", e));
  return { override };
}

/** Drop the saved overrides of players who left the spot (a move out, a sweep). One set again since `held` was read is kept. */
export async function clearSlotOverrides(db: HostedDb, league: { id: string; settings: unknown }, playerIds: readonly string[], nowMs = clockNow()): Promise<number> {
  const held = slotOverridesOf(league.settings);
  const gone = playerIds.filter((id) => held[id]);
  if (!gone.length) return 0;
  await patchLeagueSettings(db, league.id, (st) => {
    const next = slotOverridesOf(st);
    for (const id of gone) if (next[id]?.at === held[id].at) delete next[id];
    return { ...st, slotOverrides: next };
  }, nowMs);
  return gone.length;
}
