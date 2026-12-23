/**
 * Where the player profile (PlayerProfile.tsx) reads and what it offers around the league's own records.
 * A synced league's look opens this same card by wrapping it in `ProfileSourceProvider` with its own reads; with no
 * provider (every hosted league, the draft room) the card reads exactly the hosted URLs it always did, offers the Notes
 * tab, the league's moves and every season's Moves tab, prints an owner as his team's name and adds nothing to the actions row.
 */
import { createContext, useContext, type ReactNode } from "react";
import { playerProfileKey } from "./prefetch";
import type { CardPlayer } from "./PlayerCard";

export interface ProfileSource {
  /** The profile's URL, which is also its query key (the default query function fetches the URL). */
  profileUrl: (leagueId: string, playerId: string) => string;
  /** The Career read: each MLB season he played, priced in this league (the Value tab's past seasons). */
  careerUrl: (leagueId: string, playerId: string) => string;
  /** The in-season rolling value's read for a season he picks (`?season=YYYY`; with none, the newest season he played). */
  trendUrl: (leagueId: string, playerId: string) => string;
  /** The Value tab's read of Frank's seven seasons for him, priced in this league's settings (shared/hosted/cardValue.ts). */
  frankUrl: (leagueId: string, playerId: string) => string;
  /** The Notes tab (the league's notes on a player). */
  notes: boolean;
  /** The league's own moves this season from the profile's answer: the Overview's In This League and the Last Move fact. */
  leagueMoves: boolean;
  /** The Overview's Frank seven seasons in this league's settings. */
  sevenYearUrl: (leagueId: string, playerId: string) => string;
  /** The Moves tab's read: his moves in this league in every season it holds; null: no Moves tab. */
  movesUrl: ((leagueId: string, playerId: string) => string) | null;
  /** The rostered fact from the profile's answer, or null to leave it off; null source: FanRanked's share ("Rostered").
   *  Called with no answer while it loads. */
  rostered: ((d: any) => { label: string; value: string } | null) | null;
  /** How one owner prints in the Owner fact; null: his team's name, with "(you)" on the reader's own team. */
  ownerName: ((owner: any) => string) | null;
  /** More actions after the card's own, from the profile's answer (a synced league's Add on Yahoo, Open on Yahoo);
   *  null: none. Called with no answer while it loads. */
  actions: ((d: any, p: CardPlayer) => ReactNode) | null;
}

/** A hosted league's card Overview Frank seven seasons read (the phone card reads it too). */
export const hostedSevenYearUrl = (leagueId: string, playerId: string) => `/api/hosted/leagues/${leagueId}/fun/player/${playerId}/seven-year`;

/** A hosted league's source: the URLs and the tabs the card has always had. */
export const HOSTED_PROFILE_SOURCE: ProfileSource = {
  profileUrl: playerProfileKey,
  careerUrl: (leagueId, playerId) => `/api/hosted/leagues/${leagueId}/fun/player/${playerId}/career`,
  trendUrl: (leagueId, playerId) => `/api/hosted/leagues/${leagueId}/fun/player/${playerId}/trend`,
  frankUrl: (leagueId, playerId) => `/api/hosted/leagues/${leagueId}/fun/player/${playerId}/frank`,
  notes: true,
  leagueMoves: true,
  movesUrl: (leagueId, playerId) => `/api/hosted/leagues/${leagueId}/fun/player/${playerId}/moves`,
  sevenYearUrl: hostedSevenYearUrl,
  rostered: null,
  ownerName: null,
  actions: null,
};

const ProfileSourceContext = createContext<ProfileSource>(HOSTED_PROFILE_SOURCE);

/** Sets where the player profile below reads and what it offers. */
export function ProfileSourceProvider({ value, children }: { value: ProfileSource; children: ReactNode }) {
  return <ProfileSourceContext.Provider value={value}>{children}</ProfileSourceContext.Provider>;
}

/** The source in force: a hosted league's outside a provider. */
export function useProfileSource(): ProfileSource {
  return useContext(ProfileSourceContext);
}
