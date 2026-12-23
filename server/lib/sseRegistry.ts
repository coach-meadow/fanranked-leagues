/**
 * Open Server-Sent Events streams, so shutdown can end them.
 *
 * Why: httpServer.close() waits for every open connection, and an SSE stream
 * (hosted live scores, the draft room, the history backfill) never finishes on
 * its own. With a few league pages open, SIGTERM never drained and Railway hit
 * the 20 s forced exit on every deploy. Each SSE handler calls
 * trackSseStream(res) once its headers are out; shutdown calls
 * endAllSseStreams(), and the browsers reconnect to the new instance on their
 * own (every stream sends `retry:`). The vitals line reports the count.
 */

/** The slice of an Express/Node response this needs; tests pass a stub. */
export interface SseResponse {
  end: () => unknown;
  on?: (event: "close", fn: () => void) => unknown;
}

export interface SseRegistry {
  /** Register an open stream; it unregisters itself when the response closes. Returns an explicit untrack. */
  track: (res: SseResponse) => () => void;
  /** End every open stream; returns how many were ended. */
  endAll: () => number;
  /** Streams open right now. */
  count: () => number;
}

export function createSseRegistry(): SseRegistry {
  const open = new Set<SseResponse>();
  return {
    track(res) {
      open.add(res);
      const untrack = () => { open.delete(res); };
      res.on?.("close", untrack);
      return untrack;
    },
    endAll() {
      const all = Array.from(open);
      open.clear();
      for (const res of all) {
        try { res.end(); } catch { /* socket already gone */ }
      }
      return all.length;
    },
    count: () => open.size,
  };
}

const registry = createSseRegistry();

export const trackSseStream = registry.track;
export const endAllSseStreams = registry.endAll;
export const openSseStreamCount = registry.count;
