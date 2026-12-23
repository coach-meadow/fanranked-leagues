/**
 * Whether this viewer sees Hosted Leagues on Phones on this page (hostedPhoneLook.ts has the rule). `?look=phone` stores
 * the switch for an admin; `?look=off` clears it. The admin check is asked only when the screens could turn on (switch
 * on or asked for, phone width, an eligible page), under the key the site's other admin checks read
 * (["/api/admin/check"]), so no one else makes a new request. `pending`: the screens could turn on and that check is
 * (or the sign-in itself) still in flight, so the page holds its first-load skeleton for a moment instead of drawing today's page first; false
 * for everyone the screens cannot reach.
 */
import { useEffect, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearch } from "wouter";
import { getQueryFn } from "@/lib/queryClient";
import { useAuth } from "@/hooks/use-auth";
import { useIsMobile } from "@/hooks/use-mobile";
import { HOSTED_PHONE_LOOK_KEY, hostedPhoneFlagWrite, hostedPhoneOn, hostedPhoneParamOf, hostedPhoneWanted, readHostedPhoneFlag, writeHostedPhoneFlag } from "./hostedPhoneLook";

const listeners = new Set<() => void>();

const storage = (): Storage | null => (typeof localStorage === "undefined" ? null : localStorage);
const readStored = () => readHostedPhoneFlag(storage());

/** Turn the hosted phone switch on or off in this browser (the address words do this; a menu row may too). */
export function setStoredHostedPhoneLook(on: boolean) {
  writeHostedPhoneFlag(storage(), on);
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => { if (e.key === null || e.key === HOSTED_PHONE_LOOK_KEY) fn(); };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

/** Whether this browser has the hosted phone switch on. */
export function useHostedPhoneStored(): boolean {
  // The server snapshot reads the browser too: the app never renders on a server, and the tests render statically.
  return useSyncExternalStore(subscribe, readStored, readStored);
}

const adminCheckQueryFn = getQueryFn<{ isAdmin: boolean } | null>({ on401: "returnNull" });

/** `eligible`: the page can draw the hosted phone screens (FunLeague passes true for the season shell's league kinds). */
export function useHostedPhoneLook(eligible = true): { on: boolean; pending: boolean } {
  const param = hostedPhoneParamOf(useSearch());
  const stored = useHostedPhoneStored();
  const narrow = useIsMobile();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const wanted = hostedPhoneWanted({ eligible, stored, param, narrow });
  // ?look=phone on a desktop still asks, so an admin can turn the switch on there and then narrow the window.
  const asks = wanted || (param === "on" && eligible);
  const admin = useQuery<{ isAdmin: boolean } | null>({
    queryKey: ["/api/admin/check"],
    queryFn: adminCheckQueryFn,
    enabled: isAuthenticated && asks,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const isAdmin = admin.data?.isAdmin === true;
  // Written for this page's address only: the stored value is read when the address asks.
  useEffect(() => {
    const write = hostedPhoneFlagWrite({ isAdmin, eligible, stored: readStored(), param });
    if (write) setStoredHostedPhoneLook(write === "set");
  }, [param, isAdmin, eligible]);
  return { on: hostedPhoneOn({ isAdmin, eligible, stored, param, narrow }), pending: wanted && (authLoading || (isAuthenticated && admin.isLoading)) };
}
