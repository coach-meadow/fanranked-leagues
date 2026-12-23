import { useLayoutEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { getQueryFn, queryClient } from "@/lib/queryClient";
import { seedLeagueViewAsFromUrl, flushSeededLeagueViewAs, isHostedQueryKey, viewAsSeedPending } from "@/lib/leagueViewAs";

const adminCheckQueryFn = getQueryFn<{ isAdmin: boolean } | null>({ on401: "returnNull" });

/**
 * Admin league view-as from a `?viewAs=` link, for a confirmed admin only.
 * Only a page opened with the parameter asks the admin check (most admins already have it cached by the header).
 * The seed runs during render once the check answers; the effect announces it to the banner after mount and drops
 * league reads cached under the old view. Returns false while the parameter waits on the check: the page holds its
 * first league request until then, so that request already carries the header.
 */
export function useLeagueViewAsSeed(leagueKey: string): boolean {
  const waiting = viewAsSeedPending();
  const admin = useQuery<{ isAdmin: boolean } | null>({ queryKey: ["/api/admin/check"], queryFn: adminCheckQueryFn, enabled: waiting, retry: false });
  const isAdmin = admin.isError ? false : admin.data === undefined ? null : admin.data?.isAdmin === true;
  seedLeagueViewAsFromUrl(leagueKey, waiting ? isAdmin : null);
  const ready = !viewAsSeedPending();
  useLayoutEffect(() => {
    const seededAt = flushSeededLeagueViewAs();
    if (seededAt == null) return;
    void queryClient.resetQueries({ predicate: (q) => isHostedQueryKey(q.queryKey) && q.state.dataUpdatedAt > 0 && q.state.dataUpdatedAt < seededAt });
  }, [leagueKey, ready]);
  return ready;
}
