/** The admin pages. Anyone else gets what a page that is not there gives, and a signed-out visitor is asked to sign in. */
import type { ReactNode } from "react";
import { Redirect } from "wouter";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { SIGNIN_PATH } from "@/lib/signupFlow";
import { Page } from "../Page";
import { NotFound } from "../pages";
import { Leagues } from "./Leagues";
import { Members } from "./Members";
import { SiteHealth } from "./SiteHealth";
import { HEALTH_PATH, LEAGUES_PATH, MEMBERS_PATH, useSiteAdmin } from "./siteAdmin";

function AdminPage({ title, path, children }: { title: string; path: string; children: ReactNode }) {
  const { user, isLoading } = useAuth();
  const admin = useSiteAdmin();
  if (!isLoading && !user) return <Redirect to={`${SIGNIN_PATH}?next=${encodeURIComponent(path)}`} replace />;
  if (user && !admin.isLoading && !admin.isAdmin) return <NotFound />;
  return <Page title={title} noIndex wide>{admin.isAdmin ? children : <Skeleton className="mt-6 h-96 w-full" />}</Page>;
}

export const SiteHealthPage = () => <AdminPage title="Site Health" path={HEALTH_PATH}><SiteHealth /></AdminPage>;
export const AllLeaguesPage = () => <AdminPage title="All Leagues" path={LEAGUES_PATH}><div className="mt-6"><Leagues /></div></AdminPage>;
export const MembersPage = () => <AdminPage title="Members" path={MEMBERS_PATH}><div className="mt-6"><Members /></div></AdminPage>;
