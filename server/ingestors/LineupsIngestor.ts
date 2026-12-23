/**
 * Hitter streamer L1 — daily starting-lineup ingest.
 *
 * statsapi `schedule?hydrate=lineups,probablePitcher` returns each game's
 * starting nine (array index = batting slot) once lineups post (~1-4h before
 * first pitch) AND for completed past games — the only public batting-order
 * history, since game logs don't carry the slot. One call covers a whole
 * date, so a 30-day backfill is 1 request (date-range call).
 *
 * Upserts into mlb_lineups keyed (game_pk, team_id, mlbam_id); re-running a
 * date refreshes slots (late scratches overwrite). `opp_sp_hand` freezes the
 * opposing starter's throwing hand at snapshot time so start-rate-vs-hand
 * queries never need a second join.
 */
import { db } from "../db";
import { sql } from "drizzle-orm";
import { loadHandedness } from "../jobs/ingestHandedness";
import { fetchWithTimeout } from "../lib/http";

export interface LineupRow {
  gamePk: number; gameDate: string; teamId: number; oppTeamId: number | null;
  mlbamId: number; slot: number; oppSpHand: "L" | "R" | null;
}

/** One parameterized multi-row mlb_lineups upsert for a chunk of lineup rows.
 *  Exported so a unit test can pin the column ↔ bound-parameter order and the
 *  NULL mapping for opp_team_id / opp_sp_hand without a database. */
export function lineupsUpsertSql(rows: LineupRow[]) {
  const values = rows.map(
    (r) => sql`(${r.gamePk}, ${r.gameDate}, ${r.teamId}, ${r.oppTeamId ?? null}, ${r.mlbamId}, ${r.slot}, ${r.oppSpHand ?? null})`,
  );
  return sql`
      insert into mlb_lineups (game_pk, game_date, team_id, opp_team_id, mlbam_id, slot, opp_sp_hand)
      values ${sql.join(values, sql`, `)}
      on conflict (game_pk, team_id, mlbam_id) do update
        set slot = excluded.slot, opp_sp_hand = coalesce(excluded.opp_sp_hand, mlb_lineups.opp_sp_hand),
            updated_at = now()`;
}

/**
 * Fetch every posted starting lineup in [fromIso, toIso] and upsert.
 * Returns rows written. Games whose lineups aren't posted yet are simply
 * absent from the response — never treated as an error.
 */
export async function syncLineups(fromIso: string, toIso: string): Promise<number> {
  const hands = await loadHandedness();
  const url =
    `https://statsapi.mlb.com/api/v1/schedule?sportId=1&startDate=${fromIso}&endDate=${toIso}` +
    `&hydrate=lineups,probablePitcher` +
    `&fields=dates,date,games,gamePk,officialDate,gameType,teams,home,away,team,id,probablePitcher,lineups,homePlayers,awayPlayers`;
  const res = await fetchWithTimeout(url, { timeoutMs: 45_000 });
  if (!res.ok) throw new Error(`schedule lineups: HTTP ${res.status}`);
  const json: any = await res.json();

  const rows: LineupRow[] = [];
  for (const d of json.dates ?? []) {
    for (const g of d.games ?? []) {
      // Regular season and postseason (F/D/L/W): the October One and Done swaps alternates off these lineups.
      if (g.gameType === "S" || g.gameType === "E" || g.gameType === "A") continue;
      const date = g.officialDate ?? d.date;
      const homeId = g.teams?.home?.team?.id, awayId = g.teams?.away?.team?.id;
      if (!homeId || !awayId) continue;
      for (const side of ["home", "away"] as const) {
        const players: any[] = g.lineups?.[side === "home" ? "homePlayers" : "awayPlayers"] ?? [];
        if (players.length < 8) continue; // partial/absent lineup — skip
        const teamId = side === "home" ? homeId : awayId;
        const oppTeamId = side === "home" ? awayId : homeId;
        const oppSp = g.teams?.[side === "home" ? "away" : "home"]?.probablePitcher?.id;
        const oppSpHand = oppSp ? hands[String(oppSp)]?.t ?? null : null;
        players.forEach((p: any, i: number) => {
          if (!p?.id || i > 9) return;
          rows.push({ gamePk: Number(g.gamePk), gameDate: date, teamId, oppTeamId, mlbamId: Number(p.id), slot: i + 1, oppSpHand });
        });
      }
    }
  }
  if (!rows.length) return 0;

  // statsapi occasionally lists a player twice in one lineup (e.g. a
  // suspended-game re-post) — dedupe on the conflict key or the multi-row
  // upsert dies with "cannot affect row a second time"
  const seen = new Set<string>();
  const deduped = rows.filter((r) => {
    const k = `${r.gamePk}|${r.teamId}|${r.mlbamId}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  rows.length = 0;
  rows.push(...deduped);

  // chunked multi-row upsert (a month of lineups is ~7k rows)
  const CHUNK = 500;
  for (let i = 0; i < rows.length; i += CHUNK) {
    await db.execute(lineupsUpsertSql(rows.slice(i, i + CHUNK)));
  }
  return rows.length;
}

/** Convenience: last `lookbackDays` days through tomorrow (confirmed slates). */
export async function syncRecentLineups(lookbackDays = 30): Promise<number> {
  const today = new Date();
  const from = new Date(today.getTime() - lookbackDays * 86_400_000).toISOString().slice(0, 10);
  const to = new Date(today.getTime() + 86_400_000).toISOString().slice(0, 10);
  return syncLineups(from, to);
}
