/**
 * MLB divisions for the Playoff Draft field (Draft tab Direction A, Sep 27 2026), shared by the
 * /fun/field route (server/hosted/fun/playoffField.ts) and the Draft tab (client draftTab.ts).
 */

/** statsapi division ids to names. */
export const DIVISION_NAMES: Record<number, string> = { 201: "AL East", 202: "AL Central", 200: "AL West", 204: "NL East", 205: "NL Central", 203: "NL West" };

/** Each league's divisions in East, Central, West order. */
export const LEAGUE_DIVISIONS = { AL: ["AL East", "AL Central", "AL West"], NL: ["NL East", "NL Central", "NL West"] } as const;

/** Every division in display order. */
export const DIVISION_ORDER: string[] = [...LEAGUE_DIVISIONS.AL, ...LEAGUE_DIVISIONS.NL];

/** One club on the field board: its record, and whether it is in (the field once set, else still alive). */
export interface DivisionRow { id: number; abbrev: string | null; league: "AL" | "NL"; division: string; wins: number; losses: number; seed: number | null; bye: boolean; in: boolean }
