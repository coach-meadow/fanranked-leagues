/**
 * The Pick History tab (Option B): every pick so far, by round, filtered by team and position. Value says whether a
 * player fell (+, green) or went early (-, amber) against his rank. A name opens his card. Display only: pickHistory.ts
 * works out every line. A hosted league room also shows the Pick Clock card on top and each pick's time on
 * the clock in its Time column, read from the server (PickClockCard.tsx).
 */
import { useMemo, useState } from "react";
import { TeamBadge } from "@/components/ui/team-badge";
import { teamName } from "@shared/mockDraft/bots";
import { positionsOf, type DraftState, type PoolPlayer } from "@shared/mockDraft/types";
import { fmtValue, pickHistory } from "./pickHistoryLines";
import { PickClockCard, usePickTimes, type PickTimesSource } from "./PickClockCard";
import { PlayerNameButton } from "./PlayerNameButton";
import { THIN_SCROLL } from "./roomScroll";

const COLS = "grid grid-cols-[58px_minmax(0,1.6fr)_64px_minmax(0,1fr)_56px_60px_68px] items-center gap-x-2 px-3";
/** With pick times: the same columns and the Time column at the end. */
const TIMED_COLS = "grid grid-cols-[58px_minmax(0,1.6fr)_64px_minmax(0,1fr)_56px_60px_68px_60px] items-center gap-x-2 px-3";
const SELECT = "h-[34px] rounded-lg border border-border bg-background px-1.5 text-[12.5px] font-semibold";

export function PickHistory({ state, byId, dollars, dollarLabel, onOpen, pickTimes = null }: {
  state: DraftState;
  byId: ReadonlyMap<string, PoolPlayer>;
  dollars?: ReadonlyMap<string, number> | null;
  dollarLabel: string | null;
  onOpen?: (p: PoolPlayer) => void;
  /** A hosted league room: the draft whose pick times to read. Absent in a mock. */
  pickTimes?: PickTimesSource | null;
}) {
  const [team, setTeam] = useState<number | "all">("all");
  const [position, setPosition] = useState("all");
  const clock = usePickTimes(pickTimes);
  const cols = clock ? TIMED_COLS : COLS;
  const { lines, picks } = useMemo(() => pickHistory(state, byId, { team, position }, dollars), [state, byId, team, position, dollars]);
  const positions = useMemo(() => {
    const seen = new Set(state.picks.flatMap((pk) => { const p = byId.get(pk.playerId); return p ? positionsOf(p) : []; }));
    return Array.from(seen).sort();
  }, [state.picks, byId]);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="pick-history">
      <div className="flex flex-none items-center gap-2 px-3 pb-2">
        <select aria-label="Team" value={team} onChange={(e) => setTeam(e.target.value === "all" ? "all" : Number(e.target.value))} className={SELECT} data-testid="history-team">
          <option value="all">Every Team</option>
          {Array.from({ length: state.config.teams }, (_, i) => <option key={i} value={i}>{teamName(state, i)}</option>)}
        </select>
        <select aria-label="Position" value={position} onChange={(e) => setPosition(e.target.value)} className={SELECT} data-testid="history-position">
          <option value="all">Every Position</option>
          {positions.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <span className="text-[12px] text-muted-foreground" data-testid="history-count">{picks} {picks === 1 ? "Pick" : "Picks"}</span>
      </div>
      <div className={`min-h-0 flex-1 overflow-y-auto border-t border-border text-[13px] ${THIN_SCROLL}`}>
        {clock && <PickClockCard clock={clock} className="pb-3" />}
        <div className={`${cols} sticky top-0 z-[2] h-9 bg-background text-[12px] font-semibold text-foreground/75 shadow-[inset_0_-1px_0_hsl(var(--border))]`}>
          <span>Pick</span><span>Player</span><span>Pos</span><span>Drafted By</span><span className="text-right">Rank</span><span className="text-right">Value</span><span className="text-right">{dollarLabel ?? "$"}</span>{clock && <span className="text-right">Time</span>}
        </div>
        {lines.length === 0 && <p className="px-3 py-6 text-[13px] text-muted-foreground" data-testid="history-empty">No picks to show yet.</p>}
        {lines.map((l) => (l.kind === "round" ? (
          <div key={l.key} className="flex h-8 items-end px-3 pb-1 font-display text-[17px] leading-none text-primary" data-testid={`history-round-${l.round}`}>Round {l.round}</div>
        ) : (
          <div key={l.key} className={`${cols} min-h-[36px] border-b border-[#EDF0F3] py-1 tabular-nums dark:border-border ${l.mine ? "bg-[#F2F8EF] dark:bg-primary/5" : ""}`} data-testid={l.key}>
            <span className="font-bold text-muted-foreground">{l.label}</span>
            <span className="flex min-w-0 items-center gap-1.5">
              {l.player.team && <TeamBadge team={l.player.team} club={l.player.club} />}
              <span className="whitespace-nowrap font-semibold text-primary">{onOpen ? <PlayerNameButton name={l.player.name} onOpen={() => onOpen(l.player)} testId={`history-name-${l.player.id}`} /> : l.player.name}</span>
            </span>
            <span className="text-muted-foreground">{l.position}</span>
            <span className="min-w-0 text-muted-foreground">{teamName(state, l.team)}</span>
            <span className="text-right">{l.rank ?? "-"}</span>
            <span className={`text-right font-semibold ${l.value == null || l.value === 0 ? "" : l.value > 0 ? "text-primary" : "text-[#7A5200] dark:text-amber-400"}`} data-testid={`history-value-${l.key}`}>{fmtValue(l.value)}</span>
            <span className="text-right font-bold">{l.dollars}</span>
            {clock && <span className="text-right text-muted-foreground" data-testid={`history-time-${l.key}`}>{clock.byPick[l.overall] ?? "-"}</span>}
          </div>
        )))}
      </div>
    </div>
  );
}
