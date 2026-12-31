import { siteName } from "../../../league-site/identity";
/**
 * One row of GET /api/hosted/market (server/hosted/orphans.ts marketplaceList)
 * and the words the Leagues page and Find a League build from it. The draft fields arrived after the page did, so every one of them is
 * optional and each helper reads sensibly without it.
 */
import { ROOM_TEMPLATES, ROOM_WHEN_FULL, type RoomTemplate } from "@shared/hosted/roomTemplates";
import type { RoomFacts } from "@shared/hosted/publicRooms";
import type { LeagueFacts } from "@shared/hosted/marketplace";
import { SITE_NAME } from "@/lib/siteName";
import { entriesClosed, type PoolEntries } from "@/pages/hosted/fun/poolEntries";

export interface MarketRow {
  id: string; number: string | number | null; name: string; kind: string; seasonYear: number; state: string;
  /** The format the league plays (hostedFormatOf on the server): a Best Ball league is saved as redraft, so its kind alone is not enough. */
  format?: string | null;
  /** The format by name, as the server names this league (leagueType.hostedFormatLabelOf): Contract for a league on contracts. */
  formatName?: string | null;
  /** A Best Ball 40 room's template, where it stands and when it drafts (E1); null for every other league. */
  room?: RoomFacts | null;
  teamCount: number; members: number; openSeats: number; orphans: number; blurb: string; summary: string[];
  /** The league's setup fact by fact, and its managed teams' names, for the open leagues table (marketTable.ts). */
  facts?: LeagueFacts | null; managers?: string[];
  /** `format` by name, for the format buttons: Dynasty for a dynasty league on contracts, whose formatName is Contract. */
  formatGroup?: string;
  /** Draft rounds (the next draft's, else the game's), when the league drafts. */
  rounds?: number | null;
  listed?: boolean; visibility?: string;
  draftAt?: string | null; draftMode?: "live" | "slow" | null; pickClockSeconds?: number | null;
  inviteCode?: string | null; hostedBy?: "fanranked" | null; note?: string | null;
  /** A pool with a member cap of 100 or more takes open entry; under that the cap reads as seats ("0/10"). */
  entryOpen?: boolean;
  /** The site's own One and Done pool, its pinned place, its prize promo and its entry close (they were Public Leagues' only). */
  sitePool?: boolean; featured?: boolean;
  promo?: { prizeText: string; threshold: number; unlockedAt?: string | null } | null;
  entries?: PoolEntries | null;
  /** The Grand Prize line: sent only to whom it shows (admins until launch); `on` for a league in a contest or built for one. */
  grandPrize?: { on: boolean; line: string } | null;
}

/** Pools take entries and never draft. */
export const isPoolKind = (kind: string) => kind === "one_and_done" || kind === "october_box";

/** Where Join League goes: an open team is taken from the league's public page; a seat joins by invite. */
export const joinHref = (r: MarketRow) => (r.orphans > 0 || !r.inviteCode ? `/leagues/public/${r.id}` : `/leagues/join/${r.inviteCode}`);

/** "1 min", "90 sec", "2 hr". */
export function clockText(sec: number | null | undefined): string | null {
  if (!sec || sec <= 0) return null;
  if (sec < 60 || sec % 60) return `${sec} sec`;
  if (sec < 3600 || sec % 3600) return `${sec / 60} min`;
  return `${sec / 3600} hr`;
}

export type DraftKind = "live" | "slow" | "none" | "unknown";
export function draftKind(r: MarketRow): DraftKind {
  if (isPoolKind(r.kind)) return "none";
  if (r.draftMode === "live" || r.draftMode === "slow") return r.draftMode;
  if (r.draftMode === null && !r.draftAt) return "none";
  return r.draftAt ? "live" : "unknown";
}
/** The Draft cell: "Live, 1 min", "Slow", "No draft". */
export function draftText(r: MarketRow): string {
  const k = draftKind(r);
  if (k === "live") { const c = clockText(r.pickClockSeconds); return c ? `Live, ${c}` : "Live"; }
  if (k === "slow") return "Slow";
  if (k === "none") return "No draft";
  return "Not set";
}

/** The scoring line from the league summary ("Points.", "Rotisserie with 10 categories."), or Points. */
export function scoringText(r: MarketRow): string {
  const known = ["rotisserie", "roto", "head-to-head", "points", "season points"];
  const line = (r.summary ?? []).find((s) => known.some((k) => s.toLowerCase().startsWith(k)));
  return line ? line.replace(/\.$/, "") : "Points";
}

/** Draft rounds: the server's count, else the summary's roster size ("10 roster spots."). */
export function roundsOf(r: MarketRow): number | null {
  if (r.rounds && r.rounds > 0) return r.rounds;
  for (const s of r.summary ?? []) { const m = /^(\d+) roster spots/.exec(s); if (m) return Number(m[1]); }
  return null;
}

/** The viewer's time zone abbreviation, "PDT". */
export function tzAbbr(at: Date = new Date()): string {
  const part = new Intl.DateTimeFormat([], { timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName");
  return part?.value ?? "";
}
export const clockTime = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** "In 58 minutes", "In 1 hour 20 minutes". */
export function countdownText(ms: number): string {
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 60) return `In ${mins} ${mins === 1 ? "minute" : "minutes"}`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return `In ${h} ${h === 1 ? "hour" : "hours"}${m ? ` ${m} ${m === 1 ? "minute" : "minutes"}` : ""}`;
}

const SOON_MS = 2 * 3_600_000;
/** The Time cell: red countdown under two hours, "Today, 4:00 PM" style otherwise. */
export function whenText(at: string | null | undefined, now: Date): { text: string; soon: boolean } | null {
  if (!at) return null;
  const d = new Date(at);
  const ms = d.getTime() - now.getTime();
  if (Number.isNaN(ms)) return null;
  if (ms <= 0) return { text: "Drafting now", soon: true };
  if (ms < SOON_MS) return { text: countdownText(ms), soon: true };
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  if (d.toDateString() === now.toDateString()) return { text: `Today, ${clockTime(d)}`, soon: false };
  if (d.toDateString() === tomorrow.toDateString()) return { text: `Tomorrow, ${clockTime(d)}`, soon: false };
  return { text: `${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}, ${clockTime(d)}`, soon: false };
}

/** whenText as a line about the draft: "Drafts tomorrow, 1:00 PM", "Drafts in 58 minutes", "Drafting now". */
export function draftsWhen(at: string | null | undefined, now: Date): { text: string; soon: boolean } | null {
  const w = whenText(at, now);
  if (!w) return null;
  return { soon: w.soon, text: w.text === "Drafting now" ? w.text : `Drafts ${w.text.replace(/^(In|Today|Tomorrow)\b/, (m) => m.toLowerCase())}` };
}

/**
 * A Best Ball 40 room's draft on the listings (E1): "Drafts when full" while it fills, when it drafts once its draft is
 * set, then "Drafting now" and "Drafted". Null for a closed room, or a full one with no start.
 */
export function roomDraftLine(room: RoomFacts, now: Date): string | null {
  if (room.state === "open") return ROOM_WHEN_FULL;
  if (room.state === "scheduled") return draftsWhen(room.draftAt, now)?.text ?? null;
  if (room.state === "drafting") return "Drafting now";
  if (room.state === "drafted") return "Drafted";
  return null;
}

/** Soonest draft first; leagues with no draft after, most open seats first. */
export function sortMarket(rows: MarketRow[]): MarketRow[] {
  const t = (r: MarketRow) => (r.draftAt ? Date.parse(r.draftAt) : NaN);
  return [...rows].sort((a, b) => {
    const ta = t(a), tb = t(b);
    if (!Number.isNaN(ta) && !Number.isNaN(tb)) return ta - tb;
    if (!Number.isNaN(ta)) return -1;
    if (!Number.isNaN(tb)) return 1;
    return b.openSeats - a.openSeats || b.members - a.members;
  });
}

/** A row's format for the format chips and filter: the server's, else its kind for a row from before it was sent. */
export const marketFormat = (r: MarketRow): string => r.format ?? r.kind;

/** The Best Ball Rooms card (E1): for each room template, the open room nearest to full that the member is not in. */
export function openRooms(rows: MarketRow[], exclude: Set<string> = new Set()): MarketRow[] {
  return (Object.keys(ROOM_TEMPLATES) as RoomTemplate[]).flatMap((t) => {
    const open = rows.filter((r) => r.room?.template === t && r.room.state === "open" && r.openSeats > 0 && !exclude.has(r.id));
    open.sort((a, b) => b.members - a.members);
    return open.length ? [open[0]] : [];
  });
}

/**
 * Join a League's three kinds of league: Best Ball 40 rooms, the other
 * leagues FanRanked runs (playoff draft rooms, the public pool), and leagues members host and list.
 */
export type LeagueGroup = "rooms" | "fanranked" | "members";
export const LEAGUE_GROUPS: { key: LeagueGroup; param: string; label: string; more: string; line: string }[] = [
  { key: "rooms", param: "best-ball", label: "Best Ball Rooms", more: "All Best Ball Rooms", line: `Draft and hold, run by ${SITE_NAME}` },
  { key: "fanranked", param: "fanranked", label: `Run by ${SITE_NAME}`, more: `All ${SITE_NAME} Leagues`, line: `Drafts and pools ${SITE_NAME} hosts` },
  { key: "members", param: "members", label: "Member Leagues", more: "All Member Leagues", line: "Hosted by other managers" },
];
export const leagueGroupOf = (r: MarketRow): LeagueGroup => (r.room ? "rooms" : r.hostedBy === "fanranked" ? "fanranked" : "members");
/** The ?type= on Join a League for a group, and back (an unknown one reads as every league). */
export const groupParam = (g: LeagueGroup): string => LEAGUE_GROUPS.find((x) => x.key === g)!.param;
export const groupFromParam = (p: string | null | undefined): LeagueGroup | null => LEAGUE_GROUPS.find((x) => x.param === p)?.key ?? null;

/** Can someone join it right now: a seat, an open team, or open entry, and a pool whose entries have not closed. */
export function hasOpening(r: MarketRow, nowMs = Date.now()): boolean {
  if (entriesClosed(r.entries, nowMs)) return false;
  return r.openSeats > 0 || !!r.entryOpen;
}

/**
 * The Open Now strip (My Leagues and the landing): per group, the leagues with an opening the member is not in, best
 * first. Rooms: each template's room nearest to full (openRooms). FanRanked: the pinned pool, then the soonest draft.
 * Members: the fullest first, so a league close to its draft fills. `count` is every opening in the group.
 */
export function openNow(rows: MarketRow[], now: Date, exclude: Set<string> = new Set()): Record<LeagueGroup, { rows: MarketRow[]; count: number }> {
  const open = rows.filter((r) => hasOpening(r, now.getTime()) && !exclude.has(r.id));
  const of = (g: LeagueGroup) => open.filter((r) => leagueGroupOf(r) === g);
  const draftMs = (r: MarketRow) => (r.draftAt ? Date.parse(r.draftAt) : Infinity);
  const fr = of("fanranked").sort((a, b) => Number(!!b.featured) - Number(!!a.featured) || draftMs(a) - draftMs(b) || b.members - a.members);
  const members = of("members").sort((a, b) => b.members - a.members || a.openSeats - b.openSeats);
  return {
    rooms: { rows: openRooms(open), count: of("rooms").length },
    fanranked: { rows: fr.slice(0, 2), count: fr.length },
    members: { rows: members.slice(0, 2), count: members.length },
  };
}

/** Where a listing opens: a Best Ball 40 room's own page (its invite, RoomPage), else the league's public page. */
export const pageOf = (r: MarketRow): string => (r.room && r.inviteCode ? `/leagues/join/${r.inviteCode}` : `/leagues/public/${r.id}`);

/** The seats line on a card: "900 in" for an open-entry pool, open teams, "9 of 12 seats", or "Full". */
export function seatsText(r: MarketRow): string {
  if (isPoolKind(r.kind) && r.entryOpen) return `${r.members} in`;
  if (r.orphans > 0) return `${r.orphans} open ${r.orphans === 1 ? "team" : "teams"}`;
  return r.openSeats > 0 ? `${r.members} of ${r.teamCount} seats` : "Full";
}

/** How full a league with seats is, 0 to 1, for the fill bar; null for a pool, which has no seats to fill. */
export const fillOf = (r: MarketRow): number | null => (isPoolKind(r.kind) || r.teamCount <= 0 ? null : Math.min(1, r.members / r.teamCount));

/**
 * The facts line on a card: "Points · 12 teams · Slow · Run by FanRanked", ending with the Grand Prize line as plain
 * text when the server sent it on.
 */
export function cardFacts(r: MarketRow): string {
  const k = draftKind(r);
  const clock = clockText(r.pickClockSeconds);
  const draft = k === "live" ? `Live draft${clock ? `, ${clock} picks` : ""}` : k === "slow" ? "Slow draft" : null;
  return [scoringText(r), isPoolKind(r.kind) ? null : `${r.teamCount} teams`, draft, r.hostedBy === "fanranked" ? `Run by ${SITE_NAME}` : null, r.grandPrize?.on ? r.grandPrize.line : null]
    .filter(Boolean).join(" · ");
}

/** When a listing drafts: a room's own line, else the draft's countdown or day; null when nothing is set. */
export function whenLine(r: MarketRow, now: Date): { text: string; soon: boolean } | null {
  if (r.room) { const t = roomDraftLine(r.room, now); return t ? { text: t, soon: t === "Drafting now" } : null; }
  return draftsWhen(r.draftAt, now);
}

/** A pool's prize line (the Public Leagues page's, Sep 2026): the prize once unlocked, else what unlocks it. */
export function promoLine(r: MarketRow): string | null {
  if (!r.promo) return null;
  return r.promo.unlockedAt ? `${r.promo.prizeText} to the winner, paid by ${siteName()}.` : `${r.promo.prizeText} to first place if ${r.promo.threshold} join (${r.members} so far).`;
}
