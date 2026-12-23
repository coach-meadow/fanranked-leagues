/**
 * League home Activity card, version A: player news, team news and league housekeeping
 * each get their own look. System lines are stored as plain text, so this reads the shape back out of the
 * sentences the server writes (rosterStatus IL notice, commissioner edits, free agent moves, joins, open seats,
 * settings updates). Anything it does not recognize stays a plain line. Pure.
 */

/** `playerId` and `age` (the server fills them when the name matches one player): the hosted phone opens the card and shows the age. */
export type ActivityPlayer = { name: string; mlbTeam?: string | null; pos?: string | null; playerId?: string | null; age?: number | null };
export type ActivityView =
  | { type: "il"; player: ActivityPlayer; team?: string | null; sixty?: boolean }
  | { type: "move"; team: string; byCommissioner: boolean; adds: ActivityPlayer[]; drops: ActivityPlayer[]; note?: string | null }
  | { type: "team"; team: string; rest: string }
  | { type: "league"; text: string }
  | { type: "plain"; text: string };

// Both endings: the line rules.ts ilClearedLine writes, and "before the engine does." on lines posted before Dec 4 2026.
const IL_RE = /^(.+) is off the (60-day )?injured list\. \d+ days? to activate him(?:, or he moves to the bench| before the engine does)\.$/;
const COMMISH_RE = /^The commissioner edited (.+?)(?:, effective ([^:]+))?: (.+?)\.( Finished weeks from that date are re-scored\.)?$/;
const SETTINGS_RE = /^The commissioner updated league settings: (.+?)\.?$/;
const TEAM_RESTS = ["joined the league.", "is now an open seat.", "was removed from the league.", "is open for a new manager."];

/** "added A, dropped B" or "added A and dropped B" or "added A for B" into adds and drops. */
function parseMoves(parts: string) {
  const adds: ActivityPlayer[] = [];
  const drops: ActivityPlayer[] = [];
  const other: string[] = [];
  for (const raw of parts.split(/, | and (?=added |dropped |moved )/)) {
    const p = raw.trim();
    let m: RegExpMatchArray | null;
    if ((m = p.match(/^added (.+) for (.+)$/))) { adds.push({ name: m[1] }); drops.push({ name: m[2] }); }
    else if ((m = p.match(/^added (.+)$/))) adds.push({ name: m[1] });
    else if ((m = p.match(/^dropped (.+)$/))) drops.push({ name: m[1] });
    else other.push(p);
  }
  return { adds, drops, other };
}

/** Longest franchise name the line starts with, so team names with spaces split cleanly. */
function teamPrefix(text: string, teams: string[]): string | null {
  let best: string | null = null;
  for (const t of teams) if (t && text.startsWith(`${t} `) && (!best || t.length > best.length)) best = t;
  return best;
}

export function activityView(kind: string, text: string, teams: string[]): ActivityView {
  if (kind === "audit") return { type: "league", text };
  if (kind !== "system") return { type: "plain", text };
  let m: RegExpMatchArray | null;
  if ((m = text.match(IL_RE))) return { type: "il", player: { name: m[1] }, sixty: !!m[2] };
  if ((m = text.match(SETTINGS_RE))) return { type: "league", text: `Settings updated: ${m[1].split(", ").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(", ")}` };
  if ((m = text.match(COMMISH_RE))) {
    const { adds, drops, other } = parseMoves(m[3]);
    const note = [m[2] ? `Effective ${m[2]}` : null, ...other].filter(Boolean).join(", ") || null;
    return { type: "move", team: m[1], byCommissioner: true, adds, drops, note };
  }
  const team = teamPrefix(text, teams);
  if (team) {
    const rest = text.slice(team.length + 1);
    if (TEAM_RESTS.includes(rest)) return { type: "team", team, rest };
    const fa = rest.match(/^((?:added|dropped) .+?)(?:; the move takes effect (.+))?\.$/);
    if (fa) {
      const { adds, drops, other } = parseMoves(fa[1]);
      if (other.length === 0 && adds.length + drops.length > 0) {
        return { type: "move", team, byCommissioner: false, adds, drops, note: fa[2] ? `Takes effect ${fa[2]}` : null };
      }
    }
  }
  return { type: "plain", text };
}

/**
 * Two lines for one change:
 */
export const AUDIT_TWINS = new Set(["settings_updated", "roster_edit", "salaries_converted", "standings_adjusted", "standings_adjust_undone", "matchup_adjusted", "matchup_adjust_undone", "podium_override", "podium_override_undone", "player_override", "player_override_cleared", "waiver_date_set", "waiver_date_undone", "move_count_adjusted", "move_count_undone"]);

/**
 * How close two identical lines must be to count as one event posted twice. Two IL sweeps at once (two servers
 * during a deploy) posted each "off the injured list" line twice, milliseconds apart, before #3593
 * fixed the writer; those rows are still in league chat, and other sweep lines can still race the same way.
 */
export const REPEAT_WINDOW_MS = 60_000;

/**
 * The feed with exact repeats dropped: a row with the same kind and text as a newer kept row within
 * REPEAT_WINDOW_MS is the same event written twice, so only the newer copy stays. The same line days apart
 * (a player off the IL again) is real news and stays. Expects newest first, as the feed sorts. Pure.
 */
export function dropRepeats<T extends { at: string; kind: string; text: string }>(items: T[]): T[] {
  const lastAt = new Map<string, number>();
  const out: T[] = [];
  for (const it of items) {
    const key = `${it.kind}\u0000${it.text}`;
    const t = Date.parse(it.at);
    const prev = lastAt.get(key);
    if (prev != null && Number.isFinite(t) && Math.abs(prev - t) <= REPEAT_WINDOW_MS) continue;
    lastAt.set(key, t);
    out.push(it);
  }
  return out;
}

/** Every player name a view mentions, for one lookup of MLB team and position. */
export function viewPlayerNames(v: ActivityView): string[] {
  if (v.type === "il") return [v.player.name];
  if (v.type === "move") return [...v.adds, ...v.drops].map((p) => p.name);
  return [];
}

/** The chip a row wears, as the league home's Activity card prints it: IL news and roster moves; null for the rest. */
export function activityBadge(v: ActivityView): string | null {
  if (v.type === "il") return v.sixty ? "Back From 60-Day IL" : "Back From IL";
  if (v.type === "move") return "Roster Move";
  return null;
}
