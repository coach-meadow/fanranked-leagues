/** The phone's Power Rankings and Lineup Grades screens: one team table, its number columns one width. */
import { useQuery } from "@tanstack/react-query";
import { LINEUP_GRADES_PENDING, lineupGradeColumns, lineupGradesNote } from "@shared/hosted/lineupGrade";
import { ordinal } from "@shared/hosted/ordinal";
import { fmtMove, fmtPts, Loading, LoadError } from "../AppShell";
import { Card, CardHead } from "../DesktopShell";
import { useLineupGrades } from "../LineupGrade";
import { formText } from "../PowerPanel";
import { CardRowsSkeleton } from "../Skeletons";
import { PhoneTeamTable } from "./PhoneTeamTable";

type Logo = (id: string) => string | null;

export function PhonePower({ leagueId, myFranchiseId, logoOf, onTeam }: { leagueId: string; myFranchiseId: string | null; logoOf: Logo; onTeam: (id: string) => void }) {
  const { data, isLoading, error, refetch } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/power`], staleTime: 5 * 60_000 });
  const move = (m: number | null) => (m == null ? null : <span className={`block text-[12px] font-semibold leading-tight ${m > 0 ? "text-primary" : m < 0 ? "text-destructive" : "text-muted-foreground"}`}>{m === 0 ? "=" : fmtMove(m)}</span>);
  return (
    <Card>
      <CardHead title="Power Rankings" info={data ? <><span>Place is the team's spot in the standings. The arrow is how far its power rank sits above or below it.</span><span>{data.basis}</span></> : undefined} />
      {isLoading ? <Loading pad="px-0" /> : error ? <LoadError pad="px-0" error={error} retry={() => refetch()} /> : (
        <PhoneTeamTable width={54} cols={["Power", "Last 3", "Place"]} onTeam={onTeam} rows={(data?.teams ?? []).map((t: any) => ({
          id: t.franchiseId, name: t.name, logo: logoOf(t.franchiseId), mine: t.franchiseId === myFranchiseId, place: t.projected,
          cells: [<b className="font-bold">{Number(t.power).toFixed(1)}</b>, formText(String(t.form ?? "")), <>{t.place != null ? ordinal(t.place) : "-"}{move(t.move ?? null)}</>],
        }))} />
      )}
    </Card>
  );
}

export function PhoneGrades({ leagueId, myFranchiseId, fname, logoOf, onTeam }: { leagueId: string; myFranchiseId: string; fname: (id: string) => string; logoOf: Logo; onTeam: (id: string) => void }) {
  const { data, isLoading } = useLineupGrades(leagueId, myFranchiseId);
  if (!isLoading && !data?.applies) return null;
  const rows: any[] = [...(data?.rows ?? [])].sort((a, b) => a.rank - b.rank);
  const graded = rows.some((r) => r.efficiency != null);
  const points = data?.kind === "points";
  const columns = lineupGradeColumns(data?.kind ?? "categories", !!data?.costs);
  return (
    <Card>
      <CardHead title="Lineup Grades" info={graded ? lineupGradesNote(data.kind, !!data.costs) : undefined} right={<span className="text-[12px] text-muted-foreground">Season to Date</span>} />
      {isLoading ? <CardRowsSkeleton pad="px-0" rows={10} rowH={46} label="Loading the lineup grades." />
        : !graded ? <p className="py-3 text-[13px] text-muted-foreground">{LINEUP_GRADES_PENDING}</p>
        : <PhoneTeamTable width={58} onTeam={onTeam}
            cols={["Grade", ...(columns.cost ? [columns.cost.short] : []), ...(columns.flipped ? ["Weeks Flipped"] : [])]}
            rows={rows.map((r) => ({
              id: r.franchiseId, name: fname(r.franchiseId), logo: logoOf(r.franchiseId), mine: r.franchiseId === myFranchiseId, place: r.efficiency == null ? "-" : r.rank,
              cells: [<b className="font-bold">{r.efficiency == null ? "-" : `${Math.round(r.efficiency)}%`}</b>, ...(columns.cost ? [points ? fmtPts(r.benchPoints ?? 0) : r.catsLost ?? "-"] : []), ...(columns.flipped ? [r.flipped ?? "-"] : [])],
            }))} />}
    </Card>
  );
}
