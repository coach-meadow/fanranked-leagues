/**
 * Live MLB injured-list status, straight from statsapi (no DB writes).
 *
 * Two feeds combine per player:
 *  - CURRENT status from every team's 40-man roster (status codes D7/D10/
 *    D15/D60 → "10-Day IL" etc.)
 *  - SINCE date from the league transaction log: the most recent
 *    "placed ... on the ... injured list" transaction in the last ~150 days.
 *
 * ~31 statsapi calls per refresh, cached in-memory for 6 hours — built for
 * the admin rankings editor, where "is he hurt and since when" needs to be
 * visible at a glance while ranking.
 */

import { fetchWithTimeout } from "./http";

const STATSAPI = "https://statsapi.mlb.com/api/v1";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const TRANSACTION_LOOKBACK_DAYS = 150;

export interface IlInfo {
  /** provider code, e.g. D10 / D15 / D60 / D7 */
  code: string;
  /** short human label, e.g. "10-Day IL" / "60-Day IL" */
  label: string;
  /** ISO date he was placed on the IL, when the transaction log has it */
  since: string | null;
  /** the injury, straight from the transaction text ("Left hip flexor strain") */
  reason: string | null;
}

/** Players on an MLB active roster right now (40-man status "A"), and whether
 *  every team's roster came back so a miss means "not up" rather than "unknown". */
export interface ActiveRoster { active: Set<number>; complete: boolean }

interface Built { byMlbam: Map<number, IlInfo>; minorsMlbam: Set<number>; activeRoster: ActiveRoster }
let cache: ({ at: number } & Built) | null = null;
let inflight: Promise<Built> | null = null;

/** statsapi roster status codes that mean "on an injured list". */
const IL_CODES = new Set(["D7", "D10", "D15", "D60"]);

/** 40-man statuses that mean "currently in the minors" — optioned or
 *  reassigned players (Kristian Campbell's "RM · Reassigned to Minors"
 *  class). These players debuted, so isProspect can't catch them, but they
 *  must never read as startable MLB bats. */
const MINORS_CODES = new Set(["RM", "MIN", "OPT"]);

/** The one 40-man status that means "on the big-league roster today". Paternity,
 *  bereavement, suspension and the restricted list all read as not available. */
const ACTIVE_CODE = "A";

function labelFor(code: string, description: string | undefined): string {
  const m = /^(\d+)/.exec(code.replace(/^D/, ""));
  if (m) return `${m[1]}-Day IL`;
  return description?.replace(/Injured List/i, "IL") ?? code;
}

async function fetchJson(url: string): Promise<any> {
  const r = await fetchWithTimeout(url, { timeoutMs: 15_000 });
  if (!r.ok) throw new Error(`statsapi ${r.status} for ${url}`);
  return r.json();
}

async function buildIlMap(): Promise<Built> {
  const out = new Map<number, IlInfo>();
  const minorsMlbam = new Set<number>();
  const active = new Set<number>();
  let failedTeams = 0;

  // 1. current IL + minors status from 40-man rosters (chunked, 6 teams at a time)
  const teamsData = await fetchJson(`${STATSAPI}/teams?sportId=1&activeStatus=Y`);
  const teamIds: number[] = (teamsData?.teams ?? []).map((t: any) => Number(t.id)).filter(Boolean);
  for (let i = 0; i < teamIds.length; i += 6) {
    await Promise.all(teamIds.slice(i, i + 6).map(async (teamId) => {
      try {
        const roster = await fetchJson(`${STATSAPI}/teams/${teamId}/roster?rosterType=40Man`);
        for (const entry of roster?.roster ?? []) {
          const code = String(entry?.status?.code ?? "");
          const personId = Number(entry?.person?.id);
          if (!personId) continue;
          if (code === ACTIVE_CODE) active.add(personId);
          if (IL_CODES.has(code)) {
            out.set(personId, { code, label: labelFor(code, entry?.status?.description), since: null, reason: null });
          } else if (MINORS_CODES.has(code) || /minor/i.test(String(entry?.status?.description ?? ""))) {
            minorsMlbam.add(personId);
          }
        }
      } catch (err) {
        failedTeams++;
        console.warn(`[ilStatus] roster fetch failed for team ${teamId}:`, err);
      }
    }));
  }

  // 2. "since" from the transaction log — latest IL placement per player.
  // (Anyone the roster sweep says is CURRENTLY on the IL keeps his latest
  // placement date; activations after that date can't exist for him.)
  try {
    const end = new Date();
    const start = new Date(end.getTime() - TRANSACTION_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const tx = await fetchJson(
      `${STATSAPI}/transactions?sportId=1&startDate=${iso(start)}&endDate=${iso(end)}`);
    for (const t of tx?.transactions ?? []) {
      const personId = Number(t?.person?.id);
      if (!personId || !out.has(personId)) continue;
      const desc = String(t?.description ?? "");
      if (!/placed .* on the .*injured list/i.test(desc)) continue;
      const date = String(t?.date ?? "").slice(0, 10);
      if (!date) continue;
      const cur = out.get(personId)!;
      if (!cur.since || date > cur.since) {
        cur.since = date;
        // The injury is the sentence AFTER the placement clause:
        // "… placed RHP X on the 15-day injured list[ retroactive to …].
        //  Right forearm tightness."
        const m = /injured list(?:\s+retroactive to [^.]+)?\.\s*(.+?)\.?\s*$/i.exec(desc);
        cur.reason = m?.[1]?.trim() || null;
      }
    }
  } catch (err) {
    console.warn("[ilStatus] transactions fetch failed (IL badges will show without dates):", err);
  }

  // A sweep that missed a team cannot say "not up" for that team's players.
  const activeRoster: ActiveRoster = { active, complete: teamIds.length > 0 && failedTeams === 0 && active.size > 0 };
  return { byMlbam: out, minorsMlbam, activeRoster };
}

function ensureBuilt(): Promise<Built> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) {
    return Promise.resolve({ byMlbam: cache.byMlbam, minorsMlbam: cache.minorsMlbam, activeRoster: cache.activeRoster });
  }
  if (inflight) return inflight;
  inflight = buildIlMap()
    .then((built) => {
      cache = { at: Date.now(), ...built };
      return built;
    })
    .finally(() => { inflight = null; });
  return inflight;
}

export function getIlByMlbam(): Promise<Map<number, IlInfo>> {
  return ensureBuilt().then((b) => b.byMlbam);
}

/** mlbam ids of 40-man players currently optioned/reassigned to the minors. */
export function getMinorsMlbamSet(): Promise<Set<number>> {
  return ensureBuilt().then((b) => b.minorsMlbam);
}

/**
 * The same set as last built, without waiting on statsapi (null before the first build). For reads that only decorate a
 * row (the purple M on the Keepers pages) and must not hold a page on ~31 statsapi calls; the Players lists build it.
 */
export function peekMinorsMlbamSet(): Set<number> | null {
  return cache?.minorsMlbam ?? null;
}

/** mlbam ids on an MLB active roster right now.
 */
export function getActiveRoster(): Promise<ActiveRoster> {
  return ensureBuilt().then((b) => b.activeRoster);
}
