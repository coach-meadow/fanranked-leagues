/** The site's own admin pages, and whether the visitor may open them. The server decides both, and checks again on each read. */
import { useQuery } from "@tanstack/react-query";
import { ask } from "../ask";
import { useAuth } from "@/hooks/use-auth";

export const HEALTH_PATH = "/site";
export const LEAGUES_PATH = "/site/leagues";
export const MEMBERS_PATH = "/site/members";
export const SOURCES_PATH = "/setup/sources";
export const ADMIN_PAGES = [
  { path: LEAGUES_PATH, title: "All Leagues" },
  { path: HEALTH_PATH, title: "Site Health" },
  { path: MEMBERS_PATH, title: "Members" },
  { path: SOURCES_PATH, title: "Data Sources" },
  { path: "/setup", title: "Setup" },
];

export function useSiteAdmin(): { isAdmin: boolean; isLoading: boolean } {
  const { user } = useAuth();
  // Keyed by person: the same browser can sign in as someone else.
  const q = useQuery<{ isAdmin: boolean }>({ queryKey: ["/api/admin/check", user?.id], queryFn: () => ask("GET", "/api/admin/check"), enabled: Boolean(user), staleTime: Infinity });
  return { isAdmin: q.data?.isAdmin === true, isLoading: Boolean(user) && q.isLoading };
}
