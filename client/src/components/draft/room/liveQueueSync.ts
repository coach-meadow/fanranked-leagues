/**
 * The live room's queue against the server's (DC1, Nov 22 2026). The room used to read the manager's queue once, when it
 * first drew, and write its own copy back whenever a queued player was drafted, so a queue changed in the app or another
 * tab, or the other team of a manager running two, was overwritten with the old list.
 *
 * Now the room saves only the manager's own edits, and takes the server's queue whenever it changes from outside the
 * room: another team to act for (the switcher, or the clock moving to the manager's other team), or a save made on
 * another screen that came in with a fresh read of the draft. Its own saves coming back are not news.
 */

/** The server's queue as the room last read it: the team it belongs to and its players in order. */
export interface ServerQueue { owner: string | null; queue: readonly string[] }

/** How many of the room's own saves it remembers, to know them when they come back. */
export const SENT_QUEUES_KEPT = 10;

const sig = (q: readonly string[]) => q.join(",");

/**
 * What a fresh read of the server's queue means for the room: "same" when nothing moved, "own" when it is a list this
 * room saved for the same team (`sent` holds those lists, newest last), else "adopt": the room shows it.
 */
export function serverQueueNews(seen: ServerQueue, next: ServerQueue, sent: readonly string[]): "same" | "own" | "adopt" {
  if (seen.owner !== next.owner) return "adopt";
  if (sig(seen.queue) === sig(next.queue)) return "same";
  return sent.includes(sig(next.queue)) ? "own" : "adopt";
}

/** The room's saved lists after one more save, keeping the newest SENT_QUEUES_KEPT. */
export function rememberSent(sent: readonly string[], queue: readonly string[]): string[] {
  return [...sent, sig(queue)].slice(-SENT_QUEUES_KEPT);
}
