/**
 * Loads the host's spreadsheets: player values (shared/hosted/valueSheet.ts) and projected stats
 * (shared/hosted/projectionSheet.ts). Apart from sheet.ts and projections.ts, which read the saved ones, because matching
 * names loads the roster import, and that loads the league screens that read them.
 */
import { sql } from "drizzle-orm";
import { db } from "../../../server/db";
import { defaultSheetMatcher, matchSheetPlayers } from "../../../server/hosted/rosterImport";
import { parseProjectionSheet, type ProjectionSide } from "../../../shared/hosted/projectionSheet";
import { parseValueSheet, rankSheet, type SheetWho, type ValueSheetProblem } from "../../../shared/hosted/valueSheet";
import { players } from "../../../shared/models/players";
import { saveProjections } from "./projections";
import { SHEET } from "./sheet";
import { saveValues } from "./store";

export type SheetResult = { saved: number; problems: ValueSheetProblem[] } | { refused: string; problems: ValueSheetProblem[] };

const sentence = (s: string) => `${s[0].toUpperCase()}${s.slice(1).replace(/\.$/, "")}.`;
const NONE_USED = "None of the players in the sheet could be used, so nothing was saved.";

/** The rows whose player the site knows, each with his MLB id, and what is wrong with the rest. */
async function findPlayers<T extends SheetWho>(sheet: { rows: readonly T[]; problems: readonly ValueSheetProblem[] }): Promise<{ found: { mlbamId: number; row: T }[]; problems: ValueSheetProblem[] }> {
  const byName = await matchSheetPlayers(db, sheet.rows.filter((r) => r.mlbamId == null), await defaultSheetMatcher());
  const named = new Map(byName.map((m) => [m.row.line, m]));
  const known = await db.select({ id: players.id, mlbamId: players.mlbamId }).from(players).where(sql`${players.mlbamId} is not null and ${players.sport} is distinct from 'football'`);
  const mlbamOf = new Map(known.map((p) => [p.id, Number(p.mlbamId)]));
  const mlbamIds = new Set(mlbamOf.values());

  const problems = [...sheet.problems];
  const lineOf = new Map<number, number>();
  const found: { mlbamId: number; row: T }[] = [];
  for (const row of sheet.rows) {
    const match = named.get(row.line);
    const mlbamId = row.mlbamId ?? mlbamOf.get(match?.playerId ?? "") ?? null;
    const problem =
      match && !match.playerId ? sentence(match.problem ?? "No player by that name")
        : mlbamId == null ? "This player has no MLB ID, so the row cannot be used."
          : !mlbamIds.has(mlbamId) ? `No player has the MLB ID ${mlbamId}.`
            : lineOf.has(mlbamId) ? `Already listed on line ${lineOf.get(mlbamId)}.`
              : null;
    if (problem) { problems.push({ line: row.line, player: row.player, problem }); continue; }
    lineOf.set(mlbamId!, row.line);
    found.push({ mlbamId: mlbamId!, row });
  }
  return { found, problems: problems.sort((a, b) => a.line - b.line) };
}

/** Saves the players' values in place of the last sheet. */
export async function importValueSheet(text: string, season: number): Promise<SheetResult> {
  const sheet = parseValueSheet(text);
  if (sheet.refused) return { refused: sheet.refused, problems: [] };
  const { found, problems } = await findPlayers(sheet);
  if (!found.length) return { refused: NONE_USED, problems };
  const values = found.map(({ mlbamId, row }) => ({ mlbamId, rank: row.rank, dollars: row.dollars }));
  await saveValues("sheet", SHEET, { season, players: rankSheet(values), etag: null });
  return { saved: found.length, problems };
}

/** Saves one side's projected stats in place of that side's last sheet. The sheet's own columns say which side it is. */
export async function importProjectionSheet(text: string, season: number): Promise<SheetResult & { side?: ProjectionSide }> {
  const sheet = parseProjectionSheet(text);
  if ("refused" in sheet) return { refused: sheet.refused, problems: [] };
  const { found, problems } = await findPlayers(sheet);
  if (!found.length) return { refused: NONE_USED, problems };
  await saveProjections(sheet.side, season, found.map(({ mlbamId, row }) => ({ mlbamId, stats: row.stats })));
  return { side: sheet.side, saved: found.length, problems };
}
