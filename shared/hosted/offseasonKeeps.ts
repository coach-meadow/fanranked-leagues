/**
 * Kept and Not Kept over the winter, read off two seasons' rosters.
 * Fantrax records neither a team keeping a player into the next season nor the release of one it did not keep, so a
 * player seemed to vanish. The import already stores each season's rosters (hosted_season_history `rosters`); this
 * reads the step from one season to the next. Pure: his recorded rows and the rosters in, the offseason rows out.
 *
 * What a `rosters` snapshot is: the season's closing rosters (the Fantrax import reads the last roster period of a
 * finished season, the Yahoo import the last week or day), dated the season's last day. A season the import read
 * before it ended (the one in progress) holds the rosters of the day it was read instead.
 *
 * The rules, for seasons N and N+1 that are both held (never across a missing season: 2025 to 2027 with no 2026 says
 * nothing):
 *  - He ended N on team T (N's closing rosters). Not on a roster: nothing to keep. His last move of N up to those
 *    rosters must agree (it left him on T): a Yahoo season's rosters are its last week's, and a drop after them, or a
 *    pickup they missed, leaves them unsure: nothing.
 *  - A pick of his in N+1's draft (Drafted, or a Kept the draft marks) already says how N+1 began: nothing inferred,
 *    so an inferred Kept never sits beside a real one.
 *  - N+1's moves must have been read (its moves list stored and not cut short); otherwise "no move" means nothing.
 *  - Before N+1's draft: a trade that moves him from the team holding him moves the holder (Ruiz went from Iowa
 *    Cornballers to No Shift, Sherlock on Jan 3 2023, before the 2023 draft, so No Shift kept him). A pickup from the
 *    pool means the holder let him go at renewal: Not Kept, with no day ("Offseason"). A drop before the draft is the
 *    keeper cut and is on the card already: nothing.
 *  - His first move after N+1's draft: a trade or a drop by the holder means the holder kept him (Kept); a pickup from
 *    the pool means nobody did (Not Kept). Anything else (a commissioner move, a team that is not the holder): nothing.
 *  - No move at all: N+1's rosters say it, when they were read after N+1's draft. On the holder: Kept. On no roster:
 *    Not Kept. On another team with no recorded trade: nothing (never a trade made up).
 *  - The same team across seasons is the import's team link (franchiseId); with no link on one side, the host's team
 *    key. A name alone never matches.
 *  - He sat on two teams' rosters at once (a league with copies of each player): nothing.
 *
 * The day: N+1's draft day, where the import read it (a keeper is set by the draft); else no day, and the row reads
 * "Offseason" at the start of N+1 (the bottom of its season on the card, under its first dated move).
 */
import { fmtIsoMonthDay } from "./etTime";
import { isTeamName, MOVE_TYPE_LABEL, type PlayerMoveRow } from "./playerMoves";

/** The word in the date column for an offseason row with no day. */
export const OFFSEASON = "Offseason";

/** A team on a season's rosters: the host's key, the import's link to the team today, and its name that season. */
export interface SnapshotTeam { key: string; franchiseId: string | null; name: string }

/** One season's rosters, as much of them as the inference needs: every team, and the ones he was on. */
export interface SeasonRoster {
  season: number;
  /** The day the rosters stand as of (YYYY-MM-DD): the season's last day for closing rosters, else the day read. */
  asOf: string | null;
  /** The season's closing rosters (read once it was over). */
  closing: boolean;
  teams: readonly SnapshotTeam[];
  /** The keys of the teams he was on; none when he was on no roster. */
  his: readonly string[];
}

export interface OffseasonInput {
  /** His recorded rows, every season (drafts, keepers and moves). */
  rows: readonly PlayerMoveRow[];
  /** The seasons whose rosters are held. */
  rosters: readonly SeasonRoster[];
  /** A season's draft day (YYYY-MM-DD) where it is known. */
  draftDays: ReadonlyMap<number, string>;
  /** The seasons whose moves were read in full. */
  movesRead: ReadonlySet<number>;
}

/** The same team in two seasons: the import's link when both have one, else the host's team key. Never the name. */
export function sameTeam(a: SnapshotTeam, b: SnapshotTeam): boolean {
  if (a.franchiseId && b.franchiseId) return a.franchiseId === b.franchiseId;
  return a.key === b.key;
}

const MOVE_TYPES = new Set(["claim", "add", "drop", "trade", "commish"]);
const isPickup = (r: PlayerMoveRow) => r.type === "add" || r.type === "claim";

function offseasonRow(type: "keeper" | "notkept", season: number, team: string, date: string | null): PlayerMoveRow {
  return {
    key: `off:${season}:${type}`, season, date, type, dateText: date ? fmtIsoMonthDay(date) : OFFSEASON, move: MOVE_TYPE_LABEL[type],
    from: type === "notkept" ? team : null, to: type === "keeper" ? team : null, price: null, detail: null, inferred: true,
  };
}

/** The offseason row from season `before` into season `after` (before.season + 1), or null when the rosters and the
 *  moves do not say. */
function stepRow(before: SeasonRoster, after: SeasonRoster, input: OffseasonInput): PlayerMoveRow | null {
  const season = after.season;
  if (!before.closing || before.his.length !== 1 || after.his.length > 1) return null;
  const start = before.teams.find((t) => t.key === before.his[0]);
  if (!start || !input.movesRead.has(season)) return null;
  if (input.rows.some((r) => r.season === season && (r.type === "draft" || r.type === "keeper"))) return null;
  // N's rosters and its moves must agree: his last move of N up to its rosters left him on that team. A drop after
  // a Yahoo season's last week was read, or a pickup the rosters missed, leaves the rosters unsure.
  const lastOfN = input.rows
    .filter((r) => MOVE_TYPES.has(r.type) && r.season === before.season && r.date != null && (before.asOf == null || r.date <= before.asOf))
    .sort((a, b) => a.date!.localeCompare(b.date!)).at(-1);
  if (lastOfN && (lastOfN.type === "drop" || (isTeamName(lastOfN.to) && lastOfN.to !== start.name))) return null;

  // His moves between the two rosters: N's after its closing rosters were set, and every one of N+1's. One with no day
  // cannot be placed against the draft.
  const between = input.rows.filter((r) => MOVE_TYPES.has(r.type) && (r.season === season || (r.season === before.season && r.date != null && before.asOf != null && r.date > before.asOf)));
  if (between.some((r) => r.date == null)) return null;
  between.sort((a, b) => a.date!.localeCompare(b.date!));

  const rosterOf = (s: number) => (s === before.season ? before : s === season ? after : null);
  let holder = { season: before.season, team: start };
  // The holder's name in a season (the move rows name teams as they were called then).
  const nameIn = (s: number): string | null => (holder.season === s ? holder.team.name : rosterOf(s)?.teams.find((t) => sameTeam(t, holder.team))?.name ?? null);
  const holderName = () => nameIn(season) ?? holder.team.name;
  const draftDay = input.draftDays.get(season) ?? null;

  const pre = draftDay ? between.filter((r) => r.date! < draftDay) : [];
  for (const m of pre) {
    if (m.type === "trade" && m.from != null && m.from === nameIn(m.season)) {
      const to = m.to ? rosterOf(m.season)?.teams.find((t) => t.name === m.to) ?? null : null;
      if (!to) return null;
      holder = { season: m.season, team: to };
      continue;
    }
    // A pickup before the draft: the holder let him go at renewal, the day of it unknown.
    if (isPickup(m) && m.season === season) return offseasonRow("notkept", season, holderName(), null);
    return null;
  }

  const post = draftDay ? between.filter((r) => r.date! >= draftDay) : between;
  const first = post[0];
  if (first) {
    if (isPickup(first)) return first.season === season ? offseasonRow("notkept", season, holderName(), draftDay) : null;
    // With no draft day a drop may be the keeper cut, and a trade may come before the keepers were set.
    if (!draftDay) return null;
    if ((first.type === "trade" || first.type === "drop") && first.from != null && first.from === nameIn(first.season)) return offseasonRow("keeper", season, holderName(), draftDay);
    return null;
  }

  // No move: N+1's rosters say it, once they were read after its draft (before it, a renewed league still holds every
  // player its teams have not cut yet).
  if (!after.closing && !(draftDay && after.asOf && after.asOf >= draftDay)) return null;
  if (!after.his.length) return offseasonRow("notkept", season, holderName(), draftDay);
  const end = after.teams.find((t) => t.key === after.his[0]);
  return end && sameTeam(end, holder.team) ? offseasonRow("keeper", season, holderName(), draftDay) : null;
}

/** His Kept and Not Kept rows between every two held seasons in a row. */
export function offseasonRows(input: OffseasonInput): PlayerMoveRow[] {
  const bySeason = new Map(input.rosters.map((r) => [r.season, r]));
  const out: PlayerMoveRow[] = [];
  for (const before of input.rosters) {
    const after = bySeason.get(before.season + 1);
    if (!after) continue;
    const row = stepRow(before, after, input);
    if (row) out.push(row);
  }
  // A real Kept (a keeper pick the draft marks) is never doubled. stepRow already passes on a season with one; this
  // holds it for any caller that adds rows after.
  return out.filter((r) => !(r.type === "keeper" && input.rows.some((x) => x.type === "keeper" && !x.inferred && x.season === r.season)));
}
