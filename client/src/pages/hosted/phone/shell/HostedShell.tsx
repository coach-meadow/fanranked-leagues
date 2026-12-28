import { siteName } from "../../../../../../league-site/identity";
/**
 * The hosted phone shell (spec blocks `shell` and `more`): the parts DynastyPhone draws in place of today's chrome when
 * the hosted switch is on. Top to bottom: the one-row sample strip (sample leagues only), the navy title bar (Back, the
 * section in Bebas with the league under it, View Settings), the commissioner's note folded to one row, the screen,
 * and the app's floating bottom bar with Title Case labels. No site footer and no anchor ad inside a league: Switch to
 * Desktop View and the legal links move to the More sheet's footer.
 *
 * Every part is its own .smp.hsp root, so today's screens between them (drawn outside .smp until their slice lands)
 * keep today's styles exactly.
 */
import { Suspense, createContext, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "wouter";
import { useLeagueViewModeContext } from "@/hooks/use-league-view-mode";
import { useAdFreeWhile } from "@/hooks/use-ad-free-while";
import { AUTO_START_HINT } from "@shared/hosted/rules";
import { PageFrame } from "../../fun/PageFrame";
import { useSampleSeat } from "@/lib/siteSamples";
import { HAS_LEGAL_PAGES, HAS_SHARE_CARDS } from "@/lib/sitePages";
import { ShareCardButton } from "../../fun/InviteSheet";
import { usePlayerRows, type PlayerRows } from "../../fun/viewPrefs";
import { canInstall, promptInstall } from "../../fun/pwa";
import { HostedRoot, QuietLine, Seg } from "../primitives/HostedKit";
import { HostedIcon } from "../icons";
import { HOSTED_SCREENS } from "../screens/registry";
import type { HostedBarProps, HostedMoreProps, HostedPhoneLook, HostedScreenCtx } from "../types";
import { HostedBarContext, useHostedBarOverride, type HostedBarOverride } from "./barContext";
import { HostedSheet } from "./HostedSheet";
import { HostedViewSettingsContext, SHARE_CARD_HINT, createViewSettingsSlot, useHostedSettingsButton, useHostedViewSettingsRows } from "./viewSettingsContext";
import { hostedBarWords, hostedDockIcon, hostedMoreIcon, hostedSpecOf } from "./hostedPlace";
import { clsx as cx } from "clsx";

/** The address's league id (the seven-digit number or a sample's slug), which the sample strip's seat needs. */
export const HostedUrlContext = createContext<string>("");

/** The page: the phone column without the site footer, the sample strip on top, the bar override for screens. No ads
 *  inside a league on phones:
 *  The registry's context (HostedLookContext) is provided above DynastyPhone, in HostedPhoneLeague, because today's
 *  player card draws outside this frame.
 */
export function HostedFrame({ meta, children }: { meta: any; children: ReactNode }) {
  const urlId = useContext(HostedUrlContext);
  const [override, setOverride] = useState<HostedBarOverride | null>(null);
  const bar = useMemo(() => ({ override, set: setOverride }), [override]);
  const [settings] = useState(createViewSettingsSlot);
  useAdFreeWhile(true);
  return (
    <HostedBarContext.Provider value={bar}>
    <HostedViewSettingsContext.Provider value={settings}>
      <PageFrame phone footer={false}>
        {meta?.viewer && meta?.sample && <HostedSampleStrip meta={meta} urlId={urlId || String(meta.league?.id ?? "")} />}
        <div className="hp-canvas">{children}</div>
      </PageFrame>
    </HostedViewSettingsContext.Provider>
    </HostedBarContext.Provider>
  );
}

/** The sample strip folded to one 44px row: "Sample: <team> ▾" (the seat picker) and Start Yours. */
export function HostedSampleStrip({ meta, urlId }: { meta: any; urlId: string }) {
  const { franchises, current, pick } = useSampleSeat(meta, urlId);
  const name = franchises.find((f) => f.id === current)?.name ?? franchises[0]?.name ?? "";
  return (
    <HostedRoot>
      <div className="smp-strip">
        <span className="ssw">
          <b>Sample:</b> {name} <HostedIcon name="down" size="xs" />
          <select value={current ?? ""} onChange={(e) => pick(e.target.value)} aria-label="Team you are viewing as">
            {franchises.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </span>
        <Link href="/leagues/new" className="btn sm">Start Yours</Link>
      </div>
    </HostedRoot>
  );
}

/** The navy title bar: Back, the section in Bebas with the league under it, View Settings. */
export function HostedTitleBar({ place, leagueName, screenTitle, matchupWeek, teamName, rosterTab, onBack, team, viewSettings }: HostedBarProps) {
  const override = useHostedBarOverride();
  const [open, setOpen] = useState(false);
  // The bottom bar stays tappable under the sheet: a new place closes it.
  useEffect(() => { setOpen(false); }, [place.tab, place.leaguePage, place.matchup, place.report, place.teamLog, place.foView]);
  const words = hostedBarWords({ place, leagueName, screenTitle, matchupWeek, teamName, rosterTab });
  // The Team tab's Team Settings when the screen has one on show, else View Settings.
  const openSettings = useHostedSettingsButton(() => setOpen(true));
  const t = override?.title ?? words.title;
  const s = override?.sub ?? words.sub;
  // The Team tab's "Northside Nine ▾" is the team switcher (hostedBarWords writes the ▾).
  const cut = !override && team ? s.indexOf(" ▾ · ") : -1;
  // A screen's own search (the Players tab): a second button before the settings button, lit while its field is open.
  const search = override?.search ?? null;
  return (
    <>
    <HostedRoot>
      <div className={cx("hb-bar", search && "hb-two")}>
        {onBack
          ? <button type="button" className="ib" aria-label="Back" onClick={onBack}><HostedIcon name="back" /></button>
          : <Link href="/leagues" className="ib" aria-label="Back to Leagues"><HostedIcon name="back" /></Link>}
        <div className="t">
          <b>{t}</b>
          {cut > 0 && team ? (
            <span>
              <span className="hb-sw">{s.slice(0, cut)} ▾
                <select value={team.value} onChange={(e) => team.onChange(e.target.value)} aria-label="Team in view">
                  {team.franchises.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              </span>{s.slice(cut + 2)}
            </span>
          ) : <span>{s}</span>}
        </div>
        {search && <button type="button" className={cx("ib", search.on && "on")} aria-label={search.label} aria-pressed={search.on} onClick={search.toggle}><HostedIcon name="search" /></button>}
        <button type="button" className="ib" aria-label="View settings" onClick={openSettings}><HostedIcon name="view" /></button>
      </div>
    </HostedRoot>
    {/* Its own layer root (page-level z-index, hostedShell.css), not inside the bar's root, so it covers the note and
        today's screen below. */}
    {open && <HostedRoot className="hp-layer"><HostedViewSettings {...viewSettings} onClose={() => setOpen(false)} /></HostedRoot>}
    </>
  );
}

/** View Settings (today's ViewSettings.tsx, in the kit's vocabulary): Player Rows, the Team tab's Auto-Start Daily, the screen's own rows
 *  (useHostedViewSettings), the Share Card. */
export function HostedViewSettings({ leagueId, date, autoStart, onClose, drawn }: HostedBarProps["viewSettings"] & { onClose: () => void; drawn?: boolean }) {
  const [rows, setRows] = usePlayerRows();
  const screenRows = useHostedViewSettingsRows();
  return (
    <HostedSheet title="View Settings" onClose={onClose} drawn={drawn} testId="hosted-view-settings">
      <div className="fl" style={{ gridTemplateColumns: "minmax(0,1fr)" }}>
        <span><b>Player Rows</b><span className="d">{rows === "compact"
          ? "One row a player. The name and team stay put; swipe sideways for value, rank and every category."
          : "Three lines a player: name, team and position, rank and value, then the stat line."}</span></span>
        <Seg items={[{ id: "detailed", label: "Detailed" }, { id: "compact", label: "Compact" }]} active={rows} onChange={(v) => setRows(v as PlayerRows)} style={{ marginTop: 8 }} />
      </div>
      {autoStart && (
        <div className="fl">
          <span><b>Auto-Start Daily</b><span className="d">{AUTO_START_HINT}</span></span>
          <button type="button" role="switch" aria-checked={autoStart.on} aria-label="Auto-Start Daily" disabled={autoStart.busy} className={cx("tog", autoStart.on && "on")} onClick={() => autoStart.set(!autoStart.on)} />
        </div>
      )}
      {screenRows}
      {HAS_SHARE_CARDS && <div className="fl" style={{ gridTemplateColumns: "minmax(0,1fr)" }}>
        <span><b>Share Card</b><span className="d">{SHARE_CARD_HINT}</span></span>
        <div style={{ marginTop: 8 }}>{/* Today's share action, drawn as the kit's outline button (inside .smp the kit's classes win over its own Tailwind ones). */}
          <ShareCardButton leagueId={leagueId} date={date} className="btn out" label="Share Card" /></div>
      </div>}
    </HostedSheet>
  );
}

const NOTE_SEEN = (leagueId: string) => `fr:hostedNoteSeen:${leagueId}`;
const NOTE_HIDDEN = (leagueId: string) => `fr:hostedNoteHidden:${leagueId}`;

/** The commissioner's note folded to one row; a tap opens it in full. A new note opens once, then folds. The X hides
 *  it on every tab until the commissioner posts a new note; League Home still shows it in full.
 */
export function HostedNote({ meta, hidden }: { meta: any; hidden: boolean }) {
  const note: { body: string; at?: string } | null | undefined = meta?.note;
  const leagueId = String(meta?.league?.id ?? "");
  const stamp = note ? note.at || note.body : "";
  const [open, setOpen] = useState<boolean>(() => {
    if (!note?.body) return false;
    try { return localStorage.getItem(NOTE_SEEN(leagueId)) !== stamp; } catch { return false; }
  });
  const [dismissed, setDismissed] = useState<string | null>(() => {
    try { return localStorage.getItem(NOTE_HIDDEN(leagueId)); } catch { return null; }
  });
  useEffect(() => {
    if (!note?.body || hidden) return;
    try { localStorage.setItem(NOTE_SEEN(leagueId), stamp); } catch { /* private window */ }
  }, [leagueId, stamp, hidden, note?.body]);
  if (hidden || !note?.body || dismissed === stamp) return null;
  const dismiss = () => {
    setDismissed(stamp);
    try { localStorage.setItem(NOTE_HIDDEN(leagueId), stamp); } catch { /* private window: hidden until reload */ }
  };
  const x = (
    <button type="button" className="ib cnote-x" aria-label="Hide the commissioner's note" onClick={dismiss}>
      <HostedIcon name="close" size="s" />
    </button>
  );
  return (
    <HostedRoot>
      {open ? (
        <div className="cnote-open">
          <button type="button" className="cnote-fold" aria-expanded="true" onClick={() => setOpen(false)}>
            <b>Commissioner&apos;s Note</b>{note.body}
          </button>
          {x}
        </div>
      ) : (
        <div className="cnote">
          <button type="button" className="cnote-tap" aria-expanded="false" aria-label="Read the commissioner's note" onClick={() => setOpen(true)}>
            <b>Note</b><span>{note.body}</span>
          </button>
          {x}
        </div>
      )}
    </HostedRoot>
  );
}

/** The app's floating bottom bar: today's tabs and order (phoneTabLayout), Title Case Inter labels, the lit tab on a
 *  green wash, the More dot for unread chat. Pinned to the screen; `inline` draws it at the page's foot (the harness). */
export function HostedDock({ items, active, onChange, inline = false }: { items: { key: string; label: string; badge?: boolean }[]; active: string; onChange: (key: string) => void; inline?: boolean }) {
  // As today's BottomBar does: the bar's footprint as --fr-bottom-bar-h, so what pins above the bar (the Team tab's
  // Moving prompt, the Add via Team tray, the keepers Save bar, StepFrame) stands on it, not under it. The footprint is
  // its height plus its bottom offset (the 14px under it and the safe area).
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = navRef.current;
    if (inline || !el || typeof window === "undefined") return;
    const set = () => document.documentElement.style.setProperty("--fr-bottom-bar-h", `${Math.round(el.offsetHeight + (parseFloat(getComputedStyle(el).bottom) || 0))}px`);
    set();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(set) : null;
    ro?.observe(el);
    window.addEventListener("resize", set);
    return () => { ro?.disconnect(); window.removeEventListener("resize", set); document.documentElement.style.removeProperty("--fr-bottom-bar-h"); };
  }, [inline]);
  return (
    <HostedRoot className="hp-dock-root">
      {!inline && <div className="hp-dock-space" aria-hidden="true" />}
      <nav ref={navRef} className={cx("dock", !inline && "hp-pin")} style={{ "--dn": items.length } as CSSProperties} aria-label="League sections">
        {items.map((it) => (
          <button key={it.key} type="button" className={cx("dk", it.key === active && "on")} aria-current={it.key === active ? "page" : undefined} onClick={() => onChange(it.key)}>
            <HostedIcon name={hostedDockIcon(it.key)} />
            <span>{it.label}</span>
            {it.badge && <i className="dk-d" aria-label="Unread" />}
          </button>
        ))}
      </nav>
    </HostedRoot>
  );
}

/** The More sheet: today's rows in today's order (MoreSheet.tsx), drawn as the spec's glass sheet; Switch to Desktop View
 *  and the legal links in its one-line footer. `installable` / `drawn`: the harness's stand-ins for the browser. */
export function HostedMore({ unreadChat, unreadInbox = 0, extra, onPick, onInvite, onInbox, onClose, installable, drawn }: HostedMoreProps & { installable?: boolean; drawn?: boolean }) {
  const viewMode = useLeagueViewModeContext();
  const rows: { key: string; label: string; sub: string; intent?: any }[] = [
    ...extra.map((r) => ({ key: r.key, label: r.label, sub: r.sub ?? "", intent: r.intent })),
    { key: "chat", label: "Chat", sub: unreadChat ? "New messages" : "League chat, message board, side games" },
    { key: "rules", label: "Rules", sub: "Key dates, constitution, settings summary" },
    { key: "settings", label: "Settings", sub: "Your team and league settings" },
    { key: "invite", label: "Invite Friends", sub: "Link and QR code for open teams" },
    ...(onInbox ? [{ key: "inbox", label: "Notifications", sub: unreadInbox > 0 ? `${unreadInbox} new` : "Trade offers, claims, IL news, recaps" }] : []),
    ...((installable ?? canInstall()) ? [{ key: "install", label: "Install the App", sub: `Add ${siteName()} to your home screen` }] : []),
  ];
  const pickRow = (key: string) => {
    onClose();
    if (key === "invite") onInvite();
    else if (key === "inbox") onInbox?.();
    else if (key === "install") void promptInstall();
    else onPick(key);
  };
  const desktop = viewMode?.canToggle && viewMode.mode !== "desktop";
  return (
    <HostedRoot className="hp-layer hp-more-layer">
      <HostedSheet title="More" onClose={onClose} drawn={drawn} testId="hosted-more">
        {rows.map((r) => (
          <button key={r.key} type="button" className="lrow" {...(r.intent ?? {})} onClick={() => pickRow(r.key)}>
            <HostedIcon name={hostedMoreIcon(r.key)} />
            <span>{r.label}<span className="d">{r.sub}</span></span>
            <span className="chv"><HostedIcon name="chev" size="s" /></span>
          </button>
        ))}
        <div className="xs hp-mfoot" style={{ padding: "12px 14px 4px", lineHeight: 1.6 }}>
          {desktop && <><button type="button" onClick={() => { onClose(); viewMode?.setMode("desktop"); window.scrollTo({ top: 0 }); }}>Switch to Desktop View</button>{HAS_LEGAL_PAGES && " · "}</>}
          {HAS_LEGAL_PAGES && <><Link href="/privacy">Privacy</Link>{" · "}<Link href="/terms">Terms</Link>{" · "}<Link href="/support">Support</Link></>}
        </div>
      </HostedSheet>
    </HostedRoot>
  );
}

/** The screen for the place: the slice's registered screen, else today's screen for it. */
export function HostedBody({ ctx, today }: { ctx: HostedScreenCtx; today: ReactNode }) {
  const id = hostedSpecOf(ctx.place);
  const Screen = id ? HOSTED_SCREENS[id] : undefined;
  if (!Screen) return <>{today}</>;
  return <Suspense fallback={<HostedRoot><QuietLine>Loading</QuietLine></HostedRoot>}><Screen ctx={ctx} today={today} /></Suspense>;
}

/** What DynastyPhone draws in place of today's chrome (types.ts HostedPhoneLook). */
export const HOSTED_LOOK: HostedPhoneLook = {
  Frame: HostedFrame,
  Bar: HostedTitleBar,
  Note: HostedNote,
  Dock: HostedDock,
  More: HostedMore,
  Body: HostedBody,
};
