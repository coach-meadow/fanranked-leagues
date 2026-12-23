/**
 * Team primary colors per sport, keyed by team abbreviation (with the common
 * provider aliases: AZ/ARI, CWS/CHW, WSH/WAS, JAC/JAX, LA/LAR). Consumed via
 * SPORTS[sport].teamColors / getTeamColors() (client/src/lib/team-colors.ts).
 * Values are the official primaries; text is picked for contrast. FA is the
 * free-agent grey both sports share.
 */

export interface TeamColor {
  bg: string;
  text: string;
}

/** Fallback for unknown abbreviations and free agents. */
export const FALLBACK_TEAM_COLOR: TeamColor = { bg: "#6B7280", text: "#FFFFFF" };

/** MLB team primary colors for team abbreviation badges. */
export const MLB_TEAM_COLORS: Readonly<Record<string, TeamColor>> = {
  ARI: { bg: "#A71930", text: "#FFFFFF" },
  AZ: { bg: "#A71930", text: "#FFFFFF" }, // statsapi abbreviation for ARI
  ATL: { bg: "#CE1141", text: "#FFFFFF" },
  ATH: { bg: "#003831", text: "#EFB21E" },
  BAL: { bg: "#DF4601", text: "#FFFFFF" },
  BOS: { bg: "#BD3039", text: "#FFFFFF" },
  CHC: { bg: "#0E3386", text: "#FFFFFF" },
  CHW: { bg: "#27251F", text: "#FFFFFF" },
  CWS: { bg: "#27251F", text: "#FFFFFF" }, // statsapi abbreviation for CHW
  CIN: { bg: "#C6011F", text: "#FFFFFF" },
  CLE: { bg: "#E50022", text: "#FFFFFF" },
  COL: { bg: "#33006F", text: "#C4CED4" },
  DET: { bg: "#0C2340", text: "#FA4616" },
  HOU: { bg: "#002D62", text: "#EB6E1F" },
  KC: { bg: "#004687", text: "#FFFFFF" },
  LAA: { bg: "#BA0021", text: "#FFFFFF" },
  LAD: { bg: "#005A9C", text: "#FFFFFF" },
  MIA: { bg: "#00A3E0", text: "#000000" },
  MIL: { bg: "#FFC52F", text: "#12284B" },
  MIN: { bg: "#D31145", text: "#FFFFFF" },
  NYM: { bg: "#002D72", text: "#FF5910" },
  NYY: { bg: "#003087", text: "#FFFFFF" },
  OAK: { bg: "#003831", text: "#EFB21E" },
  PHI: { bg: "#E81828", text: "#FFFFFF" },
  PIT: { bg: "#27251F", text: "#FDB827" },
  SD: { bg: "#2F241D", text: "#FFC425" },
  SF: { bg: "#FD5A1E", text: "#27251F" },
  SEA: { bg: "#005C5C", text: "#FFFFFF" },
  STL: { bg: "#C41E3A", text: "#FFFFFF" },
  TB: { bg: "#092C5C", text: "#8FBCE6" },
  TEX: { bg: "#C0111F", text: "#FFFFFF" },
  TOR: { bg: "#134A8E", text: "#FFFFFF" },
  WAS: { bg: "#AB0003", text: "#FFFFFF" },
  WSH: { bg: "#AB0003", text: "#FFFFFF" },
  FA: { bg: "#6B7280", text: "#FFFFFF" },
};

/** NFL team primary colors. Keys follow the Sleeper spine's abbreviations,
 *  with the common aliases. */
export const NFL_TEAM_COLORS: Readonly<Record<string, TeamColor>> = {
  ARI: { bg: "#97233F", text: "#FFFFFF" },
  ATL: { bg: "#A71930", text: "#FFFFFF" },
  BAL: { bg: "#241773", text: "#FFFFFF" },
  BUF: { bg: "#00338D", text: "#FFFFFF" },
  CAR: { bg: "#0085CA", text: "#101820" },
  CHI: { bg: "#0B162A", text: "#C83803" },
  CIN: { bg: "#FB4F14", text: "#101820" },
  CLE: { bg: "#311D00", text: "#FF3C00" },
  DAL: { bg: "#003594", text: "#FFFFFF" },
  DEN: { bg: "#FB4F14", text: "#002244" },
  DET: { bg: "#0076B6", text: "#FFFFFF" },
  GB: { bg: "#203731", text: "#FFB612" },
  HOU: { bg: "#03202F", text: "#FFFFFF" },
  IND: { bg: "#002C5F", text: "#FFFFFF" },
  JAX: { bg: "#006778", text: "#D7A22A" },
  JAC: { bg: "#006778", text: "#D7A22A" },
  KC: { bg: "#E31837", text: "#FFB81C" },
  LAC: { bg: "#0080C6", text: "#FFC20E" },
  LAR: { bg: "#003594", text: "#FFA300" },
  LA: { bg: "#003594", text: "#FFA300" },
  LV: { bg: "#000000", text: "#A5ACAF" },
  MIA: { bg: "#008E97", text: "#FFFFFF" },
  MIN: { bg: "#4F2683", text: "#FFC62F" },
  NE: { bg: "#002244", text: "#FFFFFF" },
  NO: { bg: "#D3BC8D", text: "#101820" },
  NYG: { bg: "#0B2265", text: "#FFFFFF" },
  NYJ: { bg: "#125740", text: "#FFFFFF" },
  PHI: { bg: "#004C54", text: "#A5ACAF" },
  PIT: { bg: "#FFB612", text: "#101820" },
  SEA: { bg: "#002244", text: "#69BE28" },
  SF: { bg: "#AA0000", text: "#B3995D" },
  TB: { bg: "#D50A0A", text: "#FFFFFF" },
  TEN: { bg: "#0C2340", text: "#4B92DB" },
  WAS: { bg: "#5A1414", text: "#FFB612" },
  WSH: { bg: "#5A1414", text: "#FFB612" },
  FA: { bg: "#6B7280", text: "#FFFFFF" },
};
