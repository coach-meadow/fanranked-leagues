/**
 * Draft room tags: injured and minor-league players stay draftable, just denoted.
 * Two flags per pool player for the room's available list, queue, board and recent picks:
 *   onIl      on MLB's injured list (the live 40-man feed, else the players.injury_status text)
 *   prospect  a prospect or minor leaguer who is not on an active MLB roster
 * One players read plus the cached statsapi 40-man mirror. A map already in memory (fresh or stale) is
 * used at once; only a cold cache is raced against a short timeout, so it never holds up the room.
 */
import { isMinorsLevel, isOutsideLevel } from "@shared/baseball/playerLevels";
import { inArray } from "drizzle-orm";
import { players } from "../../shared/models/players";
import { getRosterStatuses, peekRosterStatuses, type PlayerStatus } from "./availability";
import type { HostedDb } from "./core/db";
import { isMinorsStatusCode } from "@shared/hosted/mlbRosterStatus";

export interface DraftPoolTag { onIl: boolean; prospect: boolean }

export interface DraftTagFacts { injuryStatus?: string | null; isProspect?: boolean | null; level?: string | null; team?: string | null }


/** The IL test rosterStatus uses when the live feed has no row: "10-Day IL", "60-day injured list", "Out". */
function ilFromText(text: string | null | undefined): boolean {
  const t = String(text ?? "");
  return !!t && /IL|injur|out/i.test(t);
}

/** Tags for one player. `live` is his statsapi 40-man status when the feed has him. */
export function draftTagFor(f: DraftTagFacts | null | undefined, live?: PlayerStatus | null): DraftPoolTag {
  if (!f && !live) return { onIl: false, prospect: false };
  const onIl = live ? live.il : ilFromText(f?.injuryStatus);
  const level = String(f?.level ?? "");
  // Active on an MLB roster: the live feed says "A"; without it, the nightly affiliate sync says MLB.
  const activeMlb = live ? live.code === "A" : level === "MLB";
  const inMinors = live ? isMinorsStatusCode(live.code) : isMinorsLevel(level) || isOutsideLevel(level);
  const prospect = !onIl && !activeMlb && (!!f?.isProspect || inMinors);
  return { onIl, prospect };
}

const LIVE_WAIT_MS = 2_500;

/** The live 40-man status map, or null when the cache is cold and the feed is slow or down. */
async function liveStatuses(): Promise<Map<number, PlayerStatus> | null> {
  const inMemory = peekRosterStatuses();
  if (inMemory) return inMemory;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), LIVE_WAIT_MS); });
  try {
    return await Promise.race([getRosterStatuses().then((r) => r.statusByMlbam).catch(() => null), timeout]);
  } finally { if (timer) clearTimeout(timer); }
}

/**
 * Tags for a set of pool ids. Pass `opts.live` to skip the feed (tests, or a caller that already has it);
 * null means "no feed", so the text and affiliate columns decide.
 */
export async function draftPoolTags(db: HostedDb, ids: string[], opts: { live?: Map<number, PlayerStatus> | null } = {}): Promise<Map<string, DraftPoolTag>> {
  const out = new Map<string, DraftPoolTag>();
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return out;
  const live = opts.live !== undefined ? opts.live : await liveStatuses();
  const rows: any[] = [];
  for (let i = 0; i < unique.length; i += 1000) {
    const chunk = unique.slice(i, i + 1000);
    rows.push(...await (db as any).select({ id: players.id, injuryStatus: players.injuryStatus, isProspect: players.isProspect, level: players.level, team: players.team, mlbamId: players.mlbamId })
      .from(players).where(inArray(players.id, chunk)));
  }
  for (const r of rows) {
    const mlbam = r.mlbamId != null && r.mlbamId !== "" ? Number(r.mlbamId) : null;
    const tag = draftTagFor(r, mlbam != null && live ? live.get(mlbam) ?? null : null);
    if (tag.onIl || tag.prospect) out.set(r.id, tag);
  }
  return out;
}

/** The two flags as they ride on a pool row; a player with neither is simply false/false. */
export function poolRowTags(tags: Map<string, DraftPoolTag>, id: string): DraftPoolTag {
  const t = tags.get(id);
  return { onIl: !!t?.onIl, prospect: !!t?.prospect };
}
