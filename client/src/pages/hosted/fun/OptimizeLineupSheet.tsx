/**
 * Optimize Lineup (phase 4, Nov 16 2026): the sheet the team page's Optimize Lineup button opens. It reads the best
 * lineup Frank projects for the day on the page (GET .../fun/roster/optimize; a weekly league reads its lineup period)
 * and shows each move with the player's projection before anything moves; Apply Moves sends those moves back (POST),
 * where the lineup move makes each one. Every number and line is the server's (server/hosted/lineupOptimizer.ts and
 * shared/hosted/lineupOptimizer.ts); this only lays them out.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/errMsg";
import { slotCode, isCustomSlotKey, slotLabel, type CustomSlot } from "@shared/hosted/rosterSlots";
import { fmtProjStat, fmtTenths } from "@shared/hosted/numberFormats";
import { OPTIMIZE_CAPPED_LINE, OPTIMIZE_TITLE } from "@shared/hosted/lineupOptimizer";
import { BigButton, SheetActions, SmallButton, fmtDay, posList } from "./AppShell";
import { TeamBadge } from "@/components/ui/team-badge";
import { FrameSheet, SHEET_ROW } from "./FrameSheet";
import { useLeagueFrame } from "./leagueFrame";
import { PlayerName } from "./PlayerCard";
import { Sheet } from "./Sheet";
import { invalidateLeague } from "./leagueKeys";

interface SuggestionPlayer { playerId: string; name: string; positions: string[]; seat: string; suggested: string; locked: boolean; plays: boolean; points: number | null; score: number; stats: Record<string, number | null> | null; starts: number | null }
interface Suggestion {
  applies: boolean; reason: string | null; note: string | null; date: string; from: string; to: string; weekly: boolean; kind: "points" | "categories"; cats: string[]; catLabels: string[];
  moves: { playerId: string; from: string; to: string }[]; players: SuggestionPlayer[]; before: number; after: number; capped: string[]; shortfalls: string[]; method: string;
}

export function OptimizeLineupSheet({ leagueId, date, franchiseId, custom, teamOf, onClose }: {
  leagueId: string; date: string; franchiseId: string | null; custom: CustomSlot[];
  /** A player's MLB club, from the roster on the page, for his badge on the desktop sheet. */
  teamOf?: (playerId: string) => string | null | undefined;
  onClose: () => void;
}) {
  const framed = useLeagueFrame() != null;
  const { toast } = useToast();
  const qc = useQueryClient();
  const key = `/api/hosted/leagues/${leagueId}/fun/roster/optimize?date=${date}${franchiseId ? `&franchiseId=${franchiseId}` : ""}`;
  // Always a fresh read: the suggestion is only good for the lineup as it stands now.
  const q = useQuery<Suggestion>({ queryKey: [key], staleTime: 0, gcTime: 0 });
  const [busy, setBusy] = useState(false);
  const s = q.data;
  const byId = new Map((s?.players ?? []).map((p) => [p.playerId, p]));
  const label = (k: string) => slotLabel(k, custom);
  const projection = (p: SuggestionPlayer | undefined) => {
    if (!p) return "";
    if (!p.plays) return "No game";
    if (s?.kind === "points") return p.points != null ? `${fmtTenths(p.points)} pts` : "-";
    return (s?.cats ?? []).flatMap((c, i) => (p.stats?.[c] ? [`${fmtProjStat(c, p.stats[c])} ${s?.catLabels[i] ?? c}`] : [])).join(", ") || "-";
  };
  const apply = async () => {
    if (!s || busy) return;
    setBusy(true);
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/roster/optimize`, { date: s.date, moves: s.moves, franchiseId: franchiseId ?? undefined });
      const j = await r.json();
      const n = j.applied?.length ?? 0;
      toast({ title: j.repeat ? "Already Set" : `Made ${n} move${n === 1 ? "" : "s"}`, description: j.repeat ? "Your lineup already reads this way." : undefined });
      invalidateLeague(qc, leagueId);
      onClose();
    } catch (e: any) {
      toast({ title: "Not applied", description: errMsg(e), variant: "destructive" });
      invalidateLeague(qc, leagueId);
      void q.refetch();
    } finally { setBusy(false); }
  };
  const total = (n: number) => (s?.kind === "points" ? `${fmtTenths(n)} pts` : fmtTenths(n));
  if (framed) {
    const seat = (k: string, on: boolean) => <span className={`font-display text-[18px] leading-none ${on ? "text-primary" : "text-muted-foreground"}`}>{isCustomSlotKey(k) ? slotLabel(k, custom) : slotCode(k)}</span>;
    const line = "px-5 py-2.5 leading-snug";
    return (
      <FrameSheet title={OPTIMIZE_TITLE} wide="lg" onClose={onClose} info={s?.applies ? s.method : undefined}
        right={s ? <span className="text-[12px] text-muted-foreground">{s.from === s.to ? fmtDay(s.from) : `${fmtDay(s.from)} to ${fmtDay(s.to)}`}</span> : undefined}
        foot={<>
          <span>{!!s?.moves.length && <>Projected starters: <b className="tabular-nums text-foreground">{total(s.before)}</b> now, <b className="tabular-nums text-primary">{total(s.after)}</b> after</>}</span>
          <span className="flex gap-2">
            <SmallButton variant="outline" onClick={onClose}>{s?.moves.length ? "Cancel" : "Close"}</SmallButton>
            {!!s?.moves.length && <SmallButton onClick={apply} disabled={busy}>Apply Moves</SmallButton>}
          </span>
        </>}>
        <div data-testid="optimize-lineup">
          {q.isLoading && <div className={`${line} text-muted-foreground`}>Reading Frank's projections...</div>}
          {q.isError && <div role="alert" className={`${line} text-destructive`}>{errMsg(q.error)}</div>}
          {s && (s.from !== s.to || s.date !== date) && <div className={`${line} border-b border-border/70 text-[12px] text-muted-foreground`}>Projections cover {s.from === s.to ? fmtDay(s.from) : `${fmtDay(s.from)} to ${fmtDay(s.to)}`}. The moves save for {fmtDay(s.date)}.</div>}
          {s?.note && <div role="status" className={line}>{s.note}</div>}
          {!!s?.moves.length && <ul>{s.moves.map((m) => {
            const p = byId.get(m.playerId);
            const club = teamOf?.(m.playerId);
            return (
              <li key={m.playerId} className={SHEET_ROW}>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 whitespace-nowrap">
                    <PlayerName id={m.playerId} name={p?.name ?? "Player"} noTouchTarget className="font-semibold text-primary hover:underline" />
                    {!!p?.positions.length && <span className="text-[11.5px] text-muted-foreground">{posList(p.positions).join(", ")}</span>}
                    {club && <TeamBadge team={club} />}
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-snug tabular-nums text-muted-foreground">{projection(p)}{p?.starts ? `, ${fmtTenths(p.starts)} GS` : ""}</span>
                </span>
                <span className="inline-flex shrink-0 items-baseline gap-1.5">{seat(m.from, m.from !== "BN")}<span className="text-muted-foreground">to</span>{seat(m.to, m.to !== "BN")}</span>
              </li>
            );
          })}</ul>}
          {!!s?.capped.length && <div className={`${line} border-t border-border/70 text-[12px] text-muted-foreground`}>{s.capped.map((id) => byId.get(id)?.name ?? "Player").join(", ")}: {OPTIMIZE_CAPPED_LINE}</div>}
          {s?.shortfalls.map((l) => <div key={l} className={`${line} border-t border-border/70 text-[12px] text-orange-700 dark:text-orange-400`}>{l}</div>)}
        </div>
      </FrameSheet>
    );
  }
  return (
    <Sheet title={OPTIMIZE_TITLE} onClose={onClose} wide>
      <div className="mt-2 flex flex-col gap-2 text-[13px]" data-testid="optimize-lineup">
        {q.isLoading && <div className="text-muted-foreground">Reading Frank's projections...</div>}
        {q.isError && <div role="alert" className="text-destructive">{errMsg(q.error)}</div>}
        {s && (s.from !== s.to || s.date !== date) && <div className="text-[12px] text-muted-foreground">Projections cover {s.from === s.to ? s.from : `${s.from} to ${s.to}`}. The moves save for {s.date}.</div>}
        {s?.note && <div role="status" className="rounded-md border border-border bg-muted/40 px-3 py-2">{s.note}</div>}
        {s && s.moves.length > 0 && (
          <>
            <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
              {s.moves.map((m) => {
                const p = byId.get(m.playerId);
                return (
                  <li key={m.playerId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3 py-2">
                    <span className="whitespace-nowrap font-semibold">{p?.name ?? m.playerId}</span>
                    <span className="text-[12px] text-muted-foreground">{label(m.from)} to <b className={m.to === "BN" ? "text-foreground" : "text-primary"}>{label(m.to)}</b></span>
                    <span className="basis-full text-[12px] tabular-nums text-muted-foreground">{projection(p)}{p?.starts ? `, ${fmtTenths(p.starts)} GS` : ""}</span>
                  </li>
                );
              })}
            </ul>
            <div className="text-[12px]">Projected starters: <b className="tabular-nums">{total(s.before)}</b> now, <b className="tabular-nums text-primary">{total(s.after)}</b> after.</div>
          </>
        )}
        {s && s.capped.length > 0 && <div className="text-[12px] text-muted-foreground">{s.capped.map((id) => byId.get(id)?.name ?? id).join(", ")}: {OPTIMIZE_CAPPED_LINE}</div>}
        {s?.shortfalls.map((l) => <div key={l} className="text-[12px] text-orange-700 dark:text-orange-400">{l}</div>)}
        {s?.applies && <div className="text-[11px] leading-snug text-muted-foreground">{s.method}</div>}
        <SheetActions>
          <BigButton variant="outline" onClick={onClose}>{s?.moves.length ? "Cancel" : "Close"}</BigButton>
          <BigButton onClick={apply} disabled={!s?.moves.length || busy}>Apply Moves</BigButton>
        </SheetActions>
      </div>
    </Sheet>
  );
}
