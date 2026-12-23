/**
 * The commissioner bar: every page a Commissioner Tools row opens carries one navy bar at its top, with Back to
 * Commissioner Tools, while the commissioner is on the page the row opened. On the Team tab it names the team whose
 * lineup is being set and carries a Team picker; back in the list the row they came from is marked You Were Here for
 * three seconds.
 *
 * Pure: the words, the picker's teams and which team the lineup opens on. The page draws them (CommishBar.tsx) and
 * keeps where the commissioner came from in the browser's history (client commishReturn.ts).
 */
import { possessive } from "../words";

export const COMMISH_BAR_BACK = "Back to Commissioner Tools";
export const YOU_WERE_HERE = "You Were Here";
/** How long the row the commissioner came back to stays marked. */
export const YOU_WERE_HERE_MS = 3000;
export const LINEUP_PICKER_LABEL = "Team";
export const LINEUP_PICKER_HEAD = "Pick a Team to Set Its Lineup";

/** A bar's title: plain words around one bold run. */
export interface BarTitle { before: string; bold: string; after: string }

/** "Setting the Bronx Bombers' Lineup as Commissioner"; a name that starts with The takes no second "the". */
export function lineupBarTitle(team: string): BarTitle {
  const name = team.trim();
  return { before: /^the\s/i.test(name) ? "Setting " : "Setting the ", bold: possessive(name), after: " Lineup as Commissioner" };
}

/** "Schedule, opened from Commissioner Tools": the row's own name. */
export function toolBarTitle(rowLabel: string): BarTitle {
  return { before: "", bold: rowLabel, after: ", opened from Commissioner Tools" };
}

/** A team in the lineup picker: its name and its record as the standings print it. */
export interface PickerTeam { id: string; name: string; record: string | null }

/**
 * The picker's teams, as drawn: in standings order (each row's record beside it), then any team the standings do not
 * list yet, in the league's own order.
 */
export function lineupPickerTeams(franchises: readonly { id: string; name: string }[], standings: readonly { franchiseId: string; record: string | null }[]): PickerTeam[] {
  const byId = new Map(franchises.map((f) => [f.id, f.name]));
  const seen = new Set<string>();
  const out: PickerTeam[] = [];
  for (const r of standings) {
    const name = byId.get(r.franchiseId);
    if (name == null || seen.has(r.franchiseId)) continue;
    seen.add(r.franchiseId);
    out.push({ id: r.franchiseId, name, record: r.record || null });
  }
  for (const f of franchises) if (!seen.has(f.id)) out.push({ id: f.id, name: f.name, record: null });
  return out;
}

/** The team Set a Team's Lineup opens on: the one the link names, else the top of the picker, as drawn. */
export function lineupOpeningTeam(teams: readonly PickerTeam[], linked: string | null | undefined): string | null {
  if (linked && teams.some((t) => t.id === linked)) return linked;
  return teams[0]?.id ?? null;
}
