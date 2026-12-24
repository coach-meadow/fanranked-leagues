/**
 * A category matchup's box score: the two teams side by side, hitters over pitchers, each
 * player's name over his club and positions, and every stat column in the card one width.
 */
import { useState } from "react";
import { derivedStat, type ScoringContext, type StatLine } from "@shared/hosted/scoringFormats";
import { TeamBadge } from "@/components/ui/team-badge";
import { Avatar, FOCUS, fmtStat } from "../AppShell";
import { evenStatWidth } from "../leagueStats";
import { boxCols, leadOf, played, posText, splitRows, withIp } from "../MatchupDetail";
import { PlayerName } from "../PlayerCard";
import { catLabel } from "../rosterRow";
import { teamInitials } from "../teamInitials";

type Side = "a" | "b";

export function BoxScore({ d, first, cats, sctx, ids, flogo }: { d: any; first: Side; cats: string[]; sctx?: ScoringContext | null; ids: Record<Side, string>; flogo: (id: string) => string | null }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const order: Side[] = first === "a" ? ["a", "b"] : ["b", "a"];
  const tables = ([false, true] as const).flatMap((pitcher) => order.map((side) => {
    const box = d[side].box;
    const cols = boxCols(cats, pitcher, sctx);
    const fix = (l: StatLine) => (pitcher ? withIp(l ?? {}) : l ?? {});
    const cells = (line: StatLine) => [leadOf(line, pitcher), ...cols.map((c) => fmtStat(c, derivedStat(c, line, sctx) ?? 0))];
    const { top, rest } = splitRows(((pitcher ? box.pitchers : box.hitters) ?? []).map((p: any) => ({ ...p, line: fix(p.line) })), pitcher);
    const key = `${side}${pitcher ? "p" : "h"}`;
    return { key, side, pitcher, rest, heads: [pitcher ? "IP" : "H/AB", ...cols.map((c) => catLabel(c, sctx))], total: cells(fix(pitcher ? box.pitTotal : box.hitTotal)),
      rows: [...top, ...(open[key] ? rest : [])].map((p: any) => ({ p, on: played(p.line), cells: played(p.line) ? cells(p.line) : null })) };
  }));
  // One width for every stat column; the lead (H/AB, IP) has the name column's spare room on its left. The name column
  // holds the card's longest name on one line. A league with nine or more a side has no room for wider gaps.
  const w = evenStatWidth(tables.flatMap((t) => t.heads), tables.flatMap((t) => [t.total.slice(1), ...t.rows.map((r) => (r.cells ?? []).slice(1))]), tables.some((t) => t.heads.length > 9) ? { px: 12, headPx: 11, pad: 6, min: 36 } : { px: 12, headPx: 11, pad: 12, min: 40 });
  const nameW = evenStatWidth([], tables.flatMap((t) => t.rows.map((r) => [String(r.p.name ?? "")])), { px: 13, pad: 18, min: 140 });
  const cell = "whitespace-nowrap text-right";
  return (
    <div className="grid grid-cols-2">
      {tables.map((t, i) => (
        <div key={t.key} className={`min-w-0 ${i % 2 ? "border-l border-border" : ""}`}>
          {i < 2 && <div className="flex items-center gap-2.5 px-4 py-[9px] font-semibold"><Avatar text={teamInitials(d[t.side].name)} src={d[t.side].logo ?? flogo(ids[t.side])} size={28} textSize={11} title={d[t.side].name} teamId={ids[t.side]} /><span className="text-[13px] text-primary [overflow-wrap:anywhere]">{d[t.side].name}</span></div>}
          <div className="overflow-x-auto">
            <table className="w-full table-fixed border-collapse text-[12px] tabular-nums" style={{ minWidth: nameW + 6 + w * t.heads.length }}>
              <colgroup><col />{t.heads.map((h) => <col key={h} style={{ width: w }} />)}<col style={{ width: 6 }} /></colgroup>
              <thead><tr className="h-8 border-y border-border bg-muted/60 text-[11px] font-semibold text-muted-foreground"><th scope="col" className="pl-4 text-left text-[12px] font-semibold">{t.pitcher ? "Pitchers" : "Hitters"}</th>{t.heads.map((h) => <th key={h} scope="col" className={`${cell} font-semibold`}>{h}</th>)}<th /></tr></thead>
              <tbody>
                {t.rows.map(({ p, on, cells }, k) => (
                  <tr key={p.playerId} className={`border-b border-border/60 ${k % 2 ? "bg-card" : ""} ${on ? "" : "text-muted-foreground"}`}>
                    <td className="py-[6px] pl-4">
                      <span className="block whitespace-nowrap text-[13px] font-semibold leading-[17px] text-primary"><PlayerName id={p.playerId} name={p.name} noTouchTarget /></span>
                      <span className="flex items-center gap-1.5 text-[11px] leading-[15px] text-muted-foreground">{p.team && <TeamBadge team={p.team} />}<span>{posText(p.positions) || (t.pitcher ? "P" : "")}</span></span>
                    </td>
                    {t.heads.map((h, j) => <td key={h} className={cell}>{cells ? cells[j] : "-"}</td>)}<td />
                  </tr>
                ))}
                {!t.rows.some((r) => r.on) && <tr><td colSpan={t.heads.length + 2} className="px-4 py-2 text-muted-foreground">Nobody has contributed yet.</td></tr>}
                <tr className="border-t-2 border-border font-bold">
                  <td className="py-2 pl-4 text-[13px]">Total{t.rest.length > 0 && <button type="button" data-no-touch-target onClick={() => setOpen((o) => ({ ...o, [t.key]: !o[t.key] }))} className={`block whitespace-nowrap text-left text-[11.5px] font-semibold text-primary ${FOCUS}`}>{open[t.key] ? "Hide" : "Show"} {t.rest.length} Who Did Not Play</button>}</td>
                  {t.total.map((v, j) => <td key={t.heads[j]} className={cell} dir={j ? undefined : "rtl"}><bdi>{v}</bdi></td>)}<td />
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}
