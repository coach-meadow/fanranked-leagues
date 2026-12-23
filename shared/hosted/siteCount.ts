/**
 * The daily count a self-hosted league site sends home: how many leagues and teams it has, under an id made at random.
 * No name, email or address is in it, and the site's owner can turn it off. What comes in is somebody else's word, so
 * it is read strictly and never treated as exact.
 */
import { z } from "zod";

export const SITE_COUNT_PATH = "/api/league-sites/count";

export const siteCountSchema = z.object({
  site: z.string().uuid(),
  version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/),
  leagues: z.number().int().min(0).max(10_000),
  /** Teams with someone running them. */
  teams: z.number().int().min(0).max(200_000),
}).strict();
export type SiteCount = z.infer<typeof siteCountSchema>;
