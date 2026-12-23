import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { bookFromPlayerValues, projectionRequestFor, type PlayerValuesLike, type ProjectionBook } from "@shared/mockDraft/pickImpact";
import type { DraftConfig } from "@shared/mockDraft/types";

/** What the Command Center room reads: Frank lines and dollars by pool id. */
export interface MockProjections {
  book: ProjectionBook;
  dollars: ReadonlyMap<string, number>;
  /** Season the lines are for (next season off-season). */
  season: number | null;
  /** "preseason" (next season's full-season lines) or "ros" (rest of this season), as the endpoint answered. */
  basis?: string | null;
  loading: boolean;
  /** The endpoint's answer as sent, for a caller that reads its two sides apart (an auction's split, auctionValues.ts). */
  raw?: PlayerValuesLike | null;
}

const EMPTY: MockProjections = { book: new Map(), dollars: new Map(), season: null, loading: false };

/**
 * Frank projection lines + dollars for the baseball mock room, from the public
 * player-values endpoint (no new server route). One request per league shape,
 * cached for an hour; `null` config (football, setup screen) asks for nothing.
 * `per600` asks for the same league's Per 600 PA lines (pickImpact.ts projectionRequestFor), under their own cache key.
 * `request` asks with a body built elsewhere instead of from `config` (an auction's economy, shared/mockDraft/
 * auctionValues.ts auctionValuesRequest); null asks for nothing.
 */
export function useMockProjections(
  config: Pick<DraftConfig, "teams" | "slots" | "sport"> | null,
  opts: { per600?: boolean; request?: object | null } = {},
): MockProjections {
  const per600 = opts.per600 === true;
  const given = opts.request !== undefined;
  const room = !given && config && config.sport === "baseball" ? projectionRequestFor(config, { per600 }) : null;
  const req = given ? opts.request ?? null : room;
  const key = given ? (req ? `request:${JSON.stringify(req)}` : "off")
    : room ? `${room.config.teams}:${room.config.rosterHitters}:${room.config.rosterPitchers}${per600 ? ":per600" : ""}` : "off";
  const { data, isLoading } = useQuery<PlayerValuesLike & { season?: number; basis?: string }>({
    queryKey: ["mock-draft-projections", key],
    queryFn: async () => (await apiRequest("POST", "/api/projections/player-values", req)).json(),
    enabled: !!req,
    staleTime: 60 * 60 * 1000,
  });
  return useMemo(() => {
    if (!req) return EMPTY;
    const { book, dollars } = bookFromPlayerValues(data);
    return { book, dollars, season: data?.season ?? null, basis: data?.basis ?? null, loading: isLoading, raw: data ?? null };
    // `key` captures req.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, isLoading, key]);
}
