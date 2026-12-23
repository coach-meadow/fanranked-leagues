/**
 * Pick Impact and the survival odds in a hosted league's season draft room (draft room overhaul wave 3, Nov 1 2026;
 * boards Main, YourTurn and PhoneTurn). Pure. Every number is the Mock Draft Machine's own: Pick Impact from
 * formatImpact.ts (pickImpact.ts for standard 5x5 roto), the odds from odds.ts. This module only fits a league to them:
 *
 *  - where the numbers read true (leagueRoomHookup, from the draft row);
 *  - the league's scoring (read the mock's way by the room's liveRoomScoring) and its two-way rule on Frank's lines
 *    (twoWayLines), into the room's one impact model (leagueImpactModel);
 *  - what a manager without Pro sees.
 *
 * Its own module because the hookup and the free/Pro split cover both owners (impact and odds) for one room, and
 * neither owner should know about the other.
 */
import { twoWayPartnerId } from "../baseball/twoWayPlayers";
import { impactMetricOf, roomImpactModel, type RoomImpactModel } from "./formatImpact";
import type { ImpactMetric, PlayerLines, ProjectionBook } from "./pickImpact";
import type { MockScoring } from "./scoring";
import { oneRecordPitching, type MockTwoWayRule } from "./twoWay";
import type { DraftConfig } from "./types";

/** What a manager sees in a league draft room. */
export interface LeagueRoomAccess {
  /** Pick Impact: the Impact column, the Best Options lines and the Pick Impact tab. */
  impact: boolean;
  /** The odds he is still there at your next pick (the table's "At 4.10" column, the cards' "Back at 4.10"). */
  oddsNext: boolean;
  /** The odds at the pick after that (the Pick Impact tab's second odds column). */
  oddsAfter: boolean;
}

/**At every later pick, Pro"): what a manager without Pro sees. The one switch: set a field false to put it behind
 * Pro, true to free it.
 */
export const LEAGUE_ROOM_FREE: Readonly<LeagueRoomAccess> = { impact: true, oddsNext: true, oddsAfter: false };

/** What this manager sees: everything with Pro access (a subscriber or an admin, useProAccess), else LEAGUE_ROOM_FREE. */
export function leagueRoomAccess(isPro: boolean): LeagueRoomAccess {
  return {
    impact: isPro || LEAGUE_ROOM_FREE.impact,
    oddsNext: isPro || LEAGUE_ROOM_FREE.oddsNext,
    oddsAfter: isPro || LEAGUE_ROOM_FREE.oddsAfter,
  };
}

/** Where a league draft's numbers read true (leagueRoomHookup). */
export interface LeagueRoomHookup {
  /** Pick Impact: the draft's picks are every team's whole roster. */
  impact: boolean;
  /** The odds: one copy of each player, so a player another team takes is gone. */
  odds: boolean;
  /** The draft's two-way rule ("one": Ohtani is one pick that scores both lines; "two": two records). */
  twoWay: MockTwoWayRule;
}

/**
 * Where the league room's numbers read true, from the draft row: its type and the pool filter frozen into it when the
 * draft was made (server/hosted/draftSetup.ts, server/hosted/pool.ts).
 *
 *  - Pick Impact scores each team on the players it has drafted here (a keeper seeded into a slot counts once the draft
 *    reaches it, as in the mock's keeper rooms). That is the whole roster only in a startup over the full pool, which
 *    includes a startup over the unrostered pool made while no team held a player (wholePool, DS4). A rookie,
 *    supplemental or MiLB draft, or a startup over the unrostered pool once the league holds players, leaves out what
 *    every team already has, so no Pick Impact there.
 *  - The odds model a board where a drafted player is gone. A league that holds several copies of each player keeps
 *    him on the board for the other teams, so no odds there.
 *  - The two-way rule as the pool resolves it: "two" splits Ohtani, anything else (the default) keeps him as one.
 */
export function leagueRoomHookup(draft: { type?: string | null; poolFilter?: unknown }): LeagueRoomHookup {
  const pf = (draft.poolFilter && typeof draft.poolFilter === "object" ? draft.poolFilter : {}) as { kind?: unknown; copies?: unknown; twoWay?: unknown; wholePool?: unknown };
  const kind = typeof pf.kind === "string" ? pf.kind : "universe";
  return {
    impact: draft.type === "startup" && (kind === "universe" || (kind === "unrostered" && pf.wholePool === true)),
    odds: !(Number(pf.copies) > 1),
    twoWay: pf.twoWay === "two" ? "two" : "one",
  };
}

/**
 * Frank's lines by pool id under the draft's two-way rule. Frank keys Ohtani's bat to his hitter record and his arm to
 * his pitcher record (server/projections/lab/valueLines.ts routeTwoWayRecord), and the pool's ids are the same player
 * ids. "two": as is, each record its own side. "one": the pool lists only the hitter record and it scores both lines
 * (oneRecordPitching), so the arm moves onto it and the pitcher record leaves the book, which keeps the replacement
 * bands counting the arm once. His dollars are the larger side's, as bookFromPlayerValues prices a two-way id.
 */
export function twoWayLines(book: ProjectionBook, dollars: ReadonlyMap<string, number>, rule: MockTwoWayRule): { book: ProjectionBook; dollars: ReadonlyMap<string, number> } {
  if (rule !== "one") return { book, dollars };
  const arms = oneRecordPitching((id) => book.get(id)?.hitter, (id) => book.get(id)?.pitcher);
  if (!arms.length) return { book, dollars };
  const lines = new Map<string, PlayerLines>(book);
  const usd = new Map(dollars);
  for (const [id, arm] of arms) {
    lines.set(id, { ...lines.get(id), pitcher: arm });
    const partner = twoWayPartnerId(id);
    if (!partner) continue;
    lines.delete(partner);
    const top = Math.max(usd.get(id) ?? -Infinity, usd.get(partner) ?? -Infinity);
    if (Number.isFinite(top)) usd.set(id, top);
    usd.delete(partner);
  }
  return { book: lines, dollars: usd };
}

export interface LeagueImpactModel {
  model: RoomImpactModel;
  /** Roto points, expected category wins or projected points (impactLabels names it). */
  metric: ImpactMetric;
}

/**
 * The room's impact model for a league: Frank's lines and dollars under its two-way rule, scored its way and priced
 * for its team count and starting seats, exactly as the mock prices a room of that shape (roomImpactModel). `scoring` is
 * the league's scoring as the mock's (the room reads it with liveRoomScoring, shared/mockDraft/liveBoardState.ts;
 * null is standard 5x5 roto). A league the mock cannot score its own way (a category Frank does not project, a custom
 * category, a flipped direction, no format saved) never gets here: the room shows no Pick Impact rather than a number
 * scored some other way. Null without lines.
 */
export function leagueImpactModel(
  proj: { book: ProjectionBook; dollars: ReadonlyMap<string, number> },
  config: Pick<DraftConfig, "teams" | "slots">,
  scoring: MockScoring | null,
  twoWay: MockTwoWayRule,
): LeagueImpactModel | null {
  const lines = twoWayLines(proj.book, proj.dollars, twoWay);
  const model = roomImpactModel(lines.book, lines.dollars, { teams: config.teams, slots: config.slots, ...(scoring ? { scoring } : {}) });
  return model ? { model, metric: model.scoring ? impactMetricOf(model.scoring) : "roto" } : null;
}
