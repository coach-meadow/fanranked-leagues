import { useCallback, useState } from "react";

const PHONE_STATS_KEY = "fr-room-phone-stats";

/** The phone room's Show Stats, per device: off until a manager turns it on, so the list starts as it
 *  was. Its own module so the room's tests, which stub useRoomStats, read the real one.
 */
export function usePhoneShowStats(): [boolean, (on: boolean) => void] {
  const [on, setOwn] = useState<boolean>(() => {
    try { return localStorage.getItem(PHONE_STATS_KEY) === "1"; } catch { return false; }
  });
  const set = useCallback((v: boolean) => {
    setOwn(v);
    try { localStorage.setItem(PHONE_STATS_KEY, v ? "1" : "0"); } catch { /* storage blocked: the choice holds for this visit */ }
  }, []);
  return [on, set];
}
