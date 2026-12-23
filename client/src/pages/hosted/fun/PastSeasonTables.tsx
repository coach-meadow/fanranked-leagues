/**
 * The past-season Draft and Rosters tables and the tight table they share (moved out of the Season History sheet,
 * League History PR 7a, Oct 14 2026; the Season Viewer's Draft and Rosters tabs draw them since PR 7b, which deleted
 * the sheet). A file of their own, not PastSeasonHome.tsx: these tables use their own tighter
 * cell (SEASON_TABLE_TD) and the `nowrap` / `oneLine` table, which PastSeasonHome's tables do not.
 */
import { useState } from "react";
import { inputCls } from "./Sheet";
import { kThTight } from "@/components/leagues/look/kit";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import type { HistoryDraft, HistoryRosters } from "@shared/hosted/historyShapes";
import { draftRoundCell } from "@shared/hosted/historyParts";

/** The tight cell the past-season tables share. */
export const SEASON_TABLE_TD = "border-b border-border/70 px-2 py-1.5 text-[12px]";

/** A season's draft. `onlyFranchiseId` shows that franchise's picks alone; the facts line still counts the whole draft. */
export function PastDraftTable({ data, mine, onlyFranchiseId = null }: { data: HistoryDraft; mine: (fid: string | null | undefined) => string; onlyFranchiseId?: string | null }) {
  const picks = onlyFranchiseId ? data.picks.filter((p) => p.franchiseId === onlyFranchiseId) : data.picks;
  const head = ["Pick", "Round", "Team", "Player", "Pos", "Club", ...(data.auction ? ["Cost"] : [])];
  const align = ["r", "r", "l", "l", "l", "l", ...(data.auction ? ["r"] : [])] as ("l" | "r")[];
  return (
    <>
      <div className="mb-2 text-[12px] text-muted-foreground">{data.picks.length} picks{data.rounds ? ` over ${data.rounds} rounds` : ""}{data.auction ? ", auction" : data.type ? `, ${data.type} draft` : ""}.</div>
      <SeasonTable head={head} align={align} oneLine={["Player"]} rows={picks.map((p) => ({ key: String(p.pick), cls: mine(p.franchiseId), cells: [p.pick, draftRoundCell(p.round, data.auction), p.teamName, p.name, p.position ?? "-", p.team ?? "-", ...(data.auction ? [p.cost != null ? `$${p.cost}` : "-"] : [])] }))} />
    </>
  );
}

/** The roster to show: the picked team by key, else the same franchise under this season's key (team keys change by
 *  season), else the viewer's team, else the first. */
export function rosterTeamOf<T extends { teamKey: string; franchiseId: string | null }>(teams: readonly T[], choice: { teamKey: string | null; franchiseId: string | null } | null, myFranchiseId: string | null | undefined): T | undefined {
  const byFranchise = (fid: string | null | undefined) => (fid ? teams.find((x) => x.franchiseId === fid) : undefined);
  return (choice?.teamKey != null ? teams.find((x) => x.teamKey === choice.teamKey) : undefined) ?? byFranchise(choice?.franchiseId) ?? byFranchise(myFranchiseId) ?? teams[0];
}

/** A season's closing rosters, one team at a time: the team picked, else the viewer's (`myFranchiseId`), else the first. */
export function PastRostersTable({ data, mine, myFranchiseId = null }: { data: HistoryRosters; mine: (fid: string | null | undefined) => string; myFranchiseId?: string | null }) {
  const [choice, setChoice] = useState<{ teamKey: string | null; franchiseId: string | null } | null>(null);
  const t = rosterTeamOf(data.teams, choice, myFranchiseId);
  if (!t) return null;
  const keepers = t.players.some((p) => p.keeper);
  return (
    <>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-[12px]">
        <select aria-label="Team" value={t.teamKey} onChange={(e) => setChoice({ teamKey: e.target.value, franchiseId: data.teams.find((x) => x.teamKey === e.target.value)?.franchiseId ?? null })} className={`${inputCls} w-auto ${mine(t.franchiseId)}`}>
          {data.teams.map((x) => <option key={x.teamKey} value={x.teamKey}>{x.name}{x.manager ? ` (${x.manager})` : ""}</option>)}
        </select>
        <span className="text-muted-foreground">Roster {data.at.week != null ? `as of week ${data.at.week}` : data.at.date ? `on ${fmtIsoMonthDay(data.at.date.slice(0, 10))}` : "at season's end"}.</span>
      </div>
      <SeasonTable head={["Slot", "Player", "Pos", "Club", ...(keepers ? ["Keeper"] : [])]} oneLine={["Player"]} align={["l", "l", "l", "l", ...(keepers ? ["l"] : [])] as ("l" | "r")[]} rows={t.players.map((p, i) => ({ key: `${p.yahooPlayerId ?? i}`, cls: "", cells: [p.slot ?? "-", p.name, p.position ?? "-", p.team ?? "-", ...(keepers ? [p.keeper?.kept ? `Kept${p.keeper.cost != null ? ` ($${p.keeper.cost})` : ""}` : "-"] : [])] }))} />
    </>
  );
}

/** `nowrap`: every cell stays on one line and the table scrolls sideways (the season totals with 18 categories).
 *  `oneLine`: the columns, by header, that stay on one line in a table that otherwise wraps (player names, AGENTS.md). */
export function SeasonTable({ head, align, rows, nowrap = false, oneLine = [] }: { head: string[]; align: ("l" | "r")[]; rows: { key: string; cls: string; cells: (string | number)[] }[]; nowrap?: boolean; oneLine?: string[] }) {
  const nameCol = align.indexOf("l");
  return (
    <div className="overflow-x-auto">
      <table className={`${nowrap ? "min-w-full" : "w-full"} border-collapse`}>
        <thead><tr>{head.map((h, i) => <th key={h + i} className={`${kThTight} ${align[i] === "r" ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => <tr key={r.key}>{r.cells.map((c, i) => <td key={i} className={`${SEASON_TABLE_TD} ${align[i] === "r" ? "whitespace-nowrap text-right tabular-nums" : nowrap || oneLine.includes(head[i]) ? "whitespace-nowrap" : "min-w-[120px] break-normal"} ${i === nameCol ? r.cls : ""}`}>{c}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}
