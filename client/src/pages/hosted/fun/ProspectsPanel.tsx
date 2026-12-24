/**
 * Prospects (hardening plan 5.3): the League tab's card and My Team's Farm System card, both on the /fun/prospects read,
 * by prospect rank.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { TeamBadge } from "@/components/ui/team-badge";
import { FOCUS, posList, Loading, LoadError, EmptyState } from "./AppShell";
import { PlayerName } from "./PlayerCard";
import { DeskTable, Card, CardHead, type Col } from "./DesktopShell";
import { MY_ROW, Segmented, useFramePad, useLeagueFrame } from "./leagueFrame";
import { RankNum, TeamTag, type TeamLinks } from "./teamRows";

const TOP = { main: 10, rail: 6 };

/**
 * The League tab's Prospects card: the league's rostered prospects in staff board
 * order, or the viewer's own. My Team reads the whole list, so it shows his best wherever they rank. Free agents are not
 * listed; every free prospect, with Add, is on the Players board under Minors. The side rail leaves out
 * the season line and the owner.
 */
export function ProspectsCard({ leagueId, myFranchiseId, logoOf, onTeam, onBoard }: TeamLinks & { leagueId: string; myFranchiseId: string | null; onBoard: () => void }) {
  const rail = useLeagueFrame() === "open";
  const pad = useFramePad();
  const [scope, setScope] = useState<"all" | "mine">("all");
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/prospects`], staleTime: 10 * 60_000 });
  const rostered: any[] = q.data?.rostered ?? [];
  const all = scope === "mine" ? rostered.filter((r) => r.ownerId === myFranchiseId) : rostered;
  const rows = all.slice(0, rail ? TOP.rail : TOP.main);
  const cols: Col[] = [
    { key: "rk", label: "Rank", width: "52px" }, { key: "pl", label: "Player" }, { key: "age", label: "Age", align: "r" }, { key: "lvl", label: "Level" },
    ...(rail ? [] : [{ key: "line", label: "Line" }, { key: "own", label: "Team" }]),
  ];
  return (
    <Card>
      <CardHead title="Prospects"
        info={<><span>Rank is the player's spot on the staff prospect board. Only players on a roster are listed.</span>{!rail && <span>Line is the latest season at the player's highest level.</span>}{all.length > rows.length && <span>Showing {rows.length} of {all.length}. Every free prospect, with Add, is on the Players board under Minors.</span>}</>}
        right={<>
          {myFranchiseId && <Segmented items={[{ key: "all", label: "All" }, { key: "mine", label: "My Team" }]} active={scope} onChange={setScope} label="Whose prospects" />}
          <button type="button" onClick={onBoard} className={`rounded-sm text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>All Prospects <span aria-hidden>›</span></button>
        </>} />
      {q.isLoading ? <Loading pad={pad} /> : q.error ? <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />
        : rows.length === 0 ? <EmptyState title="No Prospects Here" line={scope === "mine" ? "Your team has no prospects rostered yet." : "Nobody has a prospect rostered yet."} /> : (
          <DeskTable cols={cols} rows={rows.map((r) => ({
            key: r.id, className: scope === "all" && r.ownerId === myFranchiseId ? MY_ROW : "",
            cells: {
              rk: <RankNum n={r.rank ?? "-"} />,
              pl: <span className="flex items-center gap-1.5"><PlayerName id={r.id} name={r.name} noTouchTarget className="whitespace-nowrap font-semibold text-primary" /><span className="text-[11.5px] font-normal text-muted-foreground">{posList(r.positions).join(", ")}</span>{r.team && <TeamBadge team={r.team} />}</span>,
              age: r.age != null ? Number(r.age).toFixed(1) : "-",
              lvl: <b>{r.level ?? "-"}</b>,
              line: <span className="font-normal tabular-nums">{r.milb?.line || "-"}</span>,
              own: <TeamTag id={r.ownerId} name={r.owner} size={22} logoOf={logoOf} onTeam={onTeam} />,
            },
          }))} />
        )}
    </Card>
  );
}

/**
 * My Team rail: the prospects on the team in view, by prospect rank, with level, ETA and MLB roster
 * status. The same /fun/prospects read as the League page module, cut to one owner; the card leaves the rail when
 * the team has none. The rank is the staff prospect board, never shown as dollars.
 */
export function TeamFarmCard({ leagueId, franchiseId, limit = 6, onBoard }: { leagueId: string; franchiseId: string; limit?: number; onBoard?: () => void }) {
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/prospects`], staleTime: 10 * 60_000 });
  const mine: any[] = ((q.data?.rostered ?? []) as any[]).filter((r) => r.ownerId === franchiseId);
  if (mine.length === 0) return null;
  const rows = mine.slice(0, limit);
  const status = (r: any) => [r.eta ? `ETA ${r.eta}` : null, r.onIl ? "IL" : r.on40 ? "40-Man" : null].filter(Boolean).join(" · ");
  return (
    <Card>
      <CardHead title="Farm System" pad="px-4" right={<span className="text-[11px] text-muted-foreground">{mine.length} Prospect{mine.length === 1 ? "" : "s"}</span>} />
      {rows.map((r, i) => (
        <div key={r.id} className={`grid items-center gap-2.5 border-b border-border/70 px-4 py-2 ${i % 2 ? "bg-card" : ""}`} style={{ gridTemplateColumns: "28px minmax(0,1fr) auto" }}>
          <span className="font-display text-[20px] leading-none tabular-nums">{r.rank ?? "-"}</span>
          <span className="min-w-0">
            <span className="block whitespace-nowrap text-[13px] font-semibold text-primary"><PlayerName id={r.id} name={r.name} /></span>
            <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">{r.team && <TeamBadge team={r.team} />}<span>{posList(r.positions).join(", ")}</span>{r.age != null && <span>· {Number(r.age).toFixed(1)}</span>}</span>
          </span>
          <span className="text-right">
            {r.level ? <span className={`inline-block min-w-[26px] rounded-full px-1.5 py-0.5 text-center text-[10.5px] font-bold leading-none ${r.level === "MLB" ? "bg-foreground text-background" : "bg-primary/10 text-primary"}`}>{r.level}</span> : <span className="text-muted-foreground">-</span>}
            {status(r) && <span className="mt-0.5 block whitespace-nowrap text-[10.5px] text-muted-foreground">{status(r)}</span>}
          </span>
        </div>
      ))}
      <div className="px-4 py-2 text-[11px] text-muted-foreground">
        Rank is the player's spot on the staff prospect board.{mine.length > rows.length && <> Showing {rows.length} of {mine.length}.</>}
        {onBoard && <> <button type="button" onClick={onBoard} className="font-semibold text-primary hover:underline">Prospects Board <span aria-hidden>›</span></button></>}
      </div>
    </Card>
  );
}
