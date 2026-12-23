/** The league site's page frame, in place of client/src/lib/siteFrame.ts: a plain header and footer, no extra menu. */
import { Link } from "wouter";
import { SignInDialog } from "@/components/auth/SignInDialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/use-auth";
import { SITE_NAME } from "@/lib/siteName";
import { FUN_KINDS } from "@shared/hosted/funRules";
import { MY_LEAGUES_PATH } from "@shared/hosted/leagueLinks";
import { Home, PlusCircle, ScrollText, Users } from "lucide-react";
import { useState } from "react";
import { ChangePassword } from "./accounts/ChangePassword";
import { UpdateNotice } from "./admin/UpdateNotice";
import { useCanStart } from "./hosts/canStart";
import { SITE } from "./siteFacts";
import { VALUES_CREDIT } from "@shared/hosted/valuesApi";
import { ADMIN_PAGES, useSiteAdmin } from "./admin/siteAdmin";

/** The site's own pages, for its admins. Asked when the menu first opens. */
function AdminLinks() {
  if (!useSiteAdmin().isAdmin) return null;
  return (
    <>
      {ADMIN_PAGES.map((p) => <DropdownMenuItem key={p.path} asChild><Link href={p.path}>{p.title}</Link></DropdownMenuItem>)}
      <DropdownMenuSeparator />
    </>
  );
}

const navLink = "text-sm font-medium text-muted-foreground hover:text-foreground";

function Account() {
  const { user, isLoading, logout } = useAuth();
  const [signIn, setSignIn] = useState(false);
  const [password, setPassword] = useState(false);
  if (isLoading) return <span className="h-8 w-20" aria-hidden />;
  if (!user) return (
    <>
      <Button size="sm" onClick={() => setSignIn(true)}>Sign in</Button>
      <SignInDialog open={signIn} onClose={() => setSignIn(false)} />
    </>
  );
  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button size="sm" variant="outline">Account</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <div className="px-2 py-1.5 text-sm text-muted-foreground">{user.email}</div>
        <AdminLinks />
        <DropdownMenuItem onSelect={() => setPassword(true)}>Change password</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void logout()}>Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {password && <ChangePassword onClose={() => setPassword(false)} />}
    </>
  );
}

export function Header() {
  const { may } = useCanStart();
  return (
    <>
    <UpdateNotice />
    <header className="border-b border-border bg-background">
      <div className="container mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-5 gap-y-1 px-4 py-3">
        <Link href="/" className="flex w-full items-center gap-3 font-display text-2xl leading-none text-foreground sm:mr-auto sm:w-auto">
          {SITE.logo && <img src={SITE.logo} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover" />}{SITE_NAME}
        </Link>
        <Link href={MY_LEAGUES_PATH} className={navLink}>My Leagues</Link>
        {may && <Link href="/leagues/new" className={navLink}>Host a League</Link>}
        <div className="ml-auto sm:ml-0"><Account /></div>
      </div>
    </header>
    </>
  );
}

/** The mark tells FanRanked how many visits come from league sites. */
const POWERED_BY = `${VALUES_CREDIT.url}/?utm_source=league-site&utm_medium=powered-by`;

export function Footer() {
  return (
    <footer className="mt-10 border-t border-border">
      <div className="container mx-auto flex max-w-[1200px] flex-wrap gap-x-5 gap-y-2 px-4 py-5 text-sm text-muted-foreground">
        <span className="w-full sm:mr-auto sm:w-auto">{SITE_NAME}</span>
        <Link href="/leagues/market" className="hover:text-foreground">Join a League</Link>
        {/* The license asks a site to offer its visitors the code. A host who changes it links their own copy in Site Health. */}
        <a href={SITE.source} target="_blank" rel="noopener noreferrer" className="hover:text-foreground">Source Code</a>
        <a href={POWERED_BY} target="_blank" rel="noopener" className="hover:text-foreground">Powered by FanRanked</a>
        {HAS_RULES_PAGE && <Link href="/leagues/rules" className="hover:text-foreground">Side Game Rules</Link>}
      </div>
    </footer>
  );
}

/** The rules page explains the side games, so a site without any has none. A season league has its rules on its own tab. */
export const HAS_RULES_PAGE = FUN_KINDS.length > 0;

export const LeaguesMenu = (_props?: any) => <></>;
export const SyncMachinePointer = (_props?: any) => null;
export const HAS_LEAGUE_SYNC = false;

export type LeaguesTab = "home" | "join" | "host" | "rules" | "samples" | "sync" | "demo" | "open";

/** The phone hub's tabs, and the rules in its More sheet. */
export const LEAGUES_MENU: { tab: LeaguesTab; label: string; href: string }[] = [
  { tab: "join", label: "Join a League", href: "/leagues/market" },
  { tab: "host", label: "Host a League", href: "/leagues/new" },
  ...(HAS_RULES_PAGE ? [{ tab: "rules" as const, label: "Rules", href: "/leagues/rules" }] : []),
];
type MenuTab = { tab: LeaguesTab; label: string; href: string };
export const openTab = (_nowMs: number): MenuTab & { tab: "open" } | null => null;
export const demoTab = (_access: unknown): MenuTab & { tab: "demo" } | null => null;
export const leaguesTabOf = (path: string): LeaguesTab | null => (path === MY_LEAGUES_PATH ? "home" : LEAGUES_MENU.find((t) => t.href === path)?.tab ?? null);
export const useDemoAccess = (..._given: unknown[]) => ({ access: null });

export const SITE_BOTTOM_ITEMS = [
  { key: "Leagues", label: "Leagues", icon: Home, href: MY_LEAGUES_PATH },
  { key: "Join", label: "Join", icon: Users, href: "/leagues/market" },
  { key: "Host", label: "Host", icon: PlusCircle, href: "/leagues/new" },
  ...(HAS_RULES_PAGE ? [{ key: "Rules", label: "Rules", icon: ScrollText, href: "/leagues/rules" }] : []),
];
