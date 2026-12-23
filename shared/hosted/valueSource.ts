/**
 * Where a self-hosted league site gets its player values: FanRanked with the host's key, a spreadsheet the host uploads,
 * or last season's stats. Every source answers the same rows, so the league code never knows which one is in use.
 */
export interface ValueRow { mlbamId: number; rank: number; dollars: number | null }
export interface ValueSource { name: string; load(ask: { season: number; leagueId: string | null }): Promise<ValueRow[]> }
