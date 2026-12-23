import { clockNow } from "../lib/clock";
import { fetchWithTimeout } from "../lib/http";
import { mapLimit } from "../lib/mapLimit";
import { isIlStatusCode } from "@shared/hosted/mlbRosterStatus";
/**
 * Player availability read models (task D1): IL status off the 30 team
 * 40-man rosters and probable starters off the schedule feed, both from
 * statsapi (D8, free until forced). Pure parsers + 30-minute in-memory
 * caches; no tables, because this is a live mirror, not history.
 */

export interface PlayerStatus {
  code: string;        // statsapi status code: A, D10, D15, D60, ...
  description: string;
  il: boolean;
}

// ── Pure parsers (fixture-tested) ────────────────────────────────────────────

/** statsapi team roster entries -> mlbamId -> status. */
export function parseRosterStatuses(rosterBlobs: any[]): Map<number, PlayerStatus> {
  const out = new Map<number, PlayerStatus>();
  for (const blob of rosterBlobs) {
    for (const entry of blob?.roster ?? []) {
      const id = entry?.person?.id;
      if (id == null) continue;
      const code = String(entry?.status?.code ?? "A");
      out.set(Number(id), {
        code,
        description: String(entry?.status?.description ?? ""),
        // The repo's status table: a rehab assignment is on the IL; DES, DEV and DEC are not.
        il: isIlStatusCode(code),
      });
    }
  }
  return out;
}

/** statsapi schedule (hydrate=probablePitcher) -> mlbamId -> game dates. */
export function parseProbables(scheduleBlob: any): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const push = (id: number | undefined, date: string) => {
    if (id == null) return;
    const list = out.get(Number(id)) ?? [];
    if (!list.includes(date)) list.push(date);
    out.set(Number(id), list);
  };
  for (const day of scheduleBlob?.dates ?? []) {
    const date = String(day?.date ?? "");
    for (const g of day?.games ?? []) {
      push(g?.teams?.home?.probablePitcher?.id, date);
      push(g?.teams?.away?.probablePitcher?.id, date);
    }
  }
  return out;
}

// ── Fetch + cache ────────────────────────────────────────────────────────────
// Two caches. The 40-man statuses do not depend on a date
// window, so they live in one slot every caller shares; before this, the
// single window-keyed slot thrashed between callers with different windows
// (today/today, a week of streams, a recap's matchup span) and each miss
// refetched all 30 rosters one after another (~8s). The draft room races the
// statuses against 2.5s, so a cold or expired slot left every IL tag off.
// Now the rosters fetch in parallel, and an expired slot serves the stale
// map at once while one refresh runs behind it.

export interface RawAvailability {
  statusByMlbam: Map<number, PlayerStatus>;
  probablesByMlbam: Map<number, string[]>;
  fetchedAt: number;
}

export interface RosterStatuses { statusByMlbam: Map<number, PlayerStatus>; fetchedAt: number }

const API = "https://statsapi.mlb.com/api/v1";
const get = (url: string) => fetchWithTimeout(url, { timeoutMs: 15_000 }).then((r) => r.json());

async function fetchRosterStatuses(): Promise<RosterStatuses> {
  const teams = await get(`${API}/teams?sportId=1`);
  const teamIds: number[] = (teams?.teams ?? []).map((t: any) => t.id);
  // One team failing shouldn't blank the league.
  const rosters = await mapLimit(teamIds, 8, (id) => get(`${API}/teams/${id}/roster?rosterType=40Man`).catch(() => ({})));
  const statusByMlbam = parseRosterStatuses(rosters);
  if (teamIds.length === 0 || statusByMlbam.size === 0) throw new Error("statsapi returned no 40-man rosters");
  return { statusByMlbam, fetchedAt: clockNow() };
}

const CACHE_MS = 30 * 60_000;
/** A stale map is still served (while a refresh runs) up to this age; past it callers wait. */
const STALE_MAX_MS = 6 * 60 * 60_000;

// Cache ages run on the wall clock (Date.now), not clockNow: a request inside a simulated clock must not
// read a fresh map as ancient, or an old one as fresh.
let statusSlot: { data: RosterStatuses | null; at: number; inflight: Promise<RosterStatuses> | null } = { data: null, at: 0, inflight: null };

function refreshStatuses(): Promise<RosterStatuses> {
  if (statusSlot.inflight) return statusSlot.inflight;
  const p = fetchRosterStatuses()
    .then((d) => { statusSlot.data = d; statusSlot.at = Date.now(); return d; })
    .finally(() => { statusSlot.inflight = null; });
  statusSlot.inflight = p;
  p.catch(() => {}); // a failed refresh keeps the last good map
  return p;
}

/**
 * The 40-man status map. Fresh: served from memory. Expired but under
 * STALE_MAX_MS: served at once while one background refresh runs. Cold or too
 * old: waits for the fetch.
 */
export function getRosterStatuses(): Promise<RosterStatuses> {
  const d = statusSlot.data;
  const age = d ? Date.now() - statusSlot.at : Infinity;
  if (d && age < CACHE_MS) return Promise.resolve(d);
  if (d && age < STALE_MAX_MS) { refreshStatuses().catch(() => {}); return Promise.resolve(d); }
  return refreshStatuses();
}

/** Whatever map is in memory right now (fresh or stale), without waiting. Kicks a refresh when due. */
export function peekRosterStatuses(): Map<number, PlayerStatus> | null {
  const d = statusSlot.data;
  if (!d) { refreshStatuses().catch(() => {}); return null; }
  const age = Date.now() - statusSlot.at;
  if (age >= CACHE_MS) refreshStatuses().catch(() => {});
  return age < STALE_MAX_MS ? d.statusByMlbam : null;
}

/** Test hook: clears both caches. */
export function resetAvailabilityCache(): void {
  statusSlot = { data: null, at: 0, inflight: null };
  probableSlots.clear();
}

const probableSlots = new Map<string, { data: Promise<{ probablesByMlbam: Map<number, string[]>; fetchedAt: number; at: number }> }>();
const PROBABLE_SLOTS_MAX = 8;

function getProbables(fromDate: string, toDate: string): Promise<{ probablesByMlbam: Map<number, string[]>; fetchedAt: number; at: number }> {
  const key = `${fromDate}:${toDate}`;
  const hit = probableSlots.get(key);
  if (hit) {
    return hit.data.then((d) => (Date.now() - d.at < CACHE_MS ? d : refresh()));
  }
  return refresh();

  function refresh() {
    const data = get(`${API}/schedule?sportId=1&startDate=${fromDate}&endDate=${toDate}&hydrate=probablePitcher`)
      .catch(() => ({})) // probables are progressive enhancement
      .then((schedule) => ({ probablesByMlbam: parseProbables(schedule), fetchedAt: clockNow(), at: Date.now() }));
    probableSlots.delete(key);
    probableSlots.set(key, { data });
    while (probableSlots.size > PROBABLE_SLOTS_MAX) probableSlots.delete(probableSlots.keys().next().value as string);
    return data;
  }
}

/** Cached raw availability for a date window: the shared 40-man statuses plus that window's probables. */
export async function getRawAvailability(fromDate: string, toDate: string): Promise<RawAvailability> {
  const [statuses, probables] = await Promise.all([getRosterStatuses(), getProbables(fromDate, toDate)]);
  return { statusByMlbam: statuses.statusByMlbam, probablesByMlbam: probables.probablesByMlbam, fetchedAt: statuses.fetchedAt };
}
