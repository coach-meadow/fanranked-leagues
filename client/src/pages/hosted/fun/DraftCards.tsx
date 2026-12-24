/** A finished draft as cards on the desktop, a column a team and a row a round: League History's Drafts
 *  board (./draftsDesk) and the first rounds on a season's own Draft page (./SeasonDraftDesk).
 */
import { TeamBadge } from "@/components/ui/team-badge";
import { posTintClass } from "@/components/draft/PosChip";
import { pickLine, type BoardCell, type BoardColor, type BoardView } from "@/components/draft/room/leagueBoardView";
import { getTeamColors } from "@/lib/team-colors";
import type { DraftHistoryDetail } from "@shared/hosted/draftHistory";

const INK = "text-[#1A2233] dark:text-foreground";

/** One pick: the last name, his position and club, the pick with its overall number, and who made it when it was traded. */
function Cell({ c, holder, kept, color, lit }: { c: BoardCell; holder: string | null; kept: boolean; color: BoardColor; lit: boolean }) {
  const p = c.player;
  if (!p) return <div className="rounded-[4px] bg-muted/40" data-testid={`board-pick-empty-${c.overall}`} />;
  const club = color === "club" && p.team ? getTeamColors(p.team) : null;
  return (
    <div title={c.title ?? undefined} style={club ? { backgroundColor: `${club.bg}26` } : undefined}
      className={`min-w-0 rounded-[4px] border border-[#DDE3EB] text-[11px] leading-[1.45] dark:border-border ${color === "position" ? posTintClass(p.pos) : "bg-background"} ${lit ? "" : "opacity-35"}`}>
      {/* The tint's own ink is on the cell; its words read in the page's. */}
      <div className={`px-[7px] py-[5px] ${INK}`}>
      <b className="block text-[12px] [overflow-wrap:break-word]">{p.last}</b>
      <span className="flex flex-wrap items-center gap-1.5">{p.pos}{p.team && <TeamBadge team={p.team} />}</span>
      <span className="block tabular-nums opacity-70" data-testid={`board-pick-${c.overall}`}>{pickLine(c.pick, p, c.overall)}{kept ? " · Kept" : ""}</span>
      {holder && <b className="block [overflow-wrap:break-word]">{holder}</b>}
      </div>
    </div>
  );
}

const HEAD = "grid place-items-center rounded-[4px] px-[3px] py-[7px] text-center text-[11.5px] font-bold leading-tight text-white [overflow-wrap:anywhere]";

export function DraftCards({ d, order, view, rounds, color, lit = () => true }: {
  d: DraftHistoryDetail; order: readonly number[]; view: BoardView; /** The rounds to draw. */ rounds: readonly BoardView["rounds"][number][]; color: BoardColor; /** Whether a team's picks read at full strength. */ lit?: (owner: number) => boolean;
}) {
  const nameOf = (column: number) => d.teams[order[column]].name;
  const kept = new Set(d.picks.filter((p) => p.keeper).map((p) => p.overall));
  return (
    <div className="overflow-x-auto" data-testid="league-board">
      <div className="grid gap-[3px] px-3.5 py-3" style={{ gridTemplateColumns: `38px repeat(${view.heads.length}, minmax(82px, 1fr))` }}>
        <b className={`${HEAD} bg-secondary`}>Rd</b>
        {view.heads.map((h) => <b key={h.team} className={`${HEAD} ${h.mine ? "bg-primary" : "bg-secondary"}`}>{nameOf(h.team)}</b>)}
        {rounds.map((r) => [
          <b key={`r${r.round}`} className="grid place-items-center font-display text-[20px] font-normal text-secondary dark:text-foreground">{r.round}</b>,
          ...r.cells.map((c, column) => <Cell key={c.overall} c={c} color={color} lit={lit(c.owner)} kept={kept.has(c.overall)} holder={c.owner !== view.heads[column].team ? nameOf(c.owner) : null} />),
        ])}
      </div>
    </div>
  );
}
