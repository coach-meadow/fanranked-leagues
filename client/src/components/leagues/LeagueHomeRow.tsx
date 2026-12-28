/**
 * One hosted league card as the My Leagues page (/leagues, LeaguesHome.tsx)
 * draws it, and the shape GET /api/hosted/leagues/home returns for it
 * (server/hosted/leagueHome.ts). Pulled out of LeaguesHome so
 * the home page's Your Leagues card shows the very same rows.
 */
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { Clock, MessageSquare, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readSeenAt } from "@/pages/hosted/fun/chatUnread";
import { setActingTeam } from "@/lib/actingTeam";
import { clockTime } from "@/lib/marketLeague";
import { formatCard, ownLeagueName } from "@/lib/leagueFormats";

type HomeGroup = "in_season" | "october" | "setting_up" | "done";
interface HomeNext { kind: "lineup" | "draft" | "pick" | "entries"; at: string; label: string; detail?: string }
export interface LeagueHomeCard {
  id: string; number: number | null; href: string; name: string; kind: string; mode: string; leagueType: string;
  /** One of the nine hosted formats (shared/hosted/leagueType.ts HOSTED_FORMATS); the home page groups by it. */
  format?: string;
  /** The format by name, as the server names this league (leagueType.hostedFormatLabelOf): Contract for a league on contracts. */
  formatName?: string;
  teamCount: number; seasonYear: number; state: string; group: HomeGroup; isCommissioner: boolean; sandbox: boolean; hidden: boolean;
  /** The site's One and Done pool; the home page's Your Leagues card leaves it out even after it closes. */
  sitePool?: boolean;
  /** Closed 30+ days ago and not shown again by the member (the server decides, WP10 10.10): folded behind Show Finished Leagues. */
  finished: boolean;
  myTeam: string | null; myLogo?: string | null; seats: { claimed: number; members: number };
  /** Multiple teams per manager: one card per team; key is unique per card. */
  franchiseId?: string | null; myTeamCount?: number; key?: string;
  standing: { rank: number; w: number; l: number; t: number } | null;
  /** Opening Day (ISO) for a season league that has drafted and not begun (server leagueHome.ts). */
  opensOn?: string;
  thisWeek: { week: number; opponent: string; mine: number; theirs: number; ties: number; scoring: "categories" | "points"; live: boolean; oppStanding?: { rank: number; w: number; l: number; t: number } | null; oppLogo?: string | null } | null;
  place?: { rank: number; of: number; total: number | null; leader: number | null; unit: "pts" | "ft" } | null;
  picksToday?: { slot: "H" | "P"; name: string }[] | null;
  /** The newest season this team won, for the gold banner. */
  title?: number | null;
  draft: { at: string | null; status: string | null; pick: number | null } | null;
  next: HomeNext | null; action: { label: string; href: string }; chat: { lastAt: string | null; recent: number };
}

const multiTeamCard = (c: LeagueHomeCard) => !!c.franchiseId && (c.myTeamCount ?? 0) > 1;
/** Open a card's league: for a manager with several teams there, as the card's team (the league page's switcher remembers it). */
function openCard(navigate: (to: string) => void, c: LeagueHomeCard, href: string) {
  if (multiTeamCard(c)) setActingTeam([c.id, c.number != null ? String(c.number) : ""], c.franchiseId as string);
  navigate(href);
}
/** A commissioner's league with no team of their own sits on its own line, not in My Teams and Leagues. */
export const runsWithoutTeam = (c: LeagueHomeCard) => c.isCommissioner && c.franchiseId == null && !c.myTeam;

/**
 * Which page /leagues draws: My Leagues (LeaguesHome) for anyone in a league, October ones included,
 * and the leagues landing for everyone else, visitors and members with no league. "wait" while sign-in resolves or the
 * member's league count (`leagues`, undefined until then) is on the way, so neither page flashes before the other. A
 * member whose list could not be read (`failed`) stays on My Leagues rather than being sent away.
 */
export function leaguesPageFor(o: { authLoading: boolean; signedIn: boolean; leagues: number | undefined; failed?: boolean }): "home" | "landing" | "wait" {
  if (o.authLoading) return "wait";
  if (!o.signedIn) return "landing";
  if (o.failed) return "home";
  if (o.leagues === undefined) return "wait";
  return o.leagues > 0 ? "home" : "landing";
}

export const FORMAT_LABEL: Record<string, string> = { dynasty: "Dynasty", long_ball: "Long Ball", one_and_done: "One and Done", october_box: "October Box Pool", playoff_draft: "Playoff Draft" };
/**
 * The name on a league's row chip. A league on contracts is named Contract,
 * from the name the server sends; every other row is named by its format (Keeper, Redraft), as its league page is.
 */
export const rowFormatName = (c: Pick<LeagueHomeCard, "kind" | "format" | "formatName">): string =>
  ownLeagueName(c.format, c.formatName) ?? formatCard(c.format)?.name ?? FORMAT_LABEL[c.kind] ?? "League";
/** Avatar colors per format; the site's format colors. */
const FORMAT_AVATAR: Record<string, string> = {
  dynasty: "bg-secondary", playoff_draft: "bg-[#b45309]", october_box: "bg-[#7c3aed]", one_and_done: "bg-[#0f766e]", long_ball: "bg-primary",
};
/** Pools have entries, not teams. */
const isPool = (kind: string) => kind === "one_and_done" || kind === "october_box";
/** Each format's own tab for "My Team". */
const TEAM_TAB: Record<string, string> = { one_and_done: "today", october_box: "entry" };

const ordinal = (n: number) => { const s = ["th", "st", "nd", "rd"]; const v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
export const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const SMALL_WORDS = new Set(["a", "an", "and", "at", "by", "for", "in", "of", "on", "or", "the", "to"]);
/** The server's action and deadline words are sentence case; labels here are Title Case. */
export const titleCase = (s: string) => s.split(" ").map((w, i) => (i > 0 && SMALL_WORDS.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");
/** "Today, 6:00 PM", "Tue, 11:00 AM", "Oct 3, 11:00 AM". */
export const dayTime = (iso: string, now: Date) => {
  const d = new Date(iso);
  if (sameDay(d, now)) return `Today, ${clockTime(d)}`;
  const days = (d.getTime() - now.getTime()) / 86_400_000;
  return `${d.toLocaleDateString([], days < 6 ? { weekday: "short" } : { month: "short", day: "numeric" })}, ${clockTime(d)}`;
};
export const initials = (s: string) => {
  const words = s.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? words[words.length - 1][0] : words[0]?.[1] ?? "")).toUpperCase() || "FR";
};
const unreadCount = (c: LeagueHomeCard) => (c.chat.recent > 0 && c.chat.lastAt && Date.parse(c.chat.lastAt) > readSeenAt(c.id) ? c.chat.recent : 0);

/** The status line: seats, your pick slot, entries, or where you stand. */
function statusLine(c: LeagueHomeCard): string {
  const pool = isPool(c.kind);
  if (c.group === "in_season" || c.group === "done") {
    const st = c.standing && c.standing.w + c.standing.l + c.standing.t > 0 ? `${ordinal(c.standing.rank)}, ${c.standing.w}-${c.standing.l}${c.standing.t ? `-${c.standing.t}` : ""}` : null;
    const w = c.thisWeek;
    const wk = w ? `${w.mine > w.theirs ? "Up" : w.mine < w.theirs ? "Down" : "Tied"} ${w.scoring === "points" ? `${w.mine.toFixed(1)} to ${w.theirs.toFixed(1)}` : `${w.mine}-${w.theirs}${w.ties ? `-${w.ties}` : ""}`} ${w.mine === w.theirs ? "with" : w.mine > w.theirs ? "on" : "to"} ${w.opponent}` : null;
    if (pool) return [plural(c.seats.claimed, "entry", "entries"), c.next?.detail].filter(Boolean).join(" · ");
    return [st ?? (c.group === "done" ? "Finished" : "No games yet"), wk].filter(Boolean).join(" · ");
  }
  if (c.group === "setting_up") return `${c.seasonYear} setup · ${c.seats.claimed} of ${c.seats.members} claimed`;
  if (pool) return [plural(c.seats.claimed, "entry", "entries"), c.next?.detail].filter(Boolean).join(" · ");
  // The draft slot matters only until the draft is over: after it, the card is about lineups.
  const preDraft = !!c.draft && c.draft.status !== "complete" && c.next?.kind !== "lineup";
  return [`${c.seats.claimed} of ${c.seats.members} in`, preDraft && c.draft?.pick ? `you pick ${ordinal(c.draft.pick)}` : null].filter(Boolean).join(" · ");
}
/** The next deadline, in amber; muted words when nothing is on the clock. */
export function deadline(c: LeagueHomeCard, now: Date): { text: string; due: boolean } {
  if (c.next) return { text: `${titleCase(c.next.label)} ${dayTime(c.next.at, now)}`, due: true };
  if (c.draft?.at && Date.parse(c.draft.at) > now.getTime()) return { text: `Draft ${dayTime(c.draft.at, now)}`, due: true };
  if (c.group === "setting_up") return { text: "Draft Not Scheduled", due: false };
  if (c.group === "done") return { text: "Finished", due: false };
  return { text: "Nothing Due", due: false };
}

/** A clock that moves once a minute, so countdowns stay honest on an open tab. */
export function useMinuteClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);
  return now;
}

/** A team's face: its uploaded logo, else its initials on the format color. */
function TeamFace({ name, logo, tone, size = 40 }: { name: string; logo?: string | null; tone: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  if (logo && !broken) return <img src={logo} alt="" onError={() => setBroken(true)} className="shrink-0 rounded-full border border-border bg-background object-cover" style={{ width: size, height: size }} />;
  return <span className={`inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white ${tone}`} style={{ width: size, height: size, fontSize: Math.round(size / 3) }} aria-hidden="true">{initials(name)}</span>;
}

/** The chip beside the league name: the week, the season stage, or the format. */
function chipText(c: LeagueHomeCard): string {
  if (c.thisWeek) return `Week ${c.thisWeek.week}${c.thisWeek.live ? " · Live" : ""}`;
  if (c.group === "setting_up") return "Setup";
  if (c.opensOn) return `Starts ${fmtIsoMonthDay(c.opensOn)}`;
  if (c.group === "done") return c.kind === "dynasty" ? "Offseason" : "Final";
  return c.state === "in_season" ? "Live" : c.group === "october" ? "October" : "Season";
}
const recordText = (s: { rank: number; w: number; l: number; t: number } | null | undefined) =>
  s && s.w + s.l + s.t > 0 ? `${s.w}-${s.l}${s.t ? `-${s.t}` : ""} · ${ordinal(s.rank)}` : null;
const scoreText = (n: number, scoring: "categories" | "points") => (scoring === "points" ? n.toFixed(1) : String(n));
const totalText = (n: number | null, unit: "pts" | "ft") => (n == null ? "-" : unit === "ft" ? Math.round(n).toLocaleString() : n.toFixed(1));

/** "Week 3 · Live · You lead, 2 tied": a head-to-head week's line when nothing is on the clock. */
const weekFoot = (w: NonNullable<LeagueHomeCard["thisWeek"]>) =>
  `Week ${w.week}${w.live ? " · Live" : ""} · ${w.mine > w.theirs ? "You lead" : w.mine < w.theirs ? "You trail" : "Tied"}${w.ties ? `, ${w.ties} tied` : ""}`;
/** "75.3 pts · You lead", "31.8 pts · Leader 84.2". */
const placeFacts = (p: NonNullable<LeagueHomeCard["place"]>) =>
  [`${totalText(p.total, p.unit)} ${p.unit}`, p.rank > 1 && p.leader != null ? `Leader ${totalText(p.leader, p.unit)}` : "You lead"].join(" · ");
/** "Draft Tue, 7:00 PM" or "Draft not scheduled", for a league in setup. */
const setupDraftWords = (c: LeagueHomeCard, now: Date) => (c.draft?.at && Date.parse(c.draft.at) > now.getTime() ? `Draft ${dayTime(c.draft.at, now)}` : "Draft not scheduled");
/** How full a league in setup is, as a bar width (at least a sliver). */
const setupPct = (c: LeagueHomeCard) => (c.seats.members ? Math.max(4, Math.round((c.seats.claimed / c.seats.members) * 100)) : 0);

/** The row's two links: the clocked action (or My Team) and the full view (Matchup in season, else Standings). */
function rowLinks(c: LeagueHomeCard): { label: string; href: string }[] {
  const teamHref = `${c.href}?tab=${TEAM_TAB[c.kind] ?? "team"}`;
  const view = c.thisWeek ? { label: "Matchup", href: `${c.href}?tab=matchups` } : { label: "Standings", href: `${c.href}?tab=league` };
  if (c.group === "setting_up" && c.isCommissioner) {
    const open = c.seats.members - c.seats.claimed;
    return [open > 0 ? { label: "Invite Managers", href: `${c.href}?tab=league` } : view, { label: titleCase(c.action.label), href: c.action.href }];
  }
  const first = c.action.label !== "Open" ? { label: titleCase(c.action.label), href: c.action.href } : c.myTeam ? { label: "My Team", href: teamHref } : null;
  return first ? [first, view] : [view];
}

/**
 * One league card, read left to right: the league name on the left with a
 * format and status tag on the right; the title strip when the team won; then the member's team on the left
 * with the number that matters lined up on the right (the place, or both teams' scores in a head-to-head
 * week); the next deadline; two buttons. The whole card opens the league.
 * Without `onHide` (the home page card) there is no hide link and the buttons sit at the right.
 * `compact` draws CompactLeagueRow instead.
 */
export function LeagueRow({ c, now, onHide, compact = false }: { c: LeagueHomeCard; now: Date; onHide?: (hidden: boolean) => void; compact?: boolean }) {
  const [, navigate] = useLocation();
  if (compact) return <CompactLeagueRow c={c} now={now} />;
  const dim = c.sandbox || c.hidden || c.finished;
  const tag = c.hidden ? "Hidden" : c.finished ? "Finished" : c.sandbox ? "Sandbox" : null;
  const unread = unreadCount(c);
  const dl = deadline(c, now);
  const team = c.myTeam ?? (isPool(c.kind) ? "Not entered yet" : "No team yet");
  const go = (href: string) => (e: React.MouseEvent) => { e.stopPropagation(); openCard(navigate, c, href); };
  const links = rowLinks(c);
  const tone = dim ? "bg-muted-foreground/50" : FORMAT_AVATAR[c.kind] ?? "bg-secondary";
  const big = "text-[28px] font-extrabold leading-none tabular-nums";

  /** A team line: face, name, one muted fact under it, and its number on the right. */
  const teamLine = (face: React.ReactNode, nameEl: React.ReactNode, sub: React.ReactNode, num: React.ReactNode) => (
    <div className="flex items-center gap-3">
      {face}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">{nameEl}{sub}</span>
      {num != null && <span className="shrink-0 text-right">{num}</span>}
    </div>
  );
  const myName = <span className={`break-words text-[15px] font-bold leading-tight ${dim ? "text-muted-foreground" : ""}`}>{team}</span>;
  const muted = (t: React.ReactNode) => <span className="break-words text-[12.5px] tabular-nums text-muted-foreground">{t}</span>;

  let body: React.ReactNode;
  let foot: React.ReactNode = dl.due ? dl.text : null;
  if (c.thisWeek) {
    const w = c.thisWeek;
    body = (
      <div className="flex flex-col gap-2.5">
        {teamLine(<TeamFace name={team} logo={c.myLogo} tone={tone} size={36} />, myName, muted(recordText(c.standing)), <span className={`${big} ${w.mine >= w.theirs ? "" : "text-muted-foreground"}`}>{scoreText(w.mine, w.scoring)}</span>)}
        {teamLine(<TeamFace name={w.opponent} logo={w.oppLogo} tone="bg-primary" size={36} />, <span className="break-words text-[15px] font-semibold leading-tight">{w.opponent}</span>, muted(recordText(w.oppStanding)), <span className={`${big} ${w.theirs > w.mine ? "" : "text-muted-foreground"}`}>{scoreText(w.theirs, w.scoring)}</span>)}
      </div>
    );
    foot = foot ?? weekFoot(w);
  } else if (c.place) {
    const p = c.place;
    const facts = placeFacts(p);
    body = (
      <div className="flex flex-col gap-1.5">
        {teamLine(<TeamFace name={team} logo={c.myLogo} tone={tone} />, myName, muted(facts), <span className="flex flex-col items-end"><span className={big}>{ordinal(p.rank)}</span><span className="text-[12px] text-muted-foreground">of {p.of.toLocaleString()}</span></span>)}
        {c.picksToday && c.picksToday.length > 0 && <span className="break-words pl-[52px] text-[12.5px]"><span className="text-muted-foreground">Today: </span>{c.picksToday.map((x) => x.name).join(", ")}</span>}
      </div>
    );
  } else if (c.group === "setting_up") {
    const pct = setupPct(c);
    const draftWords = setupDraftWords(c, now);
    body = (
      <div className="flex flex-col gap-2.5">
        {teamLine(<TeamFace name={team} logo={c.myLogo} tone={tone} />, myName, muted(`${c.seasonYear} setup · ${draftWords}`), <span className="flex flex-col items-end"><span className={big}>{c.seats.claimed}/{c.seats.members}</span><span className="text-[12px] text-muted-foreground">{isPool(c.kind) ? "entries" : "teams in"}</span></span>)}
        <span className="block h-[7px] overflow-hidden rounded bg-muted"><span className="block h-full rounded bg-primary" style={{ width: `${pct}%` }} /></span>
      </div>
    );
  } else {
    body = teamLine(<TeamFace name={team} logo={c.myLogo} tone={tone} />, myName, muted(statusLine(c)), null);
  }

  return (
    <div className={`group cursor-pointer overflow-hidden rounded-md border border-border shadow-sm ${dim ? "bg-card" : "bg-background hover:border-secondary/40"}`} onClick={() => openCard(navigate, c, c.href)} data-testid={`league-row-${c.key ?? c.id}`}>
      <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-2.5">
        <span className={`min-w-0 flex-1 break-words font-display text-[21px] leading-[1.05] ${dim ? "text-muted-foreground" : ""}`}>{c.name}</span>
        {unread > 0 && <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-primary px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-primary-foreground" title={`${unread} new in chat`}><MessageSquare className="h-3 w-3" />{unread}</span>}
        {tag && <span className="shrink-0 rounded-md border border-border bg-card px-1.5 py-0.5 text-[11px] font-bold">{tag}</span>}
        <span className="shrink-0 whitespace-nowrap rounded-md bg-muted px-2 py-1 text-[12px] font-semibold">{rowFormatName(c)} · {chipText(c)}</span>
      </div>
      {c.title != null && (
        <div className="flex items-center gap-1.5 bg-[#fbf4dc] px-3.5 py-1.5 font-display text-[17px] leading-none text-[#8a6d12] dark:bg-[#3a2f0d] dark:text-[#f0d27a]" data-testid="title-banner">
          <Trophy className="h-[15px] w-[15px]" aria-hidden="true" />You Won the {c.title} Title
        </div>
      )}
      <div className="flex flex-col gap-2.5 px-3.5 py-3">
        {body}
        {foot && (
          <span className={`flex items-center gap-1.5 text-[12.5px] tabular-nums ${dl.due && !dim ? "font-semibold text-primary" : "text-muted-foreground"}`} data-testid="row-foot">
            {dl.due && <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}{foot}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 px-3.5 pb-3.5">
        {onHide && <button type="button" className={`mr-auto min-h-[32px] text-[12px] text-muted-foreground underline hover:text-foreground ${dim ? "" : "hidden md:inline md:opacity-0 md:transition-opacity md:group-hover:opacity-100 md:focus:opacity-100"}`} onClick={(e) => { e.stopPropagation(); onHide(!(c.hidden || c.finished)); }} data-testid={`button-hide-${c.key ?? c.id}`}>{c.hidden || c.finished ? "Show on My List" : "Hide From This List"}</button>}
        <div className={`grid flex-1 gap-2 md:flex md:flex-none ${onHide ? "" : "md:ml-auto "}${links.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
          {links.map((l, i) => (
            <button
              key={l.label}
              type="button"
              onClick={go(l.href)}
              className={`min-h-[40px] rounded-md px-3.5 text-[13.5px] font-bold ${i === links.length - 1 ? "bg-secondary text-secondary-foreground hover:bg-secondary/90" : "border-[1.5px] border-secondary text-secondary hover:bg-secondary/5 dark:border-foreground/60 dark:text-foreground"}`}
              data-testid={`row-link-${c.key ?? c.id}-${l.label.replace(/\W+/g, "-")}`}
            >{l.label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * The home page's league tile, about 115px on desktop, in the pool card's pick-tile frame (rounded-lg, border-border,
 * p-2). Three lines: the league name and chip over a thin rule; the team (32px face, name, its one fact) with its
 * number on the right in the pool card's points size; the deadline and two small buttons on one line (stacked on
 * a narrow card). The title strip and the setup bar stay, slimmer. It grows with the card (flex-1) and keeps its
 * lines centred, so spare height never shows as a gap. Its @md switches read the home card's container.
 */
function CompactLeagueRow({ c, now }: { c: LeagueHomeCard; now: Date }) {
  const [, navigate] = useLocation();
  const dim = c.sandbox || c.hidden || c.finished;
  const unread = unreadCount(c);
  const dl = deadline(c, now);
  const team = c.myTeam ?? (isPool(c.kind) ? "Not entered yet" : "No team yet");
  const go = (href: string) => (e: React.MouseEvent) => { e.stopPropagation(); openCard(navigate, c, href); };
  const links = rowLinks(c);
  const tone = dim ? "bg-muted-foreground/50" : FORMAT_AVATAR[c.kind] ?? "bg-secondary";

  let fact: string | null;
  let num: { big: string; sub: string } | null = null;
  let pct: number | null = null;
  let foot: string | null = dl.due ? dl.text : null;
  if (c.thisWeek) {
    const w = c.thisWeek;
    fact = [recordText(c.standing), `vs ${w.opponent}`].filter(Boolean).join(" · ");
    num = { big: scoreText(w.mine, w.scoring), sub: `to ${scoreText(w.theirs, w.scoring)}` };
    foot = foot ?? weekFoot(w);
  } else if (c.place) {
    fact = placeFacts(c.place);
    num = { big: ordinal(c.place.rank), sub: `of ${c.place.of.toLocaleString()}` };
  } else if (c.group === "setting_up") {
    fact = `${c.seasonYear} setup · ${setupDraftWords(c, now)}`;
    num = { big: `${c.seats.claimed}/${c.seats.members}`, sub: isPool(c.kind) ? "entries" : "teams in" };
    pct = setupPct(c);
  } else {
    fact = statusLine(c);
  }

  return (
    <div className={`flex min-w-0 flex-1 cursor-pointer flex-col justify-center gap-1.5 rounded-lg border border-border p-2 ${dim ? "bg-card" : "bg-background hover:border-secondary/40"}`} onClick={() => openCard(navigate, c, c.href)} data-testid={`league-row-${c.key ?? c.id}`}>
      <div className="flex items-start gap-2 border-b border-border/70 pb-1">
        <span className={`min-w-0 flex-1 break-words font-display text-[17px] leading-[1.1] ${dim ? "text-muted-foreground" : ""}`}>{c.name}</span>
        {unread > 0 && <span className="inline-flex shrink-0 items-center gap-1 rounded bg-primary px-1 py-0.5 text-[10.5px] font-bold tabular-nums text-primary-foreground" title={`${unread} new in chat`}><MessageSquare className="h-3 w-3" />{unread}</span>}
        <span className="shrink-0 whitespace-nowrap rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold">{rowFormatName(c)} · {chipText(c)}</span>
      </div>
      {c.title != null && (
        <div className="flex items-center gap-1 self-start rounded bg-[#fbf4dc] px-1.5 py-0.5 font-display text-[14px] leading-none text-[#8a6d12] dark:bg-[#3a2f0d] dark:text-[#f0d27a]" data-testid="title-banner">
          <Trophy className="h-3 w-3" aria-hidden="true" />You Won the {c.title} Title
        </div>
      )}
      <div className="flex items-center gap-2">
        <TeamFace name={team} logo={c.myLogo} tone={tone} size={32} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={`break-words text-[13px] font-bold leading-tight ${dim ? "text-muted-foreground" : ""}`}>{team}</span>
          {fact && <span className="break-words text-[11px] leading-[15px] tabular-nums text-muted-foreground">{fact}</span>}
        </span>
        {num && (
          <span className="shrink-0 text-right leading-none">
            <span className="block text-[17px] font-extrabold tabular-nums">{num.big}</span>
            <span className="text-[10.5px] font-semibold text-muted-foreground">{num.sub}</span>
          </span>
        )}
      </div>
      {pct != null && <span className="block h-1 overflow-hidden rounded bg-muted"><span className="block h-full rounded bg-primary" style={{ width: `${pct}%` }} /></span>}
      <div className="flex flex-col gap-1.5 @md:flex-row @md:items-center @md:justify-between @md:gap-2">
        {foot ? (
          <span className={`flex min-w-0 items-center gap-1 text-[11.5px] tabular-nums ${dl.due && !dim ? "font-semibold text-primary" : "text-muted-foreground"}`} data-testid="row-foot">
            {dl.due && <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />}{foot}
          </span>
        ) : <span className="hidden @md:block" />}
        <div className={`grid shrink-0 gap-1.5 @md:flex ${links.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
          {links.map((l, i) => (
            <Button
              key={l.label}
              type="button"
              size="sm"
              variant={i === links.length - 1 ? "secondary" : "default"}
              onClick={go(l.href)}
              className="h-auto min-h-7 whitespace-normal px-2.5 py-1 text-[12px] font-bold"
              data-testid={`row-link-${c.key ?? c.id}-${l.label.replace(/\W+/g, "-")}`}
            >{l.label}</Button>
          ))}
        </div>
      </div>
    </div>
  );
}
