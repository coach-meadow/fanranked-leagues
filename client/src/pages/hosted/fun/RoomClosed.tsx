/**
 * "The Draft Room Opens Soon". A scheduled fun-kind draft's room and pool open one hour
 * before the start (server/hosted/fun/draftGate.ts). Until then a manager's read of the room answers 423
 * { error: "draft_room_closed", opensAt, scheduledAt }; the room page shows this screen instead of a blank
 * page or an error: when the room opens in the viewer's time zone, a live countdown, the draft start, and a
 * link back to the league's Draft tab. At zero, and every minute as a fallback, it asks the room again.
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { errStatus } from "@/lib/errMsg";
import { startFailedLine, type DraftStartErrorMeta } from "./draftTab";

export interface RoomClosedInfo { opensAt: string; scheduledAt: string | null; /** The server clock, when the 423 carries it. */ serverNowMs?: number | null; /** WP4 4.2: the start that failed, when the gate carries it. */ startError?: DraftStartErrorMeta | null }

/** The 423 body inside a query error, when it is the draft room gate. Pure. */
export function roomClosedFrom(e: unknown): RoomClosedInfo | null {
  if (errStatus(e) !== 423) return null;
  const text = typeof (e as any)?.bodyText === "string" ? (e as any).bodyText : String((e as any)?.message ?? "").replace(/^\d{3}: /, "");
  try {
    const j = JSON.parse(text);
    if (j?.error !== "draft_room_closed" || typeof j.opensAt !== "string" || !Number.isFinite(Date.parse(j.opensAt))) return null;
    const e = j.startError;
    return {
      opensAt: j.opensAt,
      scheduledAt: typeof j.scheduledAt === "string" && Number.isFinite(Date.parse(j.scheduledAt)) ? j.scheduledAt : null,
      serverNowMs: typeof j.nowMs === "number" && Number.isFinite(j.nowMs) ? j.nowMs : null,
      ...(e && typeof e === "object" && typeof e.message === "string" ? { startError: { at: String(e.at ?? ""), code: String(e.code ?? "error"), message: e.message, scheduledAt: typeof e.scheduledAt === "string" ? e.scheduledAt : null } } : {}),
    };
  } catch { return null; }
}

/** "Tuesday at 9:00 PM EDT" in the viewer's time zone (or `timeZone` in tests). Pure. */
export function opensText(iso: string, timeZone?: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-US", { weekday: "long", timeZone });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZoneName: "short", timeZone });
  return `${day} at ${time}`;
}

/** "Tuesday, Sep 29 at 10:00 PM EDT". Pure. */
export function startsText(iso: string, timeZone?: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZoneName: "short", timeZone });
  return `${day} at ${time}`;
}

/** The countdown: "2d 3h 04m", "3h 04m 09s", "4:09", or "0:00" once it is time. Pure. */
export function countdownText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  if (d > 0) return `${d}d ${h}h ${p(m)}m`;
  if (h > 0) return `${h}h ${p(m)}m ${p(sec)}s`;
  return `${m}:${p(sec)}`;
}

/** Ask the room again every minute. */
export const REPROBE_EVERY_MS = 60_000;

/** How long until the next probe: the open time when it comes first, else a minute. Never negative. Pure. */
export function reprobeDelayMs(opensAtMs: number, nowMs: number): number {
  return Math.max(0, Math.min(opensAtMs - nowMs, REPROBE_EVERY_MS));
}

/**
 * Probe again when the countdown reaches zero, and every minute before then (and after, if the server still
 * says closed). Returns the cancel. Plain timers, so a test can drive it with mock timers.
 */
export function startReprobe(opensAtMs: number, onProbe: () => void, now: () => number = Date.now): () => void {
  let t: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const arm = () => {
    if (stopped) return;
    const wait = reprobeDelayMs(opensAtMs, now());
    t = setTimeout(() => { if (stopped) return; onProbe(); arm(); }, wait > 0 ? wait : REPROBE_EVERY_MS);
  };
  // At or past the open time already: probe now, then fall back to the minute.
  if (opensAtMs - now() <= 0) onProbe();
  arm();
  return () => { stopped = true; if (t) clearTimeout(t); };
}

/**
 * `offsetMs` shifts the device clock onto the server's (server now minus device time the answer arrived; see
 * draftTab.ts clockOffset), so a device running fast or slow still counts down to the gate's own open time.
 */
/** The "Room Opens In" count. It ticks on its own (speed build, Oct 3 2026), so the screen around it renders once. */
function RoomCountdown({ opensMs, offsetMs, nowMs }: { opensMs: number; offsetMs: number; nowMs?: number }) {
  const [device, setDevice] = useState(() => nowMs ?? Date.now());
  useEffect(() => {
    const tick = setInterval(() => setDevice(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  const left = opensMs - (device + offsetMs);
  return (
    <>
      <div className="mt-1 font-sans text-[40px] font-bold leading-none tabular-nums text-primary" data-testid="room-countdown" aria-live="off">
        {countdownText(left)}
      </div>
      {left <= 0 && <div className="mt-2 text-[13px] text-muted-foreground">Opening the room.</div>}
    </>
  );
}

export function RoomClosedScreen({ info, leagueHref, onProbe, offsetMs = 0, timeZone, nowMs }: { info: RoomClosedInfo; leagueHref: string; onProbe: () => void; offsetMs?: number; timeZone?: string; /** Tests pin the clock. */ nowMs?: number }) {
  const opensMs = Date.parse(info.opensAt);
  useEffect(() => startReprobe(opensMs, onProbe, () => Date.now() + offsetMs), [opensMs, offsetMs]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className="px-4 py-8 text-center" data-testid="draft-room-closed">
      <h1 className="font-display text-[28px] leading-tight">The Draft Room Opens Soon</h1>
      <p className="mt-3 text-[15px] font-semibold" data-testid="room-opens-at">
        Opens {opensText(info.opensAt, timeZone)} (one hour before the draft)
      </p>
      <div className="mt-5 rounded-lg border border-border bg-card px-4 py-5">
        <div className="text-[13px] font-semibold text-muted-foreground">Room Opens In</div>
        <RoomCountdown opensMs={opensMs} offsetMs={offsetMs} nowMs={nowMs} />
      </div>
      {info.scheduledAt && (
        <p className="mt-4 text-[14px]" data-testid="draft-starts-at">
          <span className="font-semibold">Draft Starts</span> {startsText(info.scheduledAt, timeZone)}
        </p>
      )}
      {info.startError && (
        <p className="mt-3 text-[13px] font-semibold text-destructive" data-testid="draft-start-failed">
          {startFailedLine(info.startError, info.startError.scheduledAt ? startsText(info.startError.scheduledAt, timeZone) : null)}
        </p>
      )}
      <p className="mt-3 text-[13px] text-muted-foreground">
        The room and the player pool open for managers one hour before the draft. This page opens the room on its own when the countdown ends.
      </p>
      <Link href={leagueHref} className="mt-6 inline-flex h-11 items-center justify-center rounded-lg border border-border bg-background px-5 text-sm font-bold" data-testid="room-back-to-league">
        Back to the league
      </Link>
    </section>
  );
}
