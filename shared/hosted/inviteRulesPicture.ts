/**
 * The invite page's rules at a glance: the scoring categories, every roster spot and the
 * season pulled out of the invite's rule tables to be drawn, and the rows left over for the list under them. The answers
 * and pictures are inviteRules.ts's own; this only sorts them. Pure.
 */
import type { InviteRuleGraphic, InviteRuleRow, InviteRuleSection } from "./inviteRules";

type Graphic<K extends InviteRuleGraphic["kind"]> = Extract<InviteRuleGraphic, { kind: K }>;
export interface SpotRow { label: string; tone: "hitter" | "pitcher" | "reserve"; spots: string[] }
export interface InviteRulesPicture {
  categories: { row: InviteRuleRow; groups: { label: string; cats: { label: string; lower: boolean }[] }[] } | null;
  /** What each stat is worth, in a points league. */
  points: { row: InviteRuleRow; groups: NonNullable<InviteRuleRow["points"]> } | null;
  spots: { row: InviteRuleRow; total: number; rows: SpotRow[] } | null;
  season: { row: InviteRuleRow; line: Graphic<"calendar"> } | null;
  rest: InviteRuleRow[];
}

export function inviteRulesPicture(sections: readonly InviteRuleSection[]): InviteRulesPicture {
  const out: InviteRulesPicture = { categories: null, points: null, spots: null, season: null, rest: [] };
  for (const row of sections.flatMap((s) => s.rows)) {
    const g = row.graphic;
    if (g?.kind === "categories" && !out.categories) out.categories = { row, groups: g.groups.map((x) => ({ label: x.label, cats: x.cats.map((c) => ({ label: c.label, lower: c.lower })) })) };
    else if (g?.kind === "slots" && !out.spots) out.spots = { row, ...spotRows(g) };
    else if (g?.kind === "calendar" && !out.season) out.season = { row, line: g };
    else if (row.points && !out.points) out.points = { row, groups: row.points };
    else {
      out.rest.push(FULLER.has(row.key) ? { ...row, value: fuller(row) } : row);
      for (const a of row.also ?? []) out.rest.push({ key: a.label, label: a.label, value: a.value, more: "", help: null, graphic: null });
    }
  }
  return out;
}

/** Rows whose one-word answer has room here for the words that finish it: "Daily, each spot locks at its first pitch". */
const FULLER = new Set(["Lineups", "Playoffs"]);
function fuller(row: InviteRuleRow): string {
  const first = row.more.split(/[.;]/)[0].trim();
  return first && row.value.length + first.length <= 60 ? `${row.value}, ${first.charAt(0).toLowerCase()}${first.slice(1)}` : row.value;
}

/** Starters one box each by side; the reserve spots as one box a kind with its count. */
function spotRows(g: Graphic<"slots">): { total: number; rows: SpotRow[] } {
  const all = g.groups.flatMap((x) => x.slots);
  const of = (tone: string) => all.filter((s) => s.tone === tone).map((s) => s.label);
  const counts = new Map<string, number>();
  for (const s of all) if (s.tone !== "hitter" && s.tone !== "pitcher") counts.set(s.label, (counts.get(s.label) ?? 0) + 1);
  const rows: SpotRow[] = [
    { label: "Hitters", tone: "hitter", spots: of("hitter") },
    { label: "Pitchers", tone: "pitcher", spots: of("pitcher") },
    { label: "Reserve", tone: "reserve", spots: Array.from(counts, ([label, n]) => `${label} ${n}`) },
  ];
  return { total: all.length, rows: rows.filter((r) => r.spots.length) };
}
