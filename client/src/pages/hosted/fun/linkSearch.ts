/**
 * A screen's place in the address bar, read as React state: the search string, read again when the reader goes back or
 * forward and when `event` fires (what the screen's own writer sends after it changes the link).
 */
import { useCallback, useSyncExternalStore } from "react";

const readSearch = () => window.location.search;
const serverSearch = () => "";

export function useLinkSearch(event: string): string {
  const subscribe = useCallback((onChange: () => void) => {
    window.addEventListener("popstate", onChange);
    window.addEventListener(event, onChange);
    return () => {
      window.removeEventListener("popstate", onChange);
      window.removeEventListener(event, onChange);
    };
  }, [event]);
  return useSyncExternalStore(subscribe, readSearch, serverSearch);
}

/** This page's address with another search string. */
export const hereWith = (search: string) => `${window.location.pathname}${search}${window.location.hash}`;
