/**
 * The draft's Lock Screen card as Apple delivers it: the Live Activity's fixed facts and its moving state. Part of the
 * iPhone app's API contract, under appApi.ts's rules (additive changes only; appApi.test.ts pins every field). In its own
 * file because the push worker (server/hosted/liveActivityPush.ts) needs these two shapes and nothing else of the contract.
 */
import { z } from "zod";

const timestamp = z.string().datetime({ offset: true });
const count = z.number().int().nonnegative();

/**
 * The Swift ActivityAttributes, fixed for an activity's life. A push-to-start carries these; an activity the app starts
 * itself should fill them the same way.
 */
export const AppLiveActivityAttributesSchema = z.object({ draftId: z.string(), leagueId: z.string(), leagueName: z.string() });
export type AppLiveActivityAttributes = z.infer<typeof AppLiveActivityAttributesSchema>;

/**
 * The ContentState every push carries, under aps.content-state. Nothing here is a Swift Date: ActivityKit decodes with
 * JSONDecoder's default date strategy, so `deadline` and `serverNow` decode as String. iOS drops a push it cannot decode
 * without a word, so every field that can be null is an optional in Swift.
 * No field holds money, a queue, a bid or an offer, in any draft (shared/hosted/liveActivity.ts).
 */
export const AppLiveActivityStateSchema = z.object({
  status: z.enum(["scheduled", "active", "paused", "complete"]),
  format: z.enum(["snake", "auction", "sealed"]),
  /** pick: a team is up. nominate: an auction team is up to name a player. bid: a lot is out, with no team or clock shown. */
  phase: z.enum(["pick", "nominate", "bid"]),
  /** The overall pick, or the lot number in an auction. */
  pickNo: z.number().int().positive().nullable(),
  /** Null in an auction. */
  round: z.number().int().positive().nullable(),
  /**
   * The pick's place in its round, 1 to `teamCount`, as "Round 2, Pick 4" reads it; null in an auction and while no
   * pick is up. Added Nov 8 2026, so optional in the contract; every push from then on carries it.
   */
  slotInRound: z.number().int().positive().nullable().optional(),
  /** Teams in the draft, in an auction too; null before the draft has an order. Added Nov 8 2026, as `slotInRound`. */
  teamCount: count.nullable().optional(),
  onClock: z.object({ franchiseId: z.string(), name: z.string() }).nullable(),
  /** One of this member's teams is the one up. */
  myTurn: z.boolean(),
  /** When the clock runs out. Null while paused, with no clock, and while a lot is out for bids. */
  deadline: timestamp.nullable(),
  /** The latest pick. Null before the first, and always in a sealed auction. */
  lastPick: z.object({ pickNo: z.number().int().positive(), teamName: z.string(), playerName: z.string().nullable() }).nullable(),
  serverNow: timestamp,
});
export type AppLiveActivityState = z.infer<typeof AppLiveActivityStateSchema>;
