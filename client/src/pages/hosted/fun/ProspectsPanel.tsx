/**
 * Prospects:
 * the league's rostered prospects in staff board order, one row each, numbered by prospect rank.
 * Free agents are not listed; every free prospect, with Add, is on the Players board under Minors.
 * Desktop draws the desktop table; the phone and the 380 rail draw the phone grid with the season line and the
 * owner left out.
 */
import { useQuery } from "@tanstack/react-query";
import { TeamBadge } from "@/components/ui/team-badge";
import { posList, Loading, LoadError, EmptyState } from "./AppShell";
import { PlayerName } from "./PlayerCard";
import { DeskTable, Card, CardHead } from "./DesktopShell";
import { StandingsGrid } from "./StandingsGrid";

export function ProspectsPanel({ leagueId, compact = false, onBoard, limit }: { leagueId: string; compact?: boolean; onBoard?: () => void; /** The desktop League page module: the top few by the staff board. */ limit?: number }) {
  const key = `/api/hosted/leagues/${leagueId}/fun/prospects`;
  const q = useQuery<any>({ queryKey: [key], staleTime: 10 * 60_000 });
  const pad = compact ? "px-4" : "px-6";
  if (q.isLoading) return <Loading pad={pad} />;
  if (q.error) return <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />;
  const all: any[] = q.data?.rostered ?? [];
  const rows = all.slice(0, limit ?? Infinity);
  if (rows.length === 0) return <EmptyState title="No Prospects Here" line="Nobody has a prospect rostered yet." />;
  const name = (r: any) => <span className="whitespace-nowrap font-semibold text-primary"><PlayerName id={r.id} name={r.name} /></span>;
  const levelChip = (r: any) => {
    const l: string | null = r.level;
    if (!l) return <span className="text-muted-foreground">-</span>;
    return <span className={`inline-block min-w-[26px] rounded-full px-1.5 py-0.5 text-center text-[10.5px] font-bold leading-none ${l === "MLB" ? "bg-foreground text-background" : "bg-primary/10 text-primary"}`}>{l}</span>;
  };
  const rank = (r: any) => <span className="font-display text-[20px] leading-none tabular-nums">{r.rank ?? "-"}</span>;
  const age = (r: any) => <span className="font-display text-[17px] leading-none tabular-nums">{r.age != null ? Number(r.age).toFixed(1) : "-"}</span>;
  const owner = (r: any) => <span className="block text-[12px] leading-tight text-muted-foreground [overflow-wrap:anywhere]">{r.owner}</span>;
  const footer = (
    <>
      Rank is the player's spot on the staff prospect board{compact ? "" : "; the line is the latest season at the player's highest level"}.
      {all.length > rows.length && <> Showing {rows.length} of {all.length}.</>}
      {onBoard && <> <button type="button" onClick={onBoard} className="text-left font-semibold text-primary underline-offset-2 hover:underline">Every prospect, with Add, is on the Players board under Minors.</button></>}
    </>
  );
  if (compact) {
    return (
      <StandingsGrid cols="26px minmax(0,1fr) 40px 42px" pad={pad}
        head={[{ label: "Rk" }, { label: "Player" }, { label: "Age", align: "right" }, { label: <span className="block text-center">Lvl</span> }]}
        rows={rows.map((r) => ({ key: r.id, cells: [
          <span key="rk">{rank(r)}</span>,
          <span key="pl" className="min-w-0 py-2"><span className="block text-[13px]">{name(r)}</span><span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">{r.team && <TeamBadge team={r.team} />}{posList(r.positions).join(", ")}</span></span>,
          <span key="age" className="text-right">{age(r)}</span>,
          <span key="lvl" className="text-center">{levelChip(r)}</span>,
        ] }))}
        note={footer} />
    );
  }
  return (
    <DeskTable
      cols={[{ key: "rk", label: "Rank", align: "r", width: "56px" }, { key: "pl", label: "Player" }, { key: "age", label: "Age", align: "r" }, { key: "eta", label: "ETA", align: "r" }, { key: "lvl", label: "Lvl" }, { key: "line", label: "Line" }, { key: "own", label: "Owner" }]}
      rows={rows.map((r) => ({ key: r.id, cells: {
        rk: rank(r),
        pl: <span className="flex items-center gap-1.5">{name(r)}{r.team && <TeamBadge team={r.team} />}<span className="text-[11px] text-muted-foreground">{posList(r.positions).join(", ")}</span></span>,
        age: age(r),
        eta: r.eta ?? "-",
        lvl: levelChip(r),
        line: <span className="text-[12px] tabular-nums">{r.milb?.line ?? ""}</span>,
        own: owner(r),
      } }))}
      footer={footer} />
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
