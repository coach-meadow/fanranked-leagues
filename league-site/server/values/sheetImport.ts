/**
 * Loads the host's spreadsheet of player values (shared/hosted/valueSheet.ts). Apart from sheet.ts, which reads the saved
 * one, because matching names loads the roster import, and that loads the league screens that read values.
 */
import { sql } from "drizzle-orm";
import { db } from "../../../server/db";
import { defaultSheetMatcher, matchSheetPlayers } from "../../../server/hosted/rosterImport";
import { parseValueSheet, rankSheet, type ValueSheetProblem } from "../../../shared/hosted/valueSheet";
import { players } from "../../../shared/models/players";
import { SHEET } from "./sheet";
import { saveValues } from "./store";

export type SheetResult = { saved: number; problems: ValueSheetProblem[] } | { refused: string; problems: ValueSheetProblem[] };

const sentence = (s: string) => `${s[0].toUpperCase()}${s.slice(1)}.`;

/** Saves the rows whose player the site knows, in place of the last sheet, and says what is wrong with the rest. */
export async function importValueSheet(text: string, season: number): Promise<SheetResult> {
  const sheet = parseValueSheet(text);
  if (sheet.refused) return { refused: sheet.refused, problems: [] };

  const byName = await matchSheetPlayers(db, sheet.rows.filter((r) => r.mlbamId == null), await defaultSheetMatcher());
  const named = new Map(byName.map((m) => [m.row.line, m]));
  const known = await db.select({ id: players.id, mlbamId: players.mlbamId }).from(players).where(sql`${players.mlbamId} is not null and ${players.sport} is distinct from 'football'`);
  const mlbamOf = new Map(known.map((p) => [p.id, Number(p.mlbamId)]));
  const mlbamIds = new Set(mlbamOf.values());

  const problems = [...sheet.problems];
  const lineOf = new Map<number, number>();
  const found: { mlbamId: number; rank: number | null; dollars: number | null }[] = [];
  for (const row of sheet.rows) {
    const match = named.get(row.line);
    const mlbamId = row.mlbamId ?? mlbamOf.get(match?.playerId ?? "") ?? null;
    const problem =
      match && !match.playerId ? sentence(match.problem ?? "No player by that name")
        : mlbamId == null ? "This player has no MLB ID, so he cannot carry a value."
          : !mlbamIds.has(mlbamId) ? `No player has the MLB ID ${mlbamId}.`
            : lineOf.has(mlbamId) ? `Already listed on line ${lineOf.get(mlbamId)}.`
              : null;
    if (problem) { problems.push({ line: row.line, player: row.player, problem }); continue; }
    lineOf.set(mlbamId!, row.line);
    found.push({ mlbamId: mlbamId!, rank: row.rank, dollars: row.dollars });
  }
  problems.sort((a, b) => a.line - b.line);
  if (!found.length) return { refused: "None of the players in the sheet could be used, so nothing was saved.", problems };
  await saveValues("sheet", SHEET, { season, players: rankSheet(found), etag: null });
  return { saved: found.length, problems };
}
