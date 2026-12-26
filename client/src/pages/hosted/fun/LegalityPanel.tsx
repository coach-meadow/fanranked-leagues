/**
 * Roster legality in the fun format (dynasty build plan 2.7b): open
 * problems per team from the nightly sweep, my move budget, commissioner
 * waivers with a reason, and the monthly commissioner report.
 */
import { offseasonBanner, offseasonOpenLine, OFFSEASON_ALERT_HEAD } from "@shared/hosted/seasonMode";
import { reserveAlertHead } from "@shared/hosted/reserveSpots";
import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToolToast } from "./ToolLine";
import { apiRequest } from "@/lib/queryClient";
import { invalidateLeague } from "./leagueKeys";
import { SmallButton } from "./AppShell";
import { smallInputCls, errMsg, when } from "./Sheet";
import { InfoTip } from "./InfoTip";
import { useGrandPrizeHold } from "@/lib/siteContest";
import { LEGALITY_ISSUE_KINDS, LEGALITY_ISSUE_LABELS, ENFORCEMENT_MODES, ENFORCEMENT_LABELS, ENFORCEMENT_HELP, DEFAULT_PENALTY_POINTS, defaultModeFor, modesFor, type EnforcementMode, type LegalityIssueKind } from "@shared/hosted/legalityEnforcement";
import { consequenceLine, issuesLine, myOpenIssues, reserveLine, reserveLineBlocks, RESERVE_FIX_LINE } from "@shared/hosted/legalityNotice";
import { moveBudgetLine } from "@shared/hosted/rules";

/** My Team's roster line (usability plan piece 5, hardening plan 3.3): the open issue when there is one, and the move budget whenever the league sets a limit. */
/**
 * What the notice says, from the legality read: the Offseason Mode line alone, or the reserve banner's lines (and
 * whether one blocks), the open issues' sentence and the move budget. Today's notice below and the hosted phone's Team
 * screen (pages/hosted/phone/screens/team) both draw it.
 */
export interface LegalityNoticeLines {
  offseason: string | null;
  /** The hosted phone's one-line offseason alert: its head, and what is open behind its info. */
  offseasonAlert?: { head: string; more: string };
  /** Each line also as the hosted phone's one-line alert: the head it shows and the info's title (reserveAlertHead). */
  reserve: null | { lines: { key: string; text: string; head: string; title: string }[]; blocks: boolean; fix: string };
  fix: null | { issues: string; consequence: string };
  budgetLine: string | null;
}
export function legalityNoticeLines(data: any, myFranchiseId: string | null): LegalityNoticeLines | null {
  if (!myFranchiseId) return null;
  // Offseason Mode: roster rules are paused, so the notice says that and nothing else. The phone shows
  // the same one line: it is the only place My Team says adds are closed.
  if (data?.season?.mode === "offseason") return { offseason: offseasonBanner(data.season), offseasonAlert: { head: OFFSEASON_ALERT_HEAD, more: offseasonOpenLine(data.season) }, reserve: null, fix: null, budgetLine: null };
  const reserve: any[] = data?.reserve ?? [];
  // The reserve banner says it better than the sweep's line, so a reserve issue it covers is not repeated.
  const mine: any[] = myOpenIssues(data?.issues ?? [], reserve, myFranchiseId);
  // The budget in the league's period's words (rules.ts moveBudgetLine over the server's thisPeriod).
  const counts = moveBudgetLine(data?.budget, "moves");
  const budgetLine = counts ? `${counts}.` : null;
  if (mine.length === 0 && !budgetLine && reserve.length === 0) return null;
  return {
    offseason: null,
    reserve: reserve.length > 0 ? { lines: reserve.map((l) => ({ key: `${l.kind}:${l.playerId}`, text: reserveLine(l), ...reserveAlertHead(l) })), blocks: reserve.some(reserveLineBlocks), fix: RESERVE_FIX_LINE } : null,
    fix: mine.length > 0 ? { issues: issuesLine(mine), consequence: consequenceLine(mine) } : null,
    budgetLine,
  };
}

export function LegalityNotice({ leagueId, myFranchiseId, compact = false }: { leagueId: string; myFranchiseId: string | null; compact?: boolean }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/legality`], enabled: !!myFranchiseId, staleTime: 60_000 });
  const n = legalityNoticeLines(data, myFranchiseId);
  const pad = compact ? "px-4" : "px-6";
  if (!n) return null;
  if (n.offseason) return <div className={`border-b border-border bg-muted/40 ${pad} py-1.5 text-[12px] text-muted-foreground`}>{n.offseason}</div>;
  const reserveBanner = n.reserve && (
    <div role="alert" className={`border-b ${n.reserve.blocks ? "border-destructive/40 bg-destructive/10" : "border-amber-500/40 bg-amber-500/10"} ${pad} py-2 text-[12px]`}>
      {n.reserve.lines.map((l) => <div key={l.key}><b>{l.text}</b></div>)}
      <div className="mt-0.5 text-muted-foreground">{n.reserve.fix}</div>
    </div>
  );
  const budget = n.budgetLine;
  if (!n.fix && reserveBanner) return <>{reserveBanner}{budget && <div className={`border-b border-border ${pad} py-1.5 text-[12px] text-muted-foreground`}>{budget}</div>}</>;
  if (!n.fix) return <div className={`border-b border-border ${pad} py-1.5 text-[12px] text-muted-foreground`}>{budget}</div>;
  return (
    <>
      {reserveBanner}
      <div className={`border-b border-amber-500/40 bg-amber-500/10 ${pad} py-2 text-[12px]`}>
        <b>Your roster needs a fix.</b> {n.fix.issues} {n.fix.consequence}
        {budget && <div className="mt-1 text-muted-foreground">{budget}</div>}
      </div>
    </>
  );
}

export function LegalityPanel({ leagueId, myFranchiseId, isCommissioner, franchises, compact = false }: { leagueId: string; myFranchiseId: string | null; isCommissioner: boolean; franchises: { id: string; name: string }[]; compact?: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToolToast();
  const key = `/api/hosted/leagues/${leagueId}/legality`;
  const { data, isLoading } = useQuery<any>({ queryKey: [key] });
  const [reason, setReason] = useState<Record<string, string>>({});
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [showReport, setShowReport] = useState(false);
  const report = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/audit-report?month=${month}`], enabled: isCommissioner && showReport });
  const [busy, setBusy] = useState(false);
  const fname = (id: string | null) => (id ? franchises.find((f) => f.id === id)?.name ?? "A team" : "League");
  const pad = compact ? "px-4" : "px-6";
  const override = async (franchiseId: string, code: string, remove = false) => {
    setBusy(true);
    try {
      await apiRequest("POST", `${key}/override`, { franchiseId, code, reason: reason[`${franchiseId}:${code}`] ?? "", remove });
      toast({ title: remove ? "Override removed" : "Issue excused" });
      qc.invalidateQueries({ queryKey: [key] });
    } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const issues: any[] = data?.issues ?? [];
  const overrides: Record<string, any> = data?.overrides ?? {};
  const b = data?.budget;
  return (
    <div>
      {moveBudgetLine(b) && <div className={`${pad} py-2 text-[13px]`}>Moves: {moveBudgetLine(b)}.</div>}
      {isLoading ? <div className={`${pad} py-3 text-sm text-muted-foreground`}>Checking rosters.</div>
        : data?.season?.mode === "offseason" ? <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>Roster rules are paused for the offseason. Every roster is checked again when the season starts.</div>
        : issues.length === 0 ? <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>Every roster is legal{data?.at ? ` as of ${when(data.at)}` : ""}.</div>
        : issues.map((i, n) => (
          <div key={`${i.franchiseId}:${i.code}`} className={`grid min-h-[46px] items-center gap-3 border-b border-border/70 ${pad} py-2 ${n % 2 === 1 ? "bg-card" : ""}`} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
            <div className="min-w-0 break-words text-sm"><span className={i.franchiseId === myFranchiseId ? "font-bold text-primary" : "font-semibold"}>{fname(i.franchiseId)}</span> <span className={i.severity === "block" ? "text-destructive" : "text-amber-700"}>{i.text}</span></div>
            {isCommissioner && (
              <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); override(i.franchiseId, i.code); }}>
                <input className={`${smallInputCls} w-36`} placeholder="Reason to excuse" value={reason[`${i.franchiseId}:${i.code}`] ?? ""} onChange={(e) => setReason((r) => ({ ...r, [`${i.franchiseId}:${i.code}`]: e.target.value }))} maxLength={200} />
                <button type="submit" disabled={busy} className="h-8 rounded-md border border-border px-2.5 text-xs font-bold">Excuse</button>
              </form>
            )}
          </div>
        ))}
      {Object.keys(overrides).length > 0 && (
        <div className={`${pad} py-2 text-[12px] text-muted-foreground`}>
          <div className="mb-1 text-[11px] font-bold">Excused by the Commissioner</div>
          {Object.entries(overrides).map(([k, o]: any) => { const [fid, ...rest] = k.split(":"); const code = rest.join(":"); return <div key={k} className="flex items-center justify-between py-0.5"><span>{fname(fid)}: {code.split(":")[0].replace(/_/g, " ")}, {o.reason}{o.until ? ` (until ${o.until})` : ""}</span>{isCommissioner && <button type="button" className="text-[11px] underline" onClick={() => override(fid, code, true)}>Remove</button>}</div>; })}
        </div>
      )}
      {isCommissioner && <EnforcementEditor leagueId={leagueId} current={data?.enforcement} pad={pad} onSaved={() => invalidateLeague(qc, leagueId)} />}
      {isCommissioner && (
        <div className={`${pad} border-t border-border py-2`}>
          <div className="flex items-center gap-2"><input type="month" className={`${smallInputCls} w-40`} value={month} onChange={(e) => setMonth(e.target.value)} /><SmallButton variant="outline" onClick={() => setShowReport((s) => !s)}>{showReport ? "Hide Report" : "Commissioner Report"}</SmallButton></div>
          {showReport && report.data && (
            <div className="mt-2 text-[13px]">
              <div>{report.data.totals.adds} adds, {report.data.totals.drops} drops, {report.data.totals.waiverAwards} waiver awards of {report.data.totals.waiverClaims} claims, {report.data.totals.tradesExecuted} trades executed of {report.data.totals.tradesProposed} proposed ({report.data.totals.tradesVetoed} vetoed), {report.data.totals.commissionerEdits} commissioner edits, {report.data.totals.overrides} overrides and reversals.</div>
              {report.data.byTeam.length > 0 && <div className="mt-1 text-muted-foreground">Most active: {report.data.byTeam.slice(0, 5).map((t: any) => `${fname(t.franchiseId)} (${t.adds} adds, ${t.drops} drops, ${t.trades} trades)`).join("; ")}.</div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Commissioner: what happens to a team with each kind of problem. Notify is the default, except
 * the reserve spot problems (a healthy player on the IL, a graduated one in the minors, a lapsed NA or taxi
 * player), which block moves by default after their grace days.
 */
function EnforcementEditor({ leagueId, current, pad, onSaved }: { leagueId: string; current: any; pad: string; onSaved: () => void }) {
  const { toast } = useToolToast();
  const [modes, setModes] = useState<Record<string, EnforcementMode> | null>(null);
  const [allowIllegal, setAllowIllegal] = useState<boolean | null>(null);
  const [penalty, setPenalty] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Each row is a label for its control, which the words name (W028), so the (i) inside only opens its tip.
  const uid = useId();
  const allowId = `${uid}-allow`, penaltyId = `${uid}-penalty`;
  const m: Record<string, EnforcementMode> = modes ?? current?.modes ?? {};
  const allow = allowIllegal ?? current?.allowIllegal === true;
  const pts = penalty ?? String(current?.penaltyPoints ?? DEFAULT_PENALTY_POINTS);
  const modeOf = (k: LegalityIssueKind): EnforcementMode => m[k] ?? defaultModeFor(k);
  const usesPenalty = LEGALITY_ISSUE_KINDS.some((k) => modeOf(k) === "points_penalty");
  // A save that would take the league out of the Open (Allow Illegal Moves is off FanRanked Standard) is held by the
  // server with the Settings warning; Change Anyway sends it again, confirmed (GrandPrizeRuleWarning.tsx).
  const hold = useGrandPrizeHold((e) => toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }));
  const save = async () => {
    setBusy(true);
    try {
      await hold.run(async (confirm) => {
        await apiRequest("POST", `/api/hosted/leagues/${leagueId}/legality/enforcement`, { enforcement: Object.fromEntries(LEGALITY_ISSUE_KINDS.map((k) => [k, modeOf(k)])), allowIllegal: allow, penaltyPoints: Number(pts) || DEFAULT_PENALTY_POINTS, ...(confirm ? { confirmGrandPrize: true } : {}) });
        toast({ title: "Enforcement saved" });
        setModes(null); setAllowIllegal(null); setPenalty(null);
        onSaved();
      });
    } finally { setBusy(false); }
  };
  return (
    <div className={`${pad} border-t border-border py-3`}>
      <div className="text-[13px] font-bold">Illegal Roster Enforcement<InfoTip k="illegalRosterMode" /></div>
      <div className="mb-2 text-[12px] text-muted-foreground">What happens to a team with each kind of problem. The morning check applies it; a waiver above skips it for that team.</div>
      <div className="mb-2 text-[12px] text-muted-foreground">Reserve Spot Rule<InfoTip k="reserveSpotRule" />: a player goes into an IL, minors, NA or taxi spot only if he qualifies and the team has an open spot. If he stops qualifying and is still there after the grace days (set under Injured List and Minors Spots), the choice below applies at once to every add, drop, trade and claim. Block Moves still lets the team drop him, or drop someone to make room for him.</div>
      <div className="grid gap-x-6 sm:grid-cols-2">
        {LEGALITY_ISSUE_KINDS.map((k) => (
          <label key={k} className="flex min-h-[40px] items-center justify-between gap-2 border-b border-border/70 py-1 text-[13px]">
            <span className="min-w-0">{LEGALITY_ISSUE_LABELS[k]}</span>
            <select value={modeOf(k)} onChange={(e) => setModes({ ...m, [k]: e.target.value as EnforcementMode })} className="h-8 shrink-0 rounded-md border border-border bg-background px-2 text-xs" title={ENFORCEMENT_HELP[modeOf(k)]}>
              {modesFor(k).map((mode) => <option key={mode} value={mode}>{ENFORCEMENT_LABELS[mode]}</option>)}
            </select>
          </label>
        ))}
      </div>
      <div className="mt-2 grid gap-1 text-[12px] text-muted-foreground">{ENFORCEMENT_MODES.filter((mode) => mode !== "notify").map((mode) => <div key={mode}><b className="text-foreground">{ENFORCEMENT_LABELS[mode]}:</b> {ENFORCEMENT_HELP[mode]}</div>)}</div>
      <label htmlFor={allowId} className="mt-3 flex items-start gap-2 text-[13px]">
        <input id={allowId} aria-labelledby={`${allowId}-words`} type="checkbox" className="mt-0.5" checked={allow} onChange={(e) => setAllowIllegal(e.target.checked)} />
        <span><b id={`${allowId}-words`}>Allow Illegal Moves</b><InfoTip k="allowIllegalMoves" /><span className="block text-[12px] text-muted-foreground">Adds, claims and trades that break the roster limit, the rookie rule or the limit from one MLB team go through; the enforcement above takes over. Off: those moves are refused.</span></span>
      </label>
      {usesPenalty && (
        <label htmlFor={penaltyId} className="mt-2 flex items-center gap-2 text-[13px]">
          <span><span id={`${penaltyId}-words`}>Points Penalty per Day</span><InfoTip k="penaltyPoints" /></span>
          <input id={penaltyId} aria-labelledby={`${penaltyId}-words`} type="number" min={1} max={1000} step={0.5} value={pts} onChange={(e) => setPenalty(e.target.value)} className={`${smallInputCls} w-20`} />
        </label>
      )}
      <div className="mt-3"><SmallButton disabled={busy || hold.busy} onClick={save}>Save Enforcement</SmallButton></div>
      {hold.dialog}
    </div>
  );
}
