/**
 * Week scoring for the commissioner (hardening plan 0.1). Weeks finalize on
 * their own the morning after their last game; this panel scores one now,
 * re-scores a finalized one after a stat correction, or runs the sweep for
 * this league. A finished week keeps the rules it was played under (SC8);
 * Re-Score With Current Rules scores every finished regular-season week again
 * under today's rules, after a confirm.
 */
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToolToast } from "./ToolLine";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, etToday, fmtDay } from "./AppShell";
import { scoringWeekLabel } from "@shared/hosted/bracket";
import { rescoreLine, scoringWeeks, weekScoringState, type ScoringWeek } from "@shared/hosted/scoringPeriods";
import { Field, Select, errMsg } from "./Sheet";
import type { PanelCtx } from "./TradesPanel";

type M = { week: number; startsOn: string; endsOn: string; status: string; playoffRound?: number | null };
type W = ScoringWeek;

export function WeekScoringPanel({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  const pad = compact ? "px-4" : "px-6";
  const qc = useQueryClient();
  const { toast } = useToolToast();
  const q = useQuery<{ matchups: M[] }>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/matchups`] });
  const today = etToday();
  const weeks = useMemo<W[]>(() => scoringWeeks(q.data?.matchups ?? []), [q.data]);
  const [week, setWeek] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const fallback = weeks.find((w) => !w.final && w.endsOn < today) ?? weeks.find((w) => !w.final) ?? weeks[weeks.length - 1];
  const chosen = weeks.find((w) => String(w.week) === week) ?? fallback;
  const label = scoringWeekLabel;

  const run = async (path: string, body: any, done: (out: any) => string) => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/${path}`, body);
      const out = await r.json();
      qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0] ?? "").startsWith(`/api/hosted/leagues/${ctx.leagueId}`) });
      toast({ title: done(out) });
    } catch (e) {
      toast({ title: "Not scored", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(false);
      setConfirm(false);
      setConfirmAll(false);
    }
  };

  if (q.error) return <div className={`${pad} py-3 text-[13px] text-destructive`}>The schedule did not load. {errMsg(q.error)}</div>;
  if (!q.data) return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>Loading.</div>;
  if (weeks.length === 0 || !chosen) return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>There is no schedule yet, so there is nothing to score.</div>;
  const ended = chosen.endsOn < today;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const pastWeeks = weeks.some((w) => w.final && w.round == null);

  return (
    <div className={`${pad} py-3`}>
      <div className="text-[13px] text-muted-foreground">Weeks finalize on their own the morning after their last game. Score a week here when you do not want to wait, or re-score one after a stat correction. A finished week keeps the scoring rules it was played under.</div>
      <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <Field label="Week">
          <Select value={String(chosen.week)} onChange={(v) => { setWeek(v); setConfirm(false); }}>
            {weeks.map((w) => <option key={w.week} value={String(w.week)}>{label(w)}: {fmtDay(w.startsOn)} to {fmtDay(w.endsOn)}, {weekScoringState(w, today)}</option>)}
          </Select>
        </Field>
        <div className="flex flex-wrap items-end gap-2">
          {!chosen.final && (confirm && !ended
            ? <SmallButton disabled={busy} onClick={() => run("score-week", { week: chosen.week, force: true }, () => `${label(chosen)} scored as it stands`)}>Yes, Score It Now</SmallButton>
            : <SmallButton variant="outline" disabled={busy} onClick={() => (ended ? run("score-week", { week: chosen.week }, () => `${label(chosen)} is final`) : setConfirm(true))}>Score This Week</SmallButton>)}
          {chosen.final && <SmallButton variant="outline" disabled={busy} onClick={() => run("rescore-week", { week: chosen.week }, (o) => rescoreLine(label(chosen), Number(o.changed) || 0))}>Re-Score</SmallButton>}
          <SmallButton variant="outline" disabled={busy} onClick={() => run("finalize-due", {}, (o) => {
            const n = (o.scored?.length ?? 0) + (o.rescored?.length ?? 0) + (o.started?.length ?? 0) + (o.advanced?.length ?? 0);
            return n ? `Done: ${plural(o.scored?.length ?? 0, "week")} scored, ${plural(o.rescored?.length ?? 0, "week")} re-scored${o.started?.length ? ", playoffs started" : ""}${o.advanced?.length ? ", a round advanced" : ""}` : "Nothing is due";
          })}>Finalize What Is Due</SmallButton>
          {pastWeeks && !confirmAll && <SmallButton variant="outline" disabled={busy} onClick={() => { setConfirmAll(true); setConfirm(false); }}>Re-Score With Current Rules</SmallButton>}
        </div>
      </div>
      {confirm && !ended && <div className="mt-2 text-[13px] text-destructive">{label(chosen)} has not ended. Scoring now records the results as they stand.</div>}
      {confirmAll && (
        <div className="mt-3 rounded-md border border-border px-3 py-2.5">
          <div className="text-[13px] text-destructive">This scores every finished regular-season week again with today's scoring rules instead of the rules it was played under. Past results and the standings may change, and league chat gets a note saying so.</div>
          <div className="mt-2 flex flex-wrap gap-2">
            <SmallButton disabled={busy} onClick={() => run("rescore-current-rules", {}, (o) => `${plural(Array.isArray(o.weeks) ? o.weeks.length : 0, "week")} re-scored: ${plural(Number(o.changed) || 0, "result")} changed`)}>Yes, Re-Score Every Week</SmallButton>
            <SmallButton variant="outline" disabled={busy} onClick={() => setConfirmAll(false)}>Cancel</SmallButton>
          </div>
        </div>
      )}
    </div>
  );
}
