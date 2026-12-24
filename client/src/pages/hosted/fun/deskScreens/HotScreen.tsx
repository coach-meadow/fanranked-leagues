/**
 * Who Is Hot, the full screen on a computer: the hottest hitters and the hottest pitchers over seven
 * days, 15 of each, every league category in a column of its own. The order is the server's (server/hosted/fun/hot.ts).
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { BEST_AVAILABLE_POOL } from "@shared/hosted/bestAvailable";
import { TeamBadge } from "@/components/ui/team-badge";
import { fmtIp, fmtStat, FOCUS, LoadError, Loading, posList, SmallButton } from "../AppShell";
import { Card, CardHead, DeskTable } from "../DesktopShell";
import { EMPTY, SCOPES, type Scope } from "../HotPanel";
import { MY_ROW, Segmented } from "../leagueFrame";
import { useLeagueScoring } from "../leagueScoring";
import { evenStatWidth } from "../leagueStats";
import { PlayerName } from "../PlayerCard";
import { catLabel } from "../rosterRow";
import { RankNum } from "../teamRows";

interface Row { id: string; name: string; team: string; positions: string[]; ownerId: string | null; owner: string | null; hits: number | null; ab: number | null; ip: number | null; line: (number | null)[] }

export function HotScreen({ leagueId, myFranchiseId, back, onTeam, onAdd }: { leagueId: string; myFranchiseId: string | null; back: ReactNode; onTeam: (id: string) => void; /** A member with a team can add a free agent. */ onAdd?: (playerId: string) => void }) {
  const sctx = useLeagueScoring();
  const [scope, setScope] = useState<Scope>("free");
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/hot?tables=1`], staleTime: 10 * 60_000 });
  // Best Available's own read says whether the viewer's moves are open, as on the League tab's card.
  const gate = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/available?slot=H&scope=fa&limit=${BEST_AVAILABLE_POOL}`], staleTime: 5 * 60_000, enabled: !!onAdd });
  const canAdd = !!onAdd && gate.data?.roster?.movesOpen !== false;
  const free = scope === "free";
  const tables = q.data?.tables;
  const side = (key: "hitters" | "pitchers") => {
    const cats: string[] = tables?.cats?.[key] ?? [];
    const lead = key === "hitters" ? "H/AB" : "IP";
    // A league that scores innings reads them in the lead column.
    const keep = cats.map((c, i) => ({ c, i })).filter(({ c }) => !(key === "pitchers" && c === "IP"));
    const rows: Row[] = tables?.[scope]?.[key] ?? [];
    return {
      label: key === "hitters" ? "Hitters" : "Pitchers", rows,
      heads: [lead, ...keep.map(({ c }) => catLabel(c, sctx))],
      cells: rows.map((r) => [key === "hitters" ? (r.ab != null ? `${r.hits ?? 0}/${r.ab}` : "-") : r.ip != null ? fmtIp(r.ip) : "-", ...keep.map(({ c, i }) => (r.line[i] == null ? "-" : fmtStat(c, r.line[i])))]),
    };
  };
  const sides = [side("hitters"), side("pitchers")];
  const statW = evenStatWidth(sides.flatMap((s) => s.heads), sides.flatMap((s) => s.cells), { pad: 20, min: 62, headPx: 12 });
  return (
    <Card>
      <CardHead title="Who Is Hot" info={q.data?.line} right={<><Segmented items={SCOPES} active={scope} onChange={setScope} label="Players" />{back}</>} />
      {q.isLoading ? <Loading pad="px-5" /> : q.error ? <LoadError pad="px-5" error={q.error} retry={() => q.refetch()} />
        : sides.every((s) => !s.rows.length) ? EMPTY : sides.map((s) => (s.rows.length === 0 ? <div key={s.label} className="border-t border-border px-5 py-3 text-[13px] text-muted-foreground">No {s.label.toLowerCase()} yet.</div> : (
          <div key={s.label} className="[&_td]:!py-1.5"><DeskTable
            cols={[{ key: "n", label: "#", width: "52px" }, { key: "player", label: s.label }, ...(free ? [] : [{ key: "team", label: "Team", width: "180px" }]), ...s.heads.map((h, i) => ({ key: `s${i}`, label: h, align: "r" as const, width: `${statW + (i === s.heads.length - 1 && !(free && canAdd) ? 10 : 0)}px` })), ...(free && canAdd ? [{ key: "add", label: "", align: "r" as const, width: "76px" }] : [])]}
            rows={s.rows.map((r, ri) => ({ key: r.id, className: r.ownerId && r.ownerId === myFranchiseId ? MY_ROW : undefined, cells: {
              n: <RankNum n={ri + 1} />,
              player: <span className="flex items-center gap-1.5"><PlayerName id={r.id} name={r.name} noTouchTarget className="whitespace-nowrap font-semibold text-primary" /><span className="text-[12px] font-normal text-muted-foreground">{posList(r.positions).join(", ")}</span>{r.team && <TeamBadge team={r.team} />}</span>,
              team: r.ownerId && r.owner ? <button type="button" data-no-touch-target onClick={() => onTeam(r.ownerId!)} className={`whitespace-normal text-left font-semibold text-primary hover:underline ${FOCUS}`}>{r.owner}</button> : "",
              ...Object.fromEntries(s.cells[ri].map((v, i) => [`s${i}`, v])),
              add: <SmallButton size="xs" variant="outline" onClick={() => onAdd!(r.id)}>Add</SmallButton>,
            } }))} /></div>
        )))}
    </Card>
  );
}
