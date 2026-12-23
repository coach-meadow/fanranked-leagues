/**
 * The leagues hub on a phone (spec block hub): the title bar "Leagues" and the leagues menu as four green tabs (My
 * Leagues, Samples, Join, Host) in place of the header's sideways-scrolling row. The menu's other links move into the bar's More sheet. Same reads as today's pages (the leagues home and the
 * demo access the menu reads). The Samples tab is SamplesHubPhone.tsx.
 */
import { useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useLeaguesHome } from "@/hooks/useLeaguesHome";
import { BottomSheet } from "@/components/leagues/phone/kit/PhoneKit";
import { LEAGUES_MENU, demoTab, leaguesTabOf, openTab, useDemoAccess, type LeaguesTab } from "@/lib/siteFrame";
import { SITE_NAME } from "@/lib/siteName";
import { Chevron, OutIcon, OutsidePhone } from "./OutsidePhone";

/** The four tabs: My Leagues (the visitor's leagues home), Samples, Join, Host (the leagues menu's own links). A menu with no such tab has none here. */
function hubTabs(homeHref: string): { tab: LeaguesTab; label: string; href: string }[] {
  const tab = (t: LeaguesTab, label: string) => LEAGUES_MENU.filter((m) => m.tab === t).map((m) => ({ tab: t, label, href: m.href }));
  return [{ tab: "home", label: "My Leagues", href: homeHref }, ...tab("samples", "Samples"), ...tab("join", "Join"), ...tab("host", "Host")];
}

function MoreSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { access } = useDemoAccess();
  const theOpen = openTab(Date.now());
  const demo = demoTab(access);
  const rows = [...(theOpen ? [theOpen] : []), ...(demo ? [demo] : []), ...LEAGUES_MENU.filter((m) => m.tab === "rules" || m.tab === "sync"), { tab: "site", label: `${SITE_NAME} Home`, href: "/" }];
  return (
    <BottomSheet open={open} title="More" onClose={onClose}>
      <div className="hpo-sheet" data-testid="hub-more">
        {rows.map((r) => <Link key={r.tab} href={r.href} className="lrow" onClick={onClose}><span><b>{r.label}</b></span><Chevron /></Link>)}
      </div>
    </BottomSheet>
  );
}

/** The hub's page: the bar, the four tabs, then the tab's own content. `plain`: content the spec does not redraw (My
 *  Leagues), drawn after the phone scope as today. */
export function HubPhone({ children, plain }: { children?: ReactNode; plain?: ReactNode }) {
  const [location] = useLocation();
  const home = useLeaguesHome();
  const active = leaguesTabOf(location);
  const [more, setMore] = useState(false);
  const tabs = (
    <nav className="ptabs hpo-tabs" aria-label="Leagues" data-testid="hub-tabs">
      {hubTabs(home.href).map((t) => <Link key={t.tab} href={t.href} className={active === t.tab ? "on" : undefined} aria-current={active === t.tab ? "page" : undefined}>{t.label}</Link>)}
    </nav>
  );
  const right = <button type="button" className="ib" aria-label="More" onClick={() => setMore(true)}><OutIcon name="more" /></button>;
  if (plain !== undefined) {
    return (
      <>
        <OutsidePhone title="Leagues" back={null} tabs={tabs} testId="hub-phone" right={right} headOnly />
        {plain}
        <div className="smp hpo-layer"><MoreSheet open={more} onClose={() => setMore(false)} /></div>
      </>
    );
  }
  return (
    <OutsidePhone title="Leagues" back={null} tabs={tabs} testId="hub-phone" right={right}>
      {children}
      <MoreSheet open={more} onClose={() => setMore(false)} />
    </OutsidePhone>
  );
}
