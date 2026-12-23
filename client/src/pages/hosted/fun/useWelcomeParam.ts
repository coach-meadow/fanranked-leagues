import { useState } from "react";

/**
 * ?welcome=1 after a join or claim opens the welcome sheet once; closing it drops the flag from the URL. Every league
 * shell reads it (JOIN-11): JoinLeague sends each new member to `<league path>?welcome=1` whatever the format.
 */
export function useWelcomeParam(hasSeat: boolean): [boolean, () => void] {
  const [on, setOn] = useState<boolean>(() => { try { return hasSeat && new URLSearchParams(window.location.search).get("welcome") === "1"; } catch { return false; } });
  const close = () => { setOn(false); try { const u = new URL(window.location.href); u.searchParams.delete("welcome"); window.history.replaceState(window.history.state, "", u.toString()); } catch { /* no window */ } };
  return [on, close];
}
