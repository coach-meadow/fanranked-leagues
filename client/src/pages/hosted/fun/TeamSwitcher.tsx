/**
 * Multiple teams per manager (Fantrax Premium parity, Sep 26 2026): a strip at
 * the top of the league for a manager who runs more than one team here. The
 * choice is remembered per league (lib/actingTeam.ts) and rides on every
 * league request, so My Team, lineups, claims and the trade builder follow it.
 */
import { useQueryClient } from "@tanstack/react-query";
import { setActingTeam } from "@/lib/actingTeam";
import { invalidateLeague } from "./leagueKeys";

export function TeamSwitcher({ meta, urlId, desktop }: { meta: any; urlId: string; desktop: boolean }) {
  const qc = useQueryClient();
  const mine: string[] = Array.isArray(meta.myFranchiseIds) ? meta.myFranchiseIds : [];
  if (mine.length < 2) return null;
  const franchises: { id: string; name: string }[] = meta.franchises ?? [];
  const teams = mine.map((id) => franchises.find((f) => f.id === id)).filter(Boolean) as { id: string; name: string }[];
  const ids = [urlId, meta.league.id, String(meta.league.number ?? "")].filter(Boolean);
  const current = meta.myFranchiseId ?? teams[0]?.id ?? "";
  const pick = (fid: string) => {
    setActingTeam(ids, fid);
    invalidateLeague(qc, meta.league.id);
    qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === "string" && ids.some((x) => (q.queryKey[0] as string).includes(`/api/hosted/leagues/${x}`)) });
  };
  return (
    <div className={`flex items-center gap-3 border-b border-border bg-card px-4 text-[13px] ${desktop ? "h-11 justify-center" : "min-h-[44px] flex-wrap py-1.5"}`}>
      <label className="flex min-w-0 items-center gap-1.5">
        <span className="whitespace-nowrap text-muted-foreground">Managing</span>
        <select value={current} onChange={(e) => pick(e.target.value)} className="h-8 max-w-full rounded-md border border-border bg-background px-2 text-[13px] font-semibold" aria-label="Team you are managing">
          {teams.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      </label>
      {desktop && <span className="text-muted-foreground">You run {teams.length} teams in this league. Moves, lineups and trades apply to the team picked here.</span>}
    </div>
  );
}
