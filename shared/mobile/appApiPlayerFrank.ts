/**
 * Frank on the app's player card (GET /leagues/:id/players/:playerId), added Dec 12 2026 for the redesigned card: his
 * seven seasons from Frank priced in this league's settings, their total and its rank (the website card's Value tab:
 * GET /api/hosted/leagues/:id/fun/player/:playerId/frank, server/hosted/cardValue.ts playerCardFrank), and his projected
 * season's dollars and rank (the website card's projection row). The same rules as appApi.ts: a public contract,
 * additive only, pinned field by field in appApiPlayerFrank.test.ts. Enums can grow; the app decodes each with an
 * unknown case. This file imports nothing from appApi.ts, which takes these schemas into the card.
 */
import { z } from "zod";

/**
 * One season of the window. `earned`: a season he played (its dollars what he earned); Frank's projected seasons are
 * false. The card carries Frank's seasons only: his played seasons in this league's money are the /career answer's
 * (`seasons[].dollars`), a read too slow for the card, and the website's Value tab draws his last five of them before
 * Frank's, from two reads too. `value`: the season's dollars in this league's settings. `low` and `high`: Frank's 25th
 * and 75th percentile, moved with his dollars; null on an earned season and on the first projected season, as the
 * website's Frank Seven-Year Window draws it (its range bars start the season after the first projected one). `age`: his
 * age that season (on June 30). `rank`: his place that season among every player in Frank's set, priced the same way.
 */
export const AppPlayerFrankSeasonSchema = z.object({
  season: z.number().int(),
  age: z.number().nullable(),
  earned: z.boolean(),
  value: z.number().nullable(),
  low: z.number().nullable(),
  high: z.number().nullable(),
  rank: z.number().int().nullable().optional(),
});
export type AppPlayerFrankSeason = z.infer<typeof AppPlayerFrankSeasonSchema>;

/**
 * Frank's seven seasons for him in this league's settings, oldest first. `total`: the seasons added up, to the tenth (the
 * website's "Frank Seven-Year" figure, which prints it rounded to the dollar); `rank` its place among every player in
 * Frank's set priced the same way, `of` how many players that is ("#25 of 6,518"). `window`: the first and last season.
 * `basis` "league": priced in this league's settings; "standard": Frank's standard 12-team dollars, where this league's
 * settings cannot be read (the website says so under the window).
 */
export const AppPlayerFrankSchema = z.object({
  seasons: z.array(AppPlayerFrankSeasonSchema),
  total: z.number().nullable().optional(),
  rank: z.number().int().nullable().optional(),
  of: z.number().int().nullable().optional(),
  window: z.object({ from: z.number().int(), to: z.number().int() }).optional(),
  basis: z.enum(["league", "standard"]).optional(),
});
export type AppPlayerFrank = z.infer<typeof AppPlayerFrankSchema>;

/**
 * His projected season in this league, the website card's projection row: in season the rest of this season, once the
 * season is over next season's full line (Frank's season, the Value tab's figure). `dollars` and `rank` are this league's
 * Player Values for that projection.
 */
export const AppPlayerProjectedSchema = z.object({
  season: z.number().int(),
  dollars: z.number().nullable(),
  rank: z.number().nullable(),
});
export type AppPlayerProjected = z.infer<typeof AppPlayerProjectedSchema>;
