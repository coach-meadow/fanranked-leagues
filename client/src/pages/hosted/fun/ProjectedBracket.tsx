/**
 * The playoff bracket before the playoffs start: today's standings as the seeds, or the places alone while no game
 * counts. The Rules tab's Playoffs card and the League and Matchups tabs' bracket draw it.
 */
import { useQuery } from "@tanstack/react-query";
import { projectedRounds } from "@shared/hosted/bracketTree";
import { ordinal } from "@shared/hosted/ordinal";
import { resolveDivisions, seedOrder, standingsStarted } from "@shared/hosted/standings";
import { fmtRecord } from "./AppShell";
import { BracketTree, type BracketChampion, type BracketTeamLook } from "./BracketTree";

export type BracketSeeds = ReturnType<typeof useSeeds>;

/** The bracket the league would play if it began today: today's standings as seeds, or the set seeds once it has begun. */
export function useSeeds(league: any, on: boolean, begun: boolean): { seeded: string[]; record: Map<string, string>; /** False before any game counts: the places are drawn with no team in them. */ held: boolean; line: string } {
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${league.id}/standings`], enabled: on, retry: false });
  const p = league.settings?.playoffs ?? {};
  const teams = Number(p.teams) || 0;
  const rows: any[] = q.data?.kind === "h2h" ? q.data.standings ?? [] : [];
  const set: Record<string, number> = p.seeds ?? {};
  const record = new Map(rows.map((r) => [r.franchiseId, fmtRecord(r)]));
  if (begun && Object.keys(set).length >= 2) return { seeded: Object.keys(set).sort((a, b) => set[a] - set[b]), record, held: true, line: "Seeds are set" };
  const order = standingsStarted(rows) ? seedOrder(rows.map((r) => r.franchiseId), resolveDivisions(league.settings), !!p.divisionWinnersFirst).slice(0, teams) : [];
  if (order.length === teams && teams > 0) return { seeded: order, record, held: true, line: "Seeds as of today" };
  return { seeded: Array.from({ length: teams }, (_, i) => String(i + 1)), record, held: false, line: "" };
}

export function ProjectedBracket({ league, seeds: { seeded, held }, startsOn, fname, team, me, stacked, champion }: { league: any; seeds: BracketSeeds; startsOn: string; fname: (id: string) => string; team?: BracketTeamLook; me: string | null; stacked: boolean; champion?: BracketChampion }) {
  const p = league.settings?.playoffs ?? {};
  const place = (n: number) => (p.divisionWinnersFirst ? `${ordinal(n)} seed` : n === 1 ? "Best record" : `${ordinal(n)}-best record`);
  return <BracketTree {...projectedRounds(seeded, p, startsOn)} config={p} fname={(id) => (held ? fname(id) : place(Number(id)))} team={(id) => (held ? team?.(id) ?? { record: null } : { record: null, plain: true })} me={me} stacked={stacked} champion={champion} />;
}
