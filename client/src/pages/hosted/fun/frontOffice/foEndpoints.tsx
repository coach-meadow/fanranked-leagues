/**
 * Where the keeper and dynasty Front Offices read and write (league look R9, Nov 22 2026). The views take their page,
 * their what-if and their save from `useFoEndpoints()`, so a league that is not hosted (a synced league's Keepers tab)
 * can feed the same views from its own reads by wrapping them in `FoEndpointsProvider`. With no provider (every hosted
 * league) the endpoints are exactly the hosted URLs the views always called, Draft Picks is offered, the card is
 * titled "Front Office", a save reads the league's queries again, the views keep every sentence and a player's name
 * opens the hosted card.
 */
import { createContext, useContext, type ReactNode } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { invalidateLeague } from "../leagueKeys";

export type FoKind = "keeper" | "dynasty";

/** The team a save is for: the reader's own team saves without naming it, as the hosted write always took it. */
export interface FoSaveTeam { franchiseId: string; mine: boolean }

export interface FoEndpoints {
  /** The page's URL, which is also its query key (the default query function fetches the URL). */
  pageUrl: (leagueId: string, kind: FoKind) => string;
  /** Asks for a team as it would stand; saves nothing. The body is the view's own (keeper: team and playerIds; dynasty:
   *  team and scenario). */
  whatIf: (leagueId: string, kind: FoKind, body: unknown) => Promise<Response>;
  /** Saves a team's keepers. */
  save: (leagueId: string, team: FoSaveTeam, playerIds: readonly string[]) => Promise<Response>;
  /** Whether the Draft Picks view is offered. */
  picks: boolean;
  /** The card's head; empty: no title in the card (the synced look, whose tab head already says Keepers). */
  title: string;
  /** What the load-failure card names ("The Front Office could not load"). */
  failWhat: string;
  /** After a save: read the page again and whatever else shows the keepers. */
  refresh: (qc: QueryClient, leagueId: string, pageUrl: string) => Promise<void>;
  /**
   * Labels and numbers only (the synced league look, ROUND2): the explanatory sentences, the hosted league's settings
   * links and the draft-order columns a league without a draft order cannot fill are left out.
   */
  bare: boolean;
  /** On a phone the league table (League Keepers, League Assets) sits in a card inside a 16px gutter (the synced look);
   *  absent: edge to edge, as every hosted league draws it. */
  phoneCard?: boolean;
  /** The page inside the read's answer, where the read wraps it (the synced read sends the page with its book state);
   *  absent: the answer is the page. */
  pageOf?: (data: unknown) => unknown;
  /** How an age prints ("Age 33.4" in the synced look); absent: the Front Office's own "Age 33". */
  ageText?: ((age: number) => string) | null;
  /** One more view after the Front Office's own, as a card of its own under the tabs (the synced league's Commissioner
   *  view); absent: the views are the Front Office's. */
  extra?: { key: string; label: string; render: (phone: boolean) => ReactNode } | null;
  /** Opens a player's card; null: a name opens the hosted player card (or his page outside a league). */
  openPlayer: ((playerId: string) => void) | null;
}

const HOSTED_PATH: Record<FoKind, string> = { keeper: "front-office/keepers", dynasty: "front-office/dynasty" };

/** A hosted league's Front Office URL. */
export const hostedFoUrl = (leagueId: string, kind: FoKind) => `/api/hosted/leagues/${leagueId}/${HOSTED_PATH[kind]}`;

/** The hosted league's endpoints: the URLs the Front Office has always called. */
export const HOSTED_FO_ENDPOINTS: FoEndpoints = {
  pageUrl: hostedFoUrl,
  whatIf: (leagueId, kind, body) => apiRequest("POST", `${hostedFoUrl(leagueId, kind)}/what-if`, body),
  save: (leagueId, team, playerIds) => apiRequest("PUT", `/api/hosted/leagues/${leagueId}/keepers`, { playerIds, ...(team.mine ? {} : { franchiseId: team.franchiseId }) }),
  picks: true,
  title: "Front Office",
  failWhat: "The Front Office",
  refresh: async (qc, leagueId, pageUrl) => {
    await qc.invalidateQueries({ queryKey: [pageUrl] });
    void invalidateLeague(qc, leagueId);
  },
  bare: false,
  openPlayer: null,
};

const FoEndpointsContext = createContext<FoEndpoints>(HOSTED_FO_ENDPOINTS);

/** Sets where the Front Office views below read and write. */
export function FoEndpointsProvider({ value, children }: { value: FoEndpoints; children: ReactNode }) {
  return <FoEndpointsContext.Provider value={value}>{children}</FoEndpointsContext.Provider>;
}

/** The endpoints in force: the hosted league's outside a provider. */
export function useFoEndpoints(): FoEndpoints {
  return useContext(FoEndpointsContext);
}

/** A keeper or dynasty Front Office's page: the read every look of it makes, at the endpoints in force. */
export function useFoPage<P>(leagueId: string, kind: FoKind) {
  const { pageUrl, pageOf } = useFoEndpoints();
  return useQuery<P>({ queryKey: [pageUrl(leagueId, kind)], ...(pageOf ? { select: pageOf as (d: unknown) => P } : {}) });
}
