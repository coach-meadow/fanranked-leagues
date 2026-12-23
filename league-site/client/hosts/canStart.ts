/** Whether the visitor may start a league here: the server's answer for a member (use-can-host.ts reads the same), the site's rule until it comes. */
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import type { HostingStatus } from "@/hooks/use-can-host";
import { SITE } from "../siteFacts";

export const HOSTING_QUERY = ["/api/hosted/hosting"];
export function useCanStart(): { may: boolean; isLoading: boolean } {
  const { user, isLoading } = useAuth();
  const q = useQuery<HostingStatus>({ queryKey: HOSTING_QUERY, enabled: Boolean(user) });
  return { may: q.data ? q.data.openKinds.includes("dynasty") : SITE.anyoneStarts, isLoading: isLoading || (Boolean(user) && q.isLoading) };
}
