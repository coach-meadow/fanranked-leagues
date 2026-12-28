/**
 * /leagues/new: the door page (on-ramp PRD, Sep 24 2026). Six ways to start (doors.ts):
 * a new full-season league through the setup wizard, opened on the standard type or on
 * a league type picked on its card; a league brought over from Yahoo, Fantrax or another
 * host; a copy of a league you run; or the Playoff Draft on its own form. The door is
 * in the URL (?start=fresh|yahoo|fantrax|host|copy|october) so the Start Another rail and
 * the import cards' OAuth round trips land in the right place; ?kind= picks an
 * October format, or opens the wizard (on that league type for keeper, redraft,
 * guillotine and best ball: the landing's cards). ?start=host with ?connection=
 * opens one connected league (the Connections card link). doors.ts doorFromQuery
 * reads the URL.
 */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLocation, Link } from "wouter";
import { trackLeagueDoorOpen, trackLeagueSetupStart } from "@/lib/analytics";
import { trackSetupFantraxStep } from "@/lib/setupFantraxTracking";
import { useIsMobile } from "@/hooks/use-mobile";
import { TitleBar, BottomBar } from "./AppShell";
import { FantasyNav, CARD_CLS, CARD_CLIP_CLS } from "./DesktopShell";
import { PageFrame } from "./PageFrame";
import { DoorList } from "./DoorList";
import { CopyLeagueCreate } from "./CopyLeagueCreate";
import { SetupWizard } from "./setup/SetupWizard";
import type { WizardState } from "./setup/wizardState";
import type { LeagueTypeChoice } from "@shared/hosted/setup";

import { GAME_START } from "@/lib/gamePages";
import { DOORS, DOOR_COUNT_LINE, doorFromQuery, doorTitle, type Door } from "./doors";
import { SITE_BOTTOM_ITEMS } from "@/lib/siteFrame";
import { SAMPLES_PATH } from "@/lib/siteSamples";
import { FANTRAX_IMPORT_CLOSED_LINE, FANTRAX_IMPORT_CLOSED_TITLE, FANTRAX_IMPORT_OPEN, FantraxImportCreate, HostImportCreate, YahooImportCreate } from "@/lib/siteImports";
import { useHostedPhoneLook } from "../phone/useHostedPhoneLook";
import { MY_LEAGUES_HREF } from "@/lib/leagueFormats";

// The phone page (Hosted Leagues on Phones, slice H6), loaded only for an admin with the hosted phone switch on: none of
// its code or styles reach anyone else, and the site's first load carries none of its file names.
const OutsidePhone = lazy(() => import("../outside/OutsidePhone").then((m) => ({ default: m.OutsidePhone })));
const DoorsPhone = lazy(() => import("../outside/DoorsPhone").then((m) => ({ default: m.DoorsPhone })));
const PHONE_WAIT = <div className="min-h-[100dvh]" aria-busy="true" />;

/** The door, kind and league type the page's URL opens (doorFromQuery). */
const doorFromUrl = () => doorFromQuery(window.location.search);

type NavTab = "mine" | "pool" | "new";
const NAV_TABS: { key: NavTab; label: string }[] = [{ key: "mine", label: "My Leagues" }, { key: "pool", label: "Public Leagues" }, { key: "new", label: "Start a League" }];
/** The door page's title (W091): the phone title bar, the desktop page header and the desktop heading. A door's page carries the door's own title. */
const PAGE_TITLE = "Start a League";
/** The door page's line under its title, the same on phone and desktop (W091). */
const DOOR_PAGE_SUB = "How do you want to start? Friends join free with one link whichever way you go.";
/** The desktop page header's tabs: My Leagues and Public Leagues leave, Start a League is this page. */
const navTo = (navigate: (to: string) => void) => (k: NavTab) => (k === "mine" ? navigate(MY_LEAGUES_HREF) : k === "pool" ? navigate("/leagues/market") : null);

export default function FunCreate() {
  const isMobile = useIsMobile();
  // Hosted Leagues on Phones (slice H6): an admin with the hosted phone switch on, below 768px, gets the approved phone
  // page (no site bar or footer, the doors as rows, the wizard's one sticky footer); everyone else today's page.
  const look = useHostedPhoneLook();
  const [barSub, setBarSub] = useState("");
  const [barRight, setBarRight] = useState<HTMLDivElement | null>(null);
  const [, navigate] = useLocation();
  const [{ door, kind, leagueType }, setState] = useState(doorFromUrl);
  /** The setup this page is editing (W129): going back to the doors and opening the wizard again resumes it with no resume card and no account read. Leaving /leagues/new drops it, and a reload starts over with the resume card. */
  const kept = useRef<WizardState | null>(null);
  /** A door was opened on this page. Until then the visitor is on the door the address named: an ad, a link, a bookmark. */
  const picked = useRef(false);
  const setupCounted = useRef(false);
  useEffect(() => {
    if (!door || setupCounted.current) return;
    setupCounted.current = true;
    trackLeagueSetupStart(door);
  }, [door]);
  /** Opens a door; `leagueType` is a type picked on the Start a New League card (W066), applied by the wizard. */
  const pick = (d: Door | null, leagueType: LeagueTypeChoice | null = null) => {
    picked.current = true;
    if (d) trackLeagueDoorOpen(d);
    setState({ door: d, kind: null, leagueType });
    const url = d ? `/leagues/new?start=${d}` : "/leagues/new";
    try { window.history.replaceState(window.history.state, "", url); } catch { /* no history */ }
    window.scrollTo({ top: 0 });
  };
  useEffect(() => { const onPop = () => setState(doorFromUrl()); window.addEventListener("popstate", onPop); return () => window.removeEventListener("popstate", onPop); }, []);
  /** A door sends the member to another one by its address (the Another Host door, opened on a Fantrax or Yahoo league). */
  const openPath = (path: string) => {
    try { window.history.replaceState(window.history.state, "", path); } catch { /* no history */ }
    setState(doorFromQuery(path.includes("?") ? path.slice(path.indexOf("?")) : ""));
  };
  // A league type from a ?kind= link (CRE-17) is applied once, like a pick on the door card (W066): the URL drops it, so a
  // reload, or Google's return from Sign In to Create, never applies it again over a later change.
  useEffect(() => {
    if (!leagueType || new URLSearchParams(window.location.search).get("start") === "fresh") return;
    try { window.history.replaceState(window.history.state, "", "/leagues/new?start=fresh"); } catch { /* no history */ }
  }, [leagueType]);

  const doorPage = (
    <div className={isMobile ? "" : CARD_CLS}><div className={isMobile ? "" : "px-8 pb-8 pt-7"}>
      {/* The page header above names the page (W091), so the card opens on its subtitle. */}
      <div className={isMobile ? "px-4 pt-3 text-[13px] text-muted-foreground" : "mb-6 text-sm text-muted-foreground"}>{DOOR_PAGE_SUB}</div>
      <DoorList phone={isMobile} onPick={pick} />
      {SAMPLES_PATH && <div className={isMobile ? "px-4 pt-3 text-[13px] text-muted-foreground" : "mt-4 text-[13px] text-muted-foreground"}>Not sure yet? <Link href={SAMPLES_PATH} className="font-bold text-primary">Open a sample league first</Link>.</div>}
    </div></div>
  );
  /** A league copied on the Copy door: the wizard opens on its answers, as on a setup this page kept (W129). */
  const openCopy = (s: WizardState) => { kept.current = s; pick("fresh"); };
  // The middle of the wizard card's top bar, where the wizard draws its Ask box on the desktop.
  const [askSlot, setAskSlot] = useState<HTMLDivElement | null>(null);
  const phoneBar = look.on ? { right: barRight, onSub: setBarSub, onFantrax: FANTRAX_IMPORT_OPEN ? () => { trackSetupFantraxStep("click"); pick("fantrax"); } : undefined } : undefined;
  const body = door === "fresh" ? <SetupWizard kept={kept} startType={leagueType} askSlot={isMobile ? null : askSlot} phoneBar={phoneBar} />
    : door === "yahoo" ? (isMobile ? <YahooImportCreate /> : <YahooImportCreate desktop />)
    : door === "fantrax" ? (FANTRAX_IMPORT_OPEN ? <FantraxImportCreate deepLink={!picked.current} onBack={picked.current ? () => pick(null) : undefined} /> : (
      <div className="mx-auto max-w-[640px] px-4 py-10" data-testid="fantrax-door-closed">
        <h2 className="font-display text-[28px] leading-tight">{FANTRAX_IMPORT_CLOSED_TITLE}</h2>
        <p className="mt-2 text-[15px] leading-relaxed">{FANTRAX_IMPORT_CLOSED_LINE}</p>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <button type="button" onClick={() => pick("fresh")} className="rounded-md bg-primary px-4 py-2 text-[14px] font-bold text-primary-foreground">Start a New League</button>
          <button type="button" onClick={() => pick(null)} className="text-[14px] font-bold text-primary hover:underline">See every way to start</button>
        </div>
      </div>
    ))
    : door === "host" ? <HostImportCreate desktop={!isMobile} connectionId={kind} onOtherDoor={openPath} />
    : door === "copy" ? <CopyLeagueCreate desktop={!isMobile} onOpenSetup={openCopy} />
    : door === "october" && GAME_START ? <GAME_START.Form kind={kind} />
    : null;
  const pageTitle = door ? doorTitle(door) : PAGE_TITLE;
  const backToDoors = <button type="button" onClick={() => pick(null)} className="text-[12px] font-bold text-primary">‹ All Ways to Start</button>;
  // The wizard's way over to the Fantrax import: someone moving a league lands on the wizard, sees
  // every setting, and can still bring the league over from here. The click and what follows are counted.
  const fantraxLink = FANTRAX_IMPORT_OPEN && (
    <span data-testid="setup-fantrax-link">Importing a league from Fantrax? <button type="button" onClick={() => { trackSetupFantraxStep("click"); pick("fantrax"); }} className="font-bold text-primary hover:underline">Click here</button></span>
  );

  // The phone page, while the admin check for the switch is in flight: nothing for a moment rather than today's page.
  if (look.pending) return PHONE_WAIT;
  if (look.on) {
    // The wizard names its step under the title (it reports it through phoneBar.onSub); a door's page is its title.
    const back = door ? { onClick: () => pick(null), label: "All ways to start" } : { href: MY_LEAGUES_HREF, label: "Back to leagues" };
    if (door && door !== "fresh") {
      // The other five doors' pages are today's (the spec does not redraw them): under the phone bar, outside the
      // phone scope, so they draw exactly as today.
      return (
        <Suspense fallback={PHONE_WAIT}>
          <OutsidePhone title={doorTitle(door)} back={back} testId="create-phone" headOnly />
          <main className="min-h-[calc(100dvh-56px)] bg-background pb-6" data-testid="create-door-page">{body}</main>
        </Suspense>
      );
    }
    return (
      <Suspense fallback={PHONE_WAIT}>
        <OutsidePhone title={!door ? PAGE_TITLE : "New League"} sub={!door ? DOOR_COUNT_LINE : barSub}
          back={back} rightRef={setBarRight} testId="create-phone">
          {!door ? <DoorsPhone onPick={(d) => pick(d)} /> : body}
        </OutsidePhone>
      </Suspense>
    );
  }

  // The Fantrax door is a landing page: full width under the site header at every width, with no page
  // header, title bar or bottom bar of its own. One tree at every width, so the form keeps what was typed.
  if (door === "fantrax") return <PageFrame phone={false}>{body}</PageFrame>;

  // One element tree on phone and desktop (W129): a phone turning or a window crossing 768px swaps only the stateless
  // head and bottom bar, so the door's form or the setup wizard stays mounted with its answers.
  return (
    <PageFrame phone={isMobile}>
      {isMobile ? <TitleBar title={pageTitle} onBack={door ? () => pick(null) : undefined} onClose={() => navigate(MY_LEAGUES_HREF)} /> : <FantasyNav leagueName={pageTitle} tabs={NAV_TABS} active="new" onChange={navTo(navigate)} />}
      {/* The setup wizard's frame is three columns: the step list, the step and the League Sheet. */}
      <div className={isMobile ? "" : `mx-auto w-full px-8 pb-12 pt-5 ${door === "fresh" ? "max-w-[1484px]" : "max-w-[1240px]"}`}>
        {!door ? doorPage : door === "fresh" ? (
          <div className={isMobile ? "" : CARD_CLIP_CLS}>
            {/* The Ask box sits in the middle of the top bar; the wizard draws it into askSlot. */}
            {/* The Fantrax link sits at the right of the top bar, over the tag, where it fits on one line (1440px and
                wider); on a narrower desktop and on a phone it is its own line above the wizard. */}
            {isMobile ? (fantraxLink && <div className="border-b border-border/70 px-4 py-2.5 text-[13px] text-muted-foreground">{fantraxLink}</div>) : (<>
              {fantraxLink && <div className="border-b border-border px-8 py-2 text-[12px] text-muted-foreground min-[1440px]:hidden">{fantraxLink}</div>}
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,640px)_minmax(0,1fr)] items-center gap-4 border-b border-border px-8 py-2.5"><span>{backToDoors}</span><div ref={setAskSlot} className="min-w-0" /><span className="flex flex-col items-end justify-self-end text-right text-[12px] leading-[18px] text-muted-foreground"><span className="hidden whitespace-nowrap min-[1440px]:inline">{fantraxLink}</span><span>{DOORS.find((d) => d.key === "fresh")!.tag}</span></span></div>
            </>)}
            {body}
          </div>
        ) : (
          <>{isMobile ? null : <div className="mb-3">{backToDoors}</div>}{body}</>
        )}
      </div>
      {isMobile ? <BottomBar active="Leagues" items={SITE_BOTTOM_ITEMS} /> : null}
    </PageFrame>
  );
}
