/**
 * A matchup with its week's live tally laid over it until it is final: the scoreboard read's result for the same
 * matchup in the same week, marked `live`. One home for the rule the League tab, the bracket and the hosted phone
 * screens all use (was a copy in DynastyLeague.tsx and in PlayoffBracket.tsx).
 */
export function withLive(live: any, m: any): any {
  const lv = live?.week === m.week ? ((live.matchups ?? []) as any[]).find((x: any) => x.id === m.id) : null;
  return m.status === "final" || !lv?.result ? m : { ...m, result: lv.result, live: true };
}
