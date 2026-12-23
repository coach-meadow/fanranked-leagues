import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { ANYONE_STARTS_LEAGUES } from "@/lib/siteName";
import { hostingOpenForKind } from "@shared/hosted/hosting";

/**
 * GET /api/hosted/hosting: the server's hosting rule for this caller (server/hosted/hostingGate.ts). `copiesReady`:
 * whether a new league may hold more than one copy of a player; missing counts as not ready.
 */
export type HostingStatus = { openKinds: string[]; fullSeasonOpen: boolean; admin: boolean; copiesReady?: boolean };

/**
 * May this viewer host a league of a given kind (L-C1, Oct 12 2026)? A signed-in viewer gets the server's answer;
 * a signed-out viewer, or one whose answer has not come back yet, gets the rule as it stands for everyone
 * (shared/hosted/hosting.ts), so a "Start one" link never leads a non-admin to a format they cannot create.
 */
export function useCanHost(): (kind: string) => boolean {
  const status = useHostingStatus();
  return (kind) => (status ? status.openKinds.includes(kind) : ANYONE_STARTS_LEAGUES && hostingOpenForKind(kind, false).open);
}

/**
 * The one read of GET /api/hosted/hosting: the server's answer for a signed-in viewer. Undefined while it loads
 * and for a signed-out viewer (the query runs only when signed in). Every hosting check on the client reads it.
 */
export function useHostingStatus(): HostingStatus | undefined {
  const { isAuthenticated } = useAuth();
  const { data } = useQuery<HostingStatus>({ queryKey: ["/api/hosted/hosting"], enabled: isAuthenticated });
  return data;
}
