/**
 * The spreadsheet a host gives player values in: one player a row, by name or MLB id, with a rank, dollars or both.
 * Pure: reads the rows and says which are unusable. Finding the players is server/hosted/rosterImport.ts's.
 */
import { parseCsv } from "../csv";
import { detectImportColumns, headerKey, importPositionsOf, sheetNumber } from "./rosterImport";

const ID_WORDS = ["mlb id", "mlbid", "mlbam id", "mlbamid", "mlbam"];
const RANK_WORDS = ["rank", "rk", "overall", "overall rank", "ovr"];
const DOLLAR_WORDS = ["dollars", "$", "value", "$ value", "dollar value", "auction value", "auction $", "price", "salary", "cost"];
export const MAX_SHEET_ROWS = 5_000;

export interface ValueSheetRow {
  /** 1-based line in the sheet (the header is line 1). */
  line: number;
  /** The name, or the MLB id where the sheet has no name: what a report calls the row. */
  player: string;
  mlbamId: number | null;
  mlbTeam: string | null;
  positions: string[] | null;
  rank: number | null;
  dollars: number | null;
}
export interface ValueSheetProblem { line: number; player: string; problem: string }
export interface ParsedValueSheet {
  rows: ValueSheetRow[];
  problems: ValueSheetProblem[];
  /** Why the sheet cannot be read at all, or null. */
  refused: string | null;
}

/** Who a row is about, however the sheet says it. */
export type SheetWho = Omit<ValueSheetRow, "rank" | "dollars">;
export interface PlayerSheet {
  /** Where the first of these headers is, or -1. */
  columnOf: (words: readonly string[]) => number;
  /** Every row that names a player, with its cells by column (blank for -1). */
  rows: { who: SheetWho; cell: (index: number) => string }[];
  problems: ValueSheetProblem[];
}

/** A sheet with one player a row, named by a Player or MLB ID column. Answers why it cannot be read as text. */
export function readPlayerSheet(text: string): PlayerSheet | string {
  const table = parseCsv(text);
  if (table.length < 2) return "The sheet needs a header row and one player per line.";
  if (table.length - 1 > MAX_SHEET_ROWS) return `The sheet has ${table.length - 1} players. The most it can hold is ${MAX_SHEET_ROWS}.`;
  const keys = table[0].map(headerKey);
  const columnOf = (words: readonly string[]) => keys.findIndex((k) => words.includes(k));
  const named = detectImportColumns(table[0]);
  const at = {
    id: columnOf(ID_WORDS), name: named.player ?? -1, positions: named.positions ?? -1,
    // There are no fantasy teams in this sheet, so a bare "Team" is his club.
    club: named.mlbTeam ?? named.team ?? -1,
  };
  if (at.name < 0 && at.id < 0) return "Name a column Player, or MLB ID.";

  const sheet: PlayerSheet = { columnOf, rows: [], problems: [] };
  table.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const cell = (index: number) => (index < 0 ? "" : (cells[index] ?? "").trim());
    const idText = cell(at.id), player = cell(at.name) || idText;
    const problem = !player ? "No player." : idText && !/^[1-9]\d{0,8}$/.test(idText) ? `"${idText}" is not an MLB id.` : null;
    if (problem) sheet.problems.push({ line, player, problem });
    else sheet.rows.push({ who: { line, player, mlbamId: idText ? Number(idText) : null, mlbTeam: cell(at.club).toUpperCase() || null, positions: importPositionsOf(cell(at.positions)) }, cell });
  });
  return sheet;
}

export function parseValueSheet(text: string): ParsedValueSheet {
  const refuse = (refused: string): ParsedValueSheet => ({ rows: [], problems: [], refused });
  const sheet = readPlayerSheet(text);
  if (typeof sheet === "string") return refuse(sheet);
  const at = { rank: sheet.columnOf(RANK_WORDS), dollars: sheet.columnOf(DOLLAR_WORDS) };
  if (at.rank < 0 && at.dollars < 0) return refuse("Name a column Rank, or Dollars.");

  const rows: ValueSheetRow[] = [];
  const problems = [...sheet.problems];
  for (const { who, cell } of sheet.rows) {
    const rankText = cell(at.rank), dollarsText = cell(at.dollars);
    const rank = sheetNumber(rankText), dollars = sheetNumber(dollarsText);
    const problem =
      rankText && (rank == null || rank <= 0) ? `Rank "${rankText}" is not a number above 0.`
        : dollarsText && dollars == null ? `Dollars "${dollarsText}" is not a number.`
          : rank == null && dollars == null ? "No rank or dollars."
            : null;
    if (problem) problems.push({ line: who.line, player: who.player, problem });
    else rows.push({ ...who, rank, dollars });
  }
  return { rows, problems: problems.sort((a, b) => a.line - b.line), refused: null };
}

/** The players in order and numbered from 1: by the sheet's rank, then by dollars, then as the sheet lists them. */
export function rankSheet<T extends { rank: number | null; dollars: number | null }>(players: readonly T[]): (T & { rank: number })[] {
  return [...players]
    // Two blanks subtract to NaN, which falls through to the next test, and at the end to "leave them as listed".
    .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || (b.dollars ?? -Infinity) - (a.dollars ?? -Infinity) || 0)
    .map((p, i) => ({ ...p, rank: i + 1 }));
}
