import { siteName, siteAddress } from "../../league-site/identity";
/**
 * Discord Scheduled Events for a league: the draft (in the Draft
 * Room voice channel when the server has one), and the calendar's deadlines
 * (keepers, cut-down, trade deadline, playoffs start) as external events that
 * link to the league. Discord sends members its own reminders for these, so the
 * league gets native nudges for free. Event ids live in the connection's
 * channels map under `event:<key>`; the sync makes, edits or deletes so a
 * reschedule never leaves a twin behind.
 */
import { discordText as md } from "@shared/hosted/discordChat";
import { and, eq } from "drizzle-orm";
import { hostedDrafts, hostedLeagues, type HostedLeague } from "../../shared/models/hostedLeagues";
import { hostedDiscordGuilds } from "../../shared/models/hostedDiscord";
import { resolveCalendar, keyDateUsed, calendarOptsOf, CALENDAR_LABELS, type LeagueCalendar } from "../../shared/hosted/calendar";
import { keyDateUses } from "../../shared/hosted/leagueType";
import { discordForKind } from "../../shared/hosted/discord";
import { fieldAt } from "../../shared/hosted/jsonRead";
import type { HostedDb } from "../hosted/core/db";
import { leagueNumberOf } from "../hosted/fun/leagueNumber";
import { listScheduledEvents, createScheduledEvent, modifyScheduledEvent, deleteScheduledEvent, DiscordApiError, thrownMessage, type ScheduledEvent } from "./api";
import { guildConnection, guildsReady, saveChannelMap, type GuildConnection } from "./guild";
import { notDemoLeague } from "../hosted/demoLeagues";

const SITE = (process.env.PUBLIC_SITE_URL || `${siteAddress()}`).replace(/\/$/, "");
const DEADLINE_KEYS = ["keeperDeadline", "cutDown", "tradeDeadline", "playoffsStart"] as const;

export interface DesiredEvent { key: string; name: string; description: string; start: Date; end: Date; voiceChannelId: string | null; location: string }

/** Noon Eastern on a calendar date, as the moment Discord shows. Summer offset; a deadline is a day, not a minute. */
export function noonEastern(isoDate: string): Date { return new Date(`${isoDate}T16:00:00Z`); }

/** The columns of a draft the events read. */
type DraftRow = { id: string; status: string; scheduledAt: Date | string | null; mode?: string | null; rounds?: number | null };

/** Pure: what events a league should have on Discord right now. Exported for tests. */
export function desiredEvents(league: { name: string; seasonYear: number; kind?: string | null; leagueType?: string | null; mode?: string | null; settings: unknown; state?: string | null; number?: number | null }, drafts: DraftRow[], voiceChannelId: string | null, nowMs = Date.now()): DesiredEvent[] {
  const out: DesiredEvent[] = [];
  const leagueUrl = `${SITE}/leagues/fun/${league.number ?? ""}`;
  const draft = drafts.filter((d) => d.status === "scheduled" && d.mode !== "offline" && d.scheduledAt && new Date(d.scheduledAt).getTime() > nowMs + 5 * 60_000).sort((a, b) => new Date(a.scheduledAt!).getTime() - new Date(b.scheduledAt!).getTime())[0];
  if (draft) {
    const start = new Date(draft.scheduledAt!);
    out.push({ key: "draft", name: `${league.name} draft`.slice(0, 100), description: `${draft.mode === "slow" ? "Slow draft" : "Live draft"}${draft.rounds ? `, ${draft.rounds} rounds` : ""}. Picks post in #draft; the room is on ${siteName()}.`, start, end: new Date(start.getTime() + (draft.mode === "slow" ? 60 : 180) * 60_000), voiceChannelId, location: `${SITE}/leagues/draft/${draft.id}` });
  }
  if (league.state === "done" || league.state === "archived") return out;
  // X01: a deadline for a part of the season the league does not use (keepers, playoffs, trades) gets no event.
  const uses = keyDateUses(league as Parameters<typeof keyDateUses>[0]);
  const cal = resolveCalendar(fieldAt(league.settings, "calendar") as LeagueCalendar | null | undefined, league.seasonYear, league.mode === "postseason" ? "postseason" : "season", calendarOptsOf(uses));
  for (const k of DEADLINE_KEYS) {
    if (!keyDateUsed(k, uses)) continue;
    const d = cal[k];
    if (!d) continue;
    const start = noonEastern(d);
    if (start.getTime() <= nowMs + 5 * 60_000) continue;
    out.push({ key: k, name: `${CALENDAR_LABELS[k]}: ${league.name}`.slice(0, 100), description: `${md(league.name)} on ${siteName()}.`, start, end: new Date(start.getTime() + 60 * 60_000), voiceChannelId: null, location: leagueUrl });
  }
  return out;
}

function body(e: DesiredEvent) {
  const voice = !!e.voiceChannelId;
  return {
    name: e.name, description: e.description.slice(0, 1000), privacy_level: 2,
    scheduled_start_time: e.start.toISOString(), scheduled_end_time: e.end.toISOString(),
    entity_type: voice ? 2 : 3, channel_id: voice ? e.voiceChannelId : null, entity_metadata: voice ? null : { location: e.location.slice(0, 100) },
  };
}

/** Make, edit or delete this league's events to match the calendar and the draft schedule. */
export async function syncLeagueEvents(db: HostedDb, leagueId: string, nowMs = Date.now()): Promise<{ made: number; edited: number; removed: number } | null> {
  if (!(await guildsReady(db))) return null;
  const conn: GuildConnection | null = await guildConnection(db, leagueId);
  if (!conn || conn.status !== "connected") return null;
  const [league]: HostedLeague[] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  if (!league || !discordForKind(league.kind)) return null;
  const drafts: DraftRow[] = await db.select({ id: hostedDrafts.id, status: hostedDrafts.status, scheduledAt: hostedDrafts.scheduledAt, mode: hostedDrafts.mode, rounds: hostedDrafts.rounds }).from(hostedDrafts).where(eq(hostedDrafts.leagueId, leagueId));
  const want = desiredEvents({ ...league, number: leagueNumberOf(league) }, drafts, conn.channels.voice ?? null, nowMs);
  let live: Map<string, ScheduledEvent>;
  try { live = new Map((await listScheduledEvents(conn.guildId)).map((e) => [e.id, e])); }
  catch (e) { console.warn("[discord-events] list failed:", thrownMessage(e)); return null; }
  const channels = { ...conn.channels };
  let made = 0, edited = 0, removed = 0;
  const wantKeys = new Set(want.map((w) => w.key));
  for (const w of want) {
    const k = `event:${w.key}` as const;
    const id = channels[k];
    const cur = id ? live.get(id) : null;
    try {
      if (cur && cur.status <= 2) { // 1 scheduled, 2 active
        const same = cur.name === w.name && Math.abs(new Date(cur.scheduled_start_time).getTime() - w.start.getTime()) < 60_000;
        if (!same) { await modifyScheduledEvent(conn.guildId, id!, body(w)); edited++; }
      } else {
        const e = await createScheduledEvent(conn.guildId, body(w));
        channels[k] = e.id; made++;
      }
    } catch (e) {
      if (e instanceof DiscordApiError && e.status === 403) { console.warn("[discord-events] missing Manage Events on", conn.guildId); return { made, edited, removed }; }
      console.warn("[discord-events]", w.key, "failed:", thrownMessage(e));
    }
  }
  for (const k of Object.keys(channels)) {
    if (!k.startsWith("event:")) continue;
    const key = k.slice("event:".length);
    const slot = k as `event:${string}`;
    if (wantKeys.has(key)) continue;
    const id = channels[slot];
    const cur = id ? live.get(id) : undefined;
    if (id && cur && cur.status <= 1) await deleteScheduledEvent(conn.guildId, id).catch(() => undefined);
    delete channels[slot];
    removed++;
  }
  if (JSON.stringify(channels) !== JSON.stringify(conn.channels)) await saveChannelMap(db, leagueId, channels);
  return { made, edited, removed };
}

/** Every connected league, for the daily job. */
export async function syncAllLeagueEvents(db: HostedDb, nowMs = Date.now()): Promise<{ leagues: number; made: number; edited: number; removed: number }> {
  const out = { leagues: 0, made: 0, edited: 0, removed: 0 };
  if (!(await guildsReady(db))) return out;
  const rows: { leagueId: string }[] = await db.select({ leagueId: hostedDiscordGuilds.leagueId }).from(hostedDiscordGuilds).where(and(eq(hostedDiscordGuilds.status, "connected"), notDemoLeague(hostedDiscordGuilds.leagueId)));
  for (const r of rows) {
    const s = await syncLeagueEvents(db, r.leagueId, nowMs).catch((e: unknown) => { console.warn("[discord-events] league", r.leagueId, thrownMessage(e)); return null; });
    if (!s) continue;
    out.leagues++; out.made += s.made; out.edited += s.edited; out.removed += s.removed;
  }
  return out;
}

/** Fire-and-forget for request paths. */
export function syncEventsInBackground(db: HostedDb, leagueId: string): void {
  syncLeagueEvents(db, leagueId).catch((e: unknown) => console.warn("[discord-events] sync failed:", thrownMessage(e)));
}
