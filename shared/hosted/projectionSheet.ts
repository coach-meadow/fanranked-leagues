/**
 * The spreadsheet a host gives projected stats in: a season's hitters or its pitchers, one player a row, with the stat
 * headers projection sites export (AB, H, HR ... or IP, ERA, SO ...). Pure: reads the rows into value line fields
 * (shared/hosted/ledgerLines.ts) and says which are unusable.
 */
import { sheetNumber } from "./rosterImport";
import { readPlayerSheet, type SheetWho, type ValueSheetProblem } from "./valueSheet";

export type ProjectionSide = "hitters" | "pitchers";

/** Each value line field and the headers it is read from, as headerKey writes them. */
const COLUMNS: Record<ProjectionSide, Record<string, readonly string[]>> = {
  hitters: {
    games: ["g", "gp", "games"], pa: ["pa", "plate appearances"], ab: ["ab", "at bats"], hits: ["h", "hits"], doubles: ["2b", "doubles"], triples: ["3b", "triples"],
    hr: ["hr", "home runs"], runs: ["r", "runs"], rbi: ["rbi", "rbis"], bb: ["bb", "walks"], ibb: ["ibb"], so: ["so", "k", "strikeouts"],
    hbp: ["hbp", "hit by pitch"], sf: ["sf", "sac flies"], sb: ["sb", "stolen bases"], cs: ["cs", "caught stealing"], gidp: ["gdp", "gidp"], avg: ["avg", "ba", "batting average"],
  },
  pitchers: {
    games: ["g", "gp", "games"], gs: ["gs", "games started"], ip: ["ip", "innings", "innings pitched"], wins: ["w", "wins"], losses: ["l", "losses"],
    saves: ["sv", "s", "saves"], holds: ["hld", "hd", "holds"], bs: ["bs", "blown saves"], qs: ["qs", "quality starts"], tbf: ["tbf", "bf", "batters faced"],
    h: ["h", "ha", "hits"], r: ["r", "runs"], er: ["er", "earned runs"], hra: ["hr", "hra", "home runs"], bb: ["bb", "walks"], ibb: ["ibb"],
    hbp: ["hbp", "hb", "hit batters"], so: ["so", "k", "strikeouts"], era: ["era"], whip: ["whip"],
  },
};

export type ProjectedStats = Record<string, number>;
export type ProjectionRow = SheetWho & { stats: ProjectedStats };
export type ParsedProjectionSheet = { side: ProjectionSide; rows: ProjectionRow[]; problems: ValueSheetProblem[] } | { refused: string };

/** The parts the sheet left out that follow from the ones it gave. */
function completed(side: ProjectionSide, given: ProjectedStats): ProjectedStats {
  const s = { ...given };
  if (side === "hitters") {
    const others = s.bb === undefined ? null : s.bb + (s.hbp ?? 0) + (s.sf ?? 0);
    if (s.ab === undefined && s.pa !== undefined && others !== null) s.ab = s.pa - others;
    if (s.pa === undefined && s.ab !== undefined && others !== null) s.pa = s.ab + others;
    if (s.hits === undefined && s.avg !== undefined && s.ab !== undefined) s.hits = s.avg * s.ab;
  } else {
    if (s.era === undefined && s.er !== undefined && s.ip > 0) s.era = (s.er * 9) / s.ip;
    if (s.games !== undefined) s.gp = s.games;
  }
  return s;
}

const NEEDS: Record<ProjectionSide, (s: ProjectedStats) => string | null> = {
  hitters: (s) => (s.ab === undefined ? "No at-bats." : s.hits === undefined ? "No hits or average." : null),
  pitchers: (s) => (s.ip === undefined ? "No innings." : s.era === undefined && s.ip > 0 ? "No ERA or earned runs." : null),
};

export function parseProjectionSheet(text: string): ParsedProjectionSheet {
  const sheet = readPlayerSheet(text);
  if (typeof sheet === "string") return { refused: sheet };
  const has = (side: ProjectionSide, ...fields: string[]) => fields.some((f) => sheet.columnOf(COLUMNS[side][f]) >= 0);
  const pitching = has("pitchers", "ip"), hitting = has("hitters", "ab", "pa");
  if (pitching && hitting) return { refused: "Put hitters and pitchers in separate files." };
  if (!pitching && !hitting) return { refused: "Name a column AB for hitters, or IP for pitchers." };
  const side: ProjectionSide = pitching ? "pitchers" : "hitters";
  const columns = Object.entries(COLUMNS[side]).map(([field, words]) => ({ field, at: sheet.columnOf(words) })).filter((c) => c.at >= 0);

  const rows: ProjectionRow[] = [];
  const problems = [...sheet.problems];
  for (const { who, cell } of sheet.rows) {
    const given: ProjectedStats = {};
    let problem: string | null = null;
    for (const { field, at } of columns) {
      const written = cell(at), value = sheetNumber(written);
      if (value !== null && value >= 0) given[field] = value;
      else if (written) problem ??= `"${written}" is not a stat.`;
    }
    const stats = completed(side, given);
    problem ??= NEEDS[side](stats);
    if (problem) problems.push({ line: who.line, player: who.player, problem });
    // A pitcher named without a position is told from a hitter of the same name.
    else rows.push({ ...who, positions: who.positions ?? (side === "pitchers" ? ["P"] : null), stats });
  }
  return { side, rows, problems: problems.sort((a, b) => a.line - b.line) };
}
