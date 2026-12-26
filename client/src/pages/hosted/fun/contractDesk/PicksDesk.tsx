/**
 * Draft Picks on the Dynasty tab's desktop: each
 * season's draft round by round under the team that holds the pick, greener the earlier it comes, mine in solid green, and
 * a used pick outlined and struck through. By Team lists the same picks a team at a time. The read, the switches
 * and the conditions are ../picksDesk.tsx's.
 */
import { boardRounds, pickCardOrder, type PickCell } from "@shared/hosted/pickBoard";
import { Card, CardHead } from "../DesktopShell";
import { KeyMark, Segmented } from "../leagueFrame";
import { usePicksView } from "../PicksBoard";
import { PendingPicks, PickSwitches, pickShade, usePicksDesk, type PickTeam } from "../picksDesk";

export function PicksDesk({ leagueId, franchises, myFranchiseId, isCommissioner }: { leagueId: string; franchises: PickTeam[]; myFranchiseId: string | null; isCommissioner: boolean }) {
  const d = usePicksDesk(leagueId, franchises);
  const [view, setView] = usePicksView(leagueId);
  const { board, frs, abbr, teams } = d;
  if (!board) return <Card><CardHead title="Draft Picks" /><div className="px-5 py-4 text-[13px] text-muted-foreground">{d.line}</div></Card>;
  const byManager = d.names === "manager";
  const fname = (id: string) => d.byId.get(id)?.name ?? "A team";
  const rounds = boardRounds(board);
  const shade = (c: PickCell) => pickShade(c, teams, rounds, 0.55);
  const hint = (c: PickCell) => [`${fname(c.ownerId)}, ${board.season} ${c.label}`, c.traded && `from ${fname(c.originalId)}`, c.used && "used"].filter(Boolean).join(", ");
  const look = (c: PickCell) => (c.ownerId === myFranchiseId ? "bg-[color:var(--brand-ink)] text-white" : c.used ? "shadow-[inset_0_0_0_1px_hsl(var(--border))] text-muted-foreground" : "bg-muted/60 text-muted-foreground");

  const cell = (c: PickCell) => {
    const mine = c.ownerId === myFranchiseId, f = d.byId.get(c.ownerId), manager = byManager && f?.manager;
    const ink = mine ? "text-white" : c.used ? "" : "text-secondary dark:text-foreground";
    return (
      <span key={`${c.round}.${c.slot}`} title={hint(c)} data-testid="pick-cell" data-mine={mine || undefined} className={`flex min-w-0 flex-col items-center justify-center rounded px-1 py-2 text-center text-[11.5px] tabular-nums leading-[1.3] ${look(c)}`} style={mine || c.used ? undefined : { background: shade(c) }}>
        {manager ? <b className={`max-w-full text-[13px] font-semibold leading-tight [overflow-wrap:anywhere] ${ink}`}>{manager}</b> : <b className={`font-display text-[20px] font-normal leading-[1.1] ${ink}`}>{abbr(c.ownerId)}</b>}
        <span className={`${c.used ? "line-through" : ""} ${!mine && !c.used ? "text-foreground/75" : ""}`}>{c.label}</span>
        {c.traded && <span className={mine || c.used ? "" : "text-foreground/75"}>from {abbr(c.originalId)}</span>}
      </span>
    );
  };
  const boardView = (
    <div className="overflow-x-auto px-5 py-3.5">
      <div className="grid gap-1.5" style={{ gridTemplateColumns: `80px repeat(${teams},minmax(${byManager ? 84 : 58}px,1fr))` }}>
        <span />{Array.from({ length: teams }, (_, k) => <span key={k} className="text-center text-[11.5px] text-muted-foreground">Pick {k + 1}</span>)}
        {Array.from({ length: rounds }, (_, r) => (
          <div key={r} className="contents"><span className="flex items-center font-display text-[19px] leading-none text-secondary dark:text-foreground">Round {r + 1}</span>{board.cells.filter((c) => c.round === r + 1).sort((a, b) => a.slot - b.slot).map(cell)}</div>
        ))}
      </div>
    </div>
  );
  const teamView = (
    <div className="grid gap-3 px-5 py-3.5 lg:grid-cols-3">
      {pickCardOrder(frs, myFranchiseId).map((f) => {
        const held = board.cells.filter((c) => c.ownerId === f.id && c.round <= rounds);
        return (
          <div key={f.id} className={`overflow-hidden rounded-md border ${f.id === myFranchiseId ? "border-primary" : "border-border"}`} data-testid="pick-team">
            <div className={`border-b border-border px-3 py-2 text-[13px] ${f.id === myFranchiseId ? "bg-primary/10" : "bg-muted/60"}`}><b className="font-semibold text-secondary [overflow-wrap:anywhere] dark:text-foreground">{(byManager && f.manager) || f.name}</b></div>
            {Array.from({ length: rounds }, (_, r) => {
              const list = held.filter((c) => c.round === r + 1).sort((a, b) => a.slot - b.slot);
              return (
                <div key={r} className="flex items-center gap-2 border-b border-border/70 px-3 py-1.5 text-[12px] last:border-b-0">
                  <span className="w-[58px] shrink-0 text-muted-foreground">Round {r + 1}</span>
                  <span className="flex flex-wrap gap-1.5">{list.length ? list.map((c) => <span key={c.slot} title={hint(c)} className={`rounded px-1.5 py-0.5 tabular-nums ${c.used ? "text-muted-foreground line-through shadow-[inset_0_0_0_1px_hsl(var(--border))]" : "bg-muted/60 text-foreground"}`} style={c.used ? undefined : { background: shade(c) }}>{c.label}{c.traded && ` from ${abbr(c.originalId)}`}</span>) : <span className="text-muted-foreground">No pick</span>}</span>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
  return (
    <Card>
      <CardHead title="Draft Picks" right={<Segmented label="Picks view" items={[{ key: "board", label: "Board" }, { key: "team", label: "By Team" }]} active={view} onChange={setView} />}
        info={<>
          <span>{d.order}</span>
          <span>Each square is the team that holds the pick. The greener it is, the earlier the pick.</span>
          <KeyMark className="h-[11px] w-[11px] rounded-[2px] bg-[color:var(--brand-ink)]">My Picks</KeyMark><KeyMark className="h-[11px] w-[11px] rounded-[2px] border border-border">Already Used</KeyMark>
        </>} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-5 py-2.5">
        <PickSwitches d={d} />
      </div>
      <PendingPicks d={d} isCommissioner={isCommissioner} />
      {view === "board" ? boardView : teamView}
      {board.rounds > rounds && <div className="border-t border-border px-5 py-2.5 text-[12.5px] text-muted-foreground"><b className="font-semibold text-foreground">Rounds {rounds + 1} to {board.rounds}</b>: every team holds its own pick.</div>}
    </Card>
  );
}
