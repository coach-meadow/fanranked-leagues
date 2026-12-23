/**
 * Roster room for a second draft. A rookie or MiLB draft adds players to teams that already hold a
 * roster. Its picks take open Minors spots (a rookie pick only when he qualifies), then a Taxi or NA spot they fit, then
 * the bench (rosterEngine.populateRostersFromDraft). A team with fewer open spots than the draft has rounds comes out
 * over its roster limit and must make room before it can add. Draft setup warns the commissioner with the numbers when
 * the draft is made and when its rounds change; the picks are never blocked.
 */
import { eq, inArray } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedFranchises, hostedLeagues } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { isMinorsSlot, isNaSlot, isTaxiSlot } from "@shared/hosted/rosterSlots";
import { isSeasonKind } from "@shared/hosted/funRules";
import { reserveCaps } from "./rosterEngine";
import { activeCountOf, ceilingForRows } from "./fun/dynastyMoves";
import type { HostedDb } from "./core/db";

/** A team with fewer open roster spots than the draft has rounds: how many it has, and how many picks will not fit. */
export interface DraftRoomShort { franchiseId: string; team: string; open: number; short: number }

/** The drafts this warning is for: the second drafts that add players to rosters a team already holds. */
export const isSecondDraftType = (type: unknown): type is "rookie" | "reserve" => type === "rookie" || type === "reserve";

const spots = (n: number) => (n === 0 ? "no open spots" : n === 1 ? "1 open spot" : `${n} open spots`);

/**
 * Pure: the commissioner's warning for a rookie or MiLB draft with `rounds` rounds, naming every team that is short and
 * by how many, and what happens to the extra picks. Null when every team has room.
 */
export function secondDraftRoomMessage(type: "rookie" | "reserve", rounds: number, shorts: readonly Pick<DraftRoomShort, "team" | "open" | "short">[]): string | null {
  if (!shorts.length) return null;
  const each = shorts.map((s) => `${s.team} has ${spots(s.open)} (${s.short} short)`);
  const list = each.length === 1 ? each[0] : `${each.slice(0, -1).join(", ")} and ${each[each.length - 1]}`;
  const one = shorts.length === 1;
  return `This ${rounds}-round ${type === "rookie" ? "rookie" : "MiLB"} draft has more rounds than ${one ? "a team has" : "some teams have"} open roster spots: ${list}. `
    + `${one ? "Its" : "Their"} extra picks go to the bench, and ${one ? "that team" : "each of those teams"} must make room before it can add a player.`;
}

/**
 * The teams a rookie or MiLB draft of `rounds` rounds would leave short, counting the players each team holds now: its
 * open active spots under the ceiling an add is held to (the league's roster limit and IL replacement spots), plus its
 * open Minors, Taxi and NA spots. A league with no roster spots set has no limit to go over, so nothing is short.
 */
export async function secondDraftRoomShorts(db: HostedDb, league: { id: string; kind?: string | null; settings: any; seasonYear?: number | null; mode?: string | null }, rounds: number, franchiseIds: readonly string[], nowMs = clockNow()): Promise<DraftRoomShort[]> {
  if (!isSeasonKind(league.kind) || !franchiseIds.length || !(rounds > 0)) return [];
  const slots = league.settings?.roster?.slots ?? {};
  if (!Object.keys(slots).length) return [];
  const caps = reserveCaps(league.settings);
  const ids = Array.from(new Set(franchiseIds.map(String)));
  const [rows, teams] = await Promise.all([
    (db as any).select({ franchiseId: hostedRosters.franchiseId, slot: hostedRosters.slot }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)) as Promise<{ franchiseId: string; slot: string | null }[]>,
    (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(inArray(hostedFranchises.id, ids)) as Promise<{ id: string; name: string }[]>,
  ]);
  const nameOf = new Map(teams.map((t) => [String(t.id), String(t.name)]));
  const out: DraftRoomShort[] = [];
  for (const fid of ids) {
    const mine = rows.filter((r) => String(r.franchiseId) === fid);
    const active = Math.max(0, ceilingForRows(league, mine, nowMs) - activeCountOf(mine));
    const reserve = Math.max(0, caps.minors - mine.filter((r) => isMinorsSlot(r.slot)).length)
      + Math.max(0, caps.taxi - mine.filter((r) => isTaxiSlot(r.slot)).length)
      + Math.max(0, caps.na - mine.filter((r) => isNaSlot(r.slot)).length);
    const open = active + reserve;
    if (open < rounds) out.push({ franchiseId: fid, team: nameOf.get(fid) ?? "A team", open, short: rounds - open });
  }
  return out;
}

/**
 * The warning for a draft row as it is saved: a rookie or MiLB draft of a season-long league, its rounds against the
 * open spots of the teams in its order. Null for any other draft, or when every team has room. Never throws: a warning
 * that cannot be read is left out, and the save stands.
 */
export async function secondDraftRoomWarning(db: HostedDb, draft: { leagueId: string; type: string; rounds: number; draftOrder?: unknown }, nowMs = clockNow()): Promise<string | null> {
  if (!isSecondDraftType(draft.type)) return null;
  try {
    const [league] = await (db as any).select({ id: hostedLeagues.id, kind: hostedLeagues.kind, settings: hostedLeagues.settings, seasonYear: hostedLeagues.seasonYear, mode: hostedLeagues.mode }).from(hostedLeagues).where(eq(hostedLeagues.id, draft.leagueId));
    if (!league) return null;
    const order = Array.isArray(draft.draftOrder) ? (draft.draftOrder as unknown[]).map(String) : [];
    const shorts = await secondDraftRoomShorts(db, league, Number(draft.rounds), order, nowMs);
    return secondDraftRoomMessage(draft.type, Number(draft.rounds), shorts);
  } catch (e: any) {
    console.warn("[hosted] second draft room check:", e?.message ?? e);
    return null;
  }
}
