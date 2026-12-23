/** Replies seen per thread, in this browser (hardening plan 4.5): the chat stream marks a thread unread when it has more. */
const key = (leagueId: string) => `fr:threads:${leagueId}`;
function read(leagueId: string): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(key(leagueId)) ?? "{}"); } catch { return {}; }
}
export function repliesSeen(leagueId: string, threadId: string): number { return Number(read(leagueId)[threadId] ?? 0); }
export function markThreadSeen(leagueId: string, threadId: string, replies: number): void {
  try { const m = read(leagueId); m[threadId] = replies; localStorage.setItem(key(leagueId), JSON.stringify(m)); } catch { /* private mode */ }
}
