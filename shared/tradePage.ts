/**
 * Which calculator prices a league's trades. A redraft league is one season, so it is priced on Frank's dollars for
 * that season (/trade/redraft). A dynasty or keeper league is priced on the dynasty board with the Seven-Year Window
 * (/trade), every player alike: a keeper mark is one team's plan before the trade, never a price.
 */
export function tradePageFor(leagueType: string | null | undefined): "/trade" | "/trade/redraft" {
  return leagueType === "redraft" ? "/trade/redraft" : "/trade";
}
