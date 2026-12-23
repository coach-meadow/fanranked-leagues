/**
 * Pure helpers for the Playoff Draft pre-draft Draft tab:
 * the countdown, the draft line, the room gate on the client, the field tags, the Wild Card game times.
 * Times read in the draft's own time zone (the draft row's timezone), Wild Card games in Eastern.
 */

import { LEAGUE_DIVISIONS, type DivisionRow } from "@shared/hosted/divisions";
import { sleepLabel } from "@shared/hosted/funDraftClock";
import { ET_ZONE, hoursText, zoneOf } from "@shared/hosted/etTime";
import { MULTIPLIER_ROUNDS, DEFAULT_ROUND_MULTIPLIERS } from "@shared/hosted/roundMultipliers";
export type { DivisionRow };

// The draft states and the offline line live in the Draft hub's shared owner (the app's draft hub prints them too).
import { OFFLINE_DRAFT_LINE, type DraftStartErrorMeta } from "@shared/hosted/draftHub";
export { OFFLINE_DRAFT_LINE, startFailedLine, seasonClosed, draftIsDone, draftIsOpen, draftBehindLeague, type DraftStartErrorMeta } from "@shared/hosted/draftHub";

export interface DraftTabMeta {
  draftId?: string | null; draftStatus?: string | null; draftAt?: string | null; claimed?: number; members?: number;
  /** WP4 4.2: present while the last scheduled start failed and the draft has not been moved. */
  startError?: DraftStartErrorMeta | null;
  roomOpensAt?: string | null; mode?: string | null; format?: string | null; order?: string | null; rounds?: number | null;
  pickClockSeconds?: number | null; timezone?: string | null; draftOrder?: string[];
  /** The sleep window in the draft's zone, minutes of the day; both null when the clock never sleeps. */
  pauseStartMinutes?: number | null; pauseEndMinutes?: number | null;
  /** The server clock when the meta was built; the tab runs its countdown and room check on it. */
  nowMs?: number | null;
}

/**
 * How far the device clock is behind the server: serverNow minus the device time the answer arrived.
 * Zero without a server time. The countdown and the room check read Date.now() + offset, so a fast
 * device never shows the room open while the server still answers 423. Pure.
 */
export function clockOffset(serverNowMs: number | null | undefined, receivedAtMs: number): number {
  return typeof serverNowMs === "number" && Number.isFinite(serverNowMs) && receivedAtMs > 0 ? serverNowMs - receivedAtMs : 0;
}

/** "PT", "ET", "CT", "MT", "AKT", "HT", "UTC": the zone without daylight or standard. */
export function zoneAbbrev(ms: number, tz: string | null | undefined): string {
  const zone = zoneOf(tz);
  if (zone === "UTC" || zone === "Etc/UTC") return "UTC";
  const part = (style: "short" | "shortGeneric") => {
    try { return new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: style as any }).formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")?.value ?? ""; }
    catch { return ""; }
  };
  const generic = part("shortGeneric");
  if (generic && !/^GMT/.test(generic) && !/\s/.test(generic)) return generic;
  const short = part("short");
  const m = /^([A-Z]{1,3})[DS]T$/.exec(short);
  return m ? `${m[1]}T` : short || "ET";
}

/** "7:00 PM" in the zone. */
export const clockIn = (ms: number, tz: string | null | undefined) =>
  new Date(ms).toLocaleTimeString("en-US", { timeZone: zoneOf(tz), hour: "numeric", minute: "2-digit" });

/** "Mon, Sep 28" in the zone. */
export const dayIn = (ms: number, tz: string | null | undefined) =>
  new Date(ms).toLocaleDateString("en-US", { timeZone: zoneOf(tz), weekday: "short", month: "short", day: "numeric" });

const ymdIn = (ms: number, tz: string | null | undefined) =>
  new Date(ms).toLocaleDateString("en-CA", { timeZone: zoneOf(tz), year: "numeric", month: "2-digit", day: "2-digit" });

/** "7:00 PM PT". */
export const timeWithZone = (ms: number, tz: string | null | undefined) => `${clockIn(ms, tz)} ${zoneAbbrev(ms, tz)}`;

/** Days, hours and minutes left, never negative. Minutes round up so the last minute reads 1, not 0. */
export function countdownParts(targetMs: number, nowMs: number): { days: number; hours: number; minutes: number; done: boolean } {
  const left = targetMs - nowMs;
  if (left <= 0) return { days: 0, hours: 0, minutes: 0, done: true };
  const totalMin = Math.ceil(left / 60_000);
  return { days: Math.floor(totalMin / 1440), hours: Math.floor((totalMin % 1440) / 60), minutes: totalMin % 60, done: false };
}

export const pad2 = (n: number) => String(n).padStart(2, "0");

/** "60s per pick", "2 min per pick", "8 hours per pick". */
export function clockText(seconds: number | null | undefined): string {
  const s = Number(seconds ?? 0);
  if (!s) return "";
  if (s < 120) return `${s}s per pick`;
  if (s < 3600) return `${Math.round(s / 60)} min per pick`;
  const h = Math.round((s / 3600) * 10) / 10;
  return `${hoursText(h)} per pick`;
}

/**
 * The line beside "Draft Night": "Mon, Sep 28 · 7:00 PM PT · Live snake · 12 rounds · 60s per pick", plus
 * "Clock sleeps 11:00 PM to 8:00 AM PT" when the draft has a sleep window.
 * The day reads "Today" or "Tonight" (5 PM on) when the draft is today in its zone. `clock: false` drops the clock (phone).
 */
export function draftSummary(d: DraftTabMeta, nowMs: number, opts: { clock?: boolean } = {}): string {
  // Offline draft: no clock to show. One with no time (an auction held in person always) says who runs it;
  // a snake one with a time reads like any draft, "Offline" in place of Live or Slow.
  if (d.mode === "offline" && (d.format === "auction" || !d.draftAt)) return [OFFLINE_DRAFT_LINE, d.rounds ? `${d.rounds} rounds` : ""].filter(Boolean).join(" · ");
  const parts: string[] = [];
  const at = d.draftAt ? Date.parse(d.draftAt) : NaN;
  if (Number.isFinite(at)) {
    const today = ymdIn(at, d.timezone) === ymdIn(nowMs, d.timezone);
    const hour = Number(new Date(at).toLocaleString("en-US", { timeZone: zoneOf(d.timezone), hour: "numeric", hourCycle: "h23" }));
    parts.push(today ? (hour >= 17 ? "Tonight" : "Today") : dayIn(at, d.timezone), timeWithZone(at, d.timezone));
  }
  const style = d.mode === "offline" ? "Offline" : d.mode === "slow" ? "Slow" : "Live";
  const kind = d.format === "auction" ? "auction" : d.order === "linear" ? "linear" : "snake";
  parts.push(`${style} ${kind}`);
  if (d.rounds) parts.push(d.format === "auction" ? `${d.rounds} roster spots` : `${d.rounds} rounds`);
  if (opts.clock !== false && d.format !== "auction" && d.mode !== "offline") { const c = clockText(d.pickClockSeconds); if (c) parts.push(c); }
  { const z = sleepLabel(d.pauseStartMinutes, d.pauseEndMinutes, zoneAbbrev(Number.isFinite(at) ? at : nowMs, d.timezone)); if (z) parts.push(z); }
  return parts.join(" · ");
}

/** When the room opens: the server's number, else the start minus an hour. Null when there is no start time. */
export function roomOpensAtMs(d: DraftTabMeta | null | undefined): number | null {
  if (!d) return null;
  if (d.roomOpensAt) { const ms = Date.parse(d.roomOpensAt); if (Number.isFinite(ms)) return ms; }
  if (d.draftStatus !== "scheduled" || !d.draftAt) return null;
  const at = Date.parse(d.draftAt);
  return Number.isFinite(at) ? at - 3_600_000 : null;
}

/** The room is open once it has started, or at the open time (a draft with no start time is open now). */
export function roomIsOpen(d: DraftTabMeta | null | undefined, nowMs: number): boolean {
  if (!d?.draftId) return false;
  if (d.draftStatus === "active" || d.draftStatus === "paused" || d.draftStatus === "complete") return true;
  const opens = roomOpensAtMs(d);
  return opens == null || nowMs >= opens;
}

/** The pre-draft layout shows until the draft starts (the in-season tab and a running draft keep the old one). */
export const isPreDraft = (state: string, d: DraftTabMeta | null | undefined) =>
  state !== "in_season" && !["active", "paused", "complete"].includes(String(d?.draftStatus ?? ""));

/** Two letters for a team avatar. */
export const seatInitials = (name: string) => name.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase() || "FR";

/** The draft order as rows: pick number, team, and whether the seat is still unclaimed. */
export function orderRows(order: string[] | undefined, franchises: { id: string; name: string; userId: string | null }[]): { n: number; id: string; name: string; open: boolean }[] {
  const ids = order && order.length ? order : [];
  return ids.map((id, i) => { const f = franchises.find((x) => x.id === id); return { n: i + 1, id, name: f?.name ?? "Team", open: !f?.userId }; });
}

/** The tag at the right of a club's row: "1 Seed · Bye", "4 Seed", "In" (field set, no seed read), "Alive", "Out". */
export function fieldTag(r: DivisionRow, final: boolean): string {
  if (!r.in) return "Out";
  if (!final) return "Alive";
  if (r.seed == null) return "In";
  return r.bye ? `${r.seed} Seed · Bye` : `${r.seed} Seed`;
}

/** AL and NL, each with its three divisions in East, Central, West order. Rows keep the server's order. */
export function groupByDivision(rows: DivisionRow[]) {
  return (["AL", "NL"] as const).map((lg) => ({
    league: lg, name: lg === "AL" ? "American League" : "National League",
    divisions: LEAGUE_DIVISIONS[lg].map((name) => ({ name, teams: rows.filter((r) => r.division === name) })).filter((d) => d.teams.length > 0),
  })).filter((l) => l.divisions.length > 0);
}

/** "Tue Sep 29" from an ISO day. */
export const isoDayLabel = (iso: string, withMonth = true) =>
  new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", ...(withMonth ? { month: "short", day: "numeric" } : {}) }).replace(",", "");

/** "Tue Sep 29 to Thu Oct 1". */
export const dayRange = (from: string, to: string) => (from === to ? isoDayLabel(from) : `${isoDayLabel(from)} to ${isoDayLabel(to)}`);

/**
 * A Wild Card series' games in Eastern: "Tue 2:00 PM ET · Wed 2:00 PM · Thu 2:00 PM if needed".
 * A game with no time yet reads "Wed Time TBD"; a series with no times at all reads "Time TBD".
 */
export function seriesWhen(games: { date: string; start: string | null }[]): string {
  if (!games.length || games.every((g) => !g.start)) return "Time TBD";
  let zoned = false;
  return games.map((g, i) => {
    const day = isoDayLabel(g.date, false);
    let t = "Time TBD";
    if (g.start) { const ms = Date.parse(g.start); t = clockIn(ms, ET_ZONE); if (!zoned) { t += ` ${zoneAbbrev(ms, ET_ZONE)}`; zoned = true; } }
    return `${day} ${t}${i === 2 ? " if needed" : ""}`;
  }).join(" · ");
}

/** "WC 1x · DS 1x · LCS 1.5x · WS 2x" from the league's multipliers; a round it never set shows the engine default. */
export const multipliersLine = (mult: Record<string, number> | null | undefined) =>
  MULTIPLIER_ROUNDS.map((r) => { const m = mult?.[r]; return `${r} ${typeof m === "number" ? m : DEFAULT_ROUND_MULTIPLIERS[r]}x`; }).join(" · ");
