/**
 * Trade report navigation: the per-trade report lives at the
 * league's own URL with ?report=<trade id>, so a report can be shared and the
 * phone's Back closes it. The league shell reads the param and provides
 * `open`; an Analyze button anywhere inside (the Trades panel, the ledger, an
 * imported season's moves) calls it, and renders nothing in a shell that has
 * no report. The value mode rides along as ?mode=, so the report
 * opens on the view the list was showing and a shared link keeps it.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { BarChart3 } from "lucide-react";
import { VALUE_MODES, VALUE_MODE_HINT, VALUE_MODE_LABEL, valueModeOf, type Mode } from "@shared/hosted/tradeHistoryWalk";
import { historyRouteFrom, historySearch, withoutReport } from "./historyRoute";

const REPORT_PARAM = "report";
const MODE_PARAM = "mode";
const search = () => { try { return new URLSearchParams(window.location.search); } catch { return null; } };
const read = () => search()?.get(REPORT_PARAM) ?? null;
const readMode = () => valueModeOf(search()?.get(MODE_PARAM));
const readNoPicks = () => { try { return !historyRouteFrom(window.location.search).picks; } catch { return false; } };

/** `href` with this report open, in `mode` when given. A null `tradeId` closes the report (withoutReport): the mode goes
 *  with it, except over League History's Trades view, whose filter it also is. */
export function reportUrl(href: string, tradeId: string | null, mode?: Mode): string {
  const u = new URL(href);
  if (!tradeId) { u.search = withoutReport(u.search); return u.toString(); }
  u.searchParams.set(REPORT_PARAM, tradeId);
  if (mode) u.searchParams.set(MODE_PARAM, mode); else u.searchParams.delete(MODE_PARAM);
  return u.toString();
}

/** The report open in the address bar, and open / close that keep history in step. */
export function useTradeReportParam(): { id: string | null; open: (tradeId: string, mode?: Mode) => void; close: () => void; dismiss: () => void } {
  const [id, setId] = useState<string | null>(read);
  useEffect(() => {
    const onPop = () => setId(read());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const open = (tradeId: string, mode?: Mode) => {
    try {
      window.history.pushState({ ...(window.history.state ?? {}), tradeReport: true }, "", reportUrl(window.location.href, tradeId, mode));
    } catch { /* no history */ }
    setId(tradeId);
    window.scrollTo({ top: 0 });
  };
  const close = () => {
    try {
      if (window.history.state?.tradeReport) { window.history.back(); return; }
      window.history.replaceState(window.history.state, "", reportUrl(window.location.href, null));
    } catch { /* no history */ }
    setId(null);
  };
  /** Leave the report for another tab: the param goes without a history step. */
  const dismiss = () => {
    if (!read()) { setId(null); return; }
    try { window.history.replaceState(window.history.state, "", reportUrl(window.location.href, null)); } catch { /* no history */ }
    setId(null);
  };
  return { id, open, close, dismiss };
}

/** The open report's value mode, from the address bar (the default when it names none); a change replaces the
 *  address without a history step, so Back still closes the report. */
export function useReportMode(): [Mode, (m: Mode) => void] {
  const [mode, setModeState] = useState<Mode>(readMode);
  useEffect(() => {
    const onPop = () => setModeState(readMode());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const setMode = (m: Mode) => {
    setModeState(m);
    try { window.history.replaceState(window.history.state, "", reportUrl(window.location.href, read(), m)); } catch { /* no history */ }
  };
  return [mode, setMode];
}

/** Leave Out Draft Picks, as the Trades list behind the report has it: a report opened from that list counts what the
 *  list counts; one opened anywhere else counts the picks. Changing it on the report changes the report
 *  only: Back returns to the list as it was.
 */
export function useReportPicks(): [boolean, (noPicks: boolean) => void] {
  const [noPicks, setState] = useState<boolean>(readNoPicks);
  useEffect(() => {
    const onPop = () => setState(readNoPicks());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const set = (v: boolean) => {
    setState(v);
    try {
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${reportPicksSearch(window.location.search, v)}${window.location.hash}`);
    } catch { /* no history */ }
  };
  return [noPicks, set];
}

/** `search` with Leave Out Draft Picks set on the report: the hub's place read and written back with only `picks`
 *  changed, so every other part of the link (the report, the mode, the season, the team) survives. */
export function reportPicksSearch(search: string, noPicks: boolean): string {
  return historySearch(search, { ...historyRouteFrom(search), picks: !noPicks });
}

/** Where a report link goes, for a copyable address. */
export function reportHref(tradeId: string, mode?: Mode): string {
  try { return reportUrl(window.location.href, tradeId, mode); } catch { return `?${REPORT_PARAM}=${encodeURIComponent(tradeId)}${mode ? `&${MODE_PARAM}=${mode}` : ""}`; }
}

type OpenFn = (tradeId: string, mode?: Mode) => void;
const OpenReport = createContext<OpenFn | null>(null);

export function TradeReportProvider({ open, children }: { open: OpenFn; children: ReactNode }) {
  return <OpenReport.Provider value={open}>{children}</OpenReport.Provider>;
}

export function useOpenTradeReport(): OpenFn | null {
  return useContext(OpenReport);
}

/** "Analyze" on a trade: opens its report, in `mode` when the caller is showing one. Nothing outside a shell that
 *  shows reports. */
export function AnalyzeButton({ tradeId, mode, className = "" }: { tradeId: string | null | undefined; mode?: Mode; className?: string }) {
  const open = useOpenTradeReport();
  if (!open || !tradeId) return null;
  return (
    <a href={reportHref(tradeId, mode)} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); open(tradeId, mode); }}
      className={`inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[12px] font-semibold text-foreground hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${className}`}>
      <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />Analyze
    </a>
  );
}

/** The two modes' names and what each counts live with the modes (shared/hosted/tradeHistoryWalk.ts). */
export { VALUE_MODE_LABEL, VALUE_MODE_HINT };

/** The one mode switch, in the shared order (League History and the trade report, Oct 14 2026). On the phone
 *  (`full`) the two halves share the width. */
export function ValueModeToggle({ value, onChange, full = false, className = "" }: { value: Mode; onChange: (m: Mode) => void; full?: boolean; className?: string }) {
  return (
    <div className={`${full ? "flex w-full" : "inline-flex max-w-full"} rounded-md border border-border bg-background p-[3px] ${className}`} role="group" aria-label="Value Counted">
      {VALUE_MODES.map((k) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)} className={`${full ? "min-w-0 flex-1 px-2 py-2" : "px-3 py-1.5"} rounded text-[13px] font-semibold leading-tight focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${value === k ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:text-foreground"}`}>{VALUE_MODE_LABEL[k]}</button>
      ))}
    </div>
  );
}

/** The Value Counted head: its title, what the chosen mode counts, and the switch; the League History list and the
 *  trade report both open with it. `children` go under it (the list's season and picks filters, the
 *  report's accuracy). On the phone the list draws it as a full-width band; `framed` keeps the card there (the report).
 */
export function ValueCounted({ value, onChange, compact, framed = !compact, children }: { value: Mode; onChange: (m: Mode) => void; compact: boolean; framed?: boolean; children?: ReactNode }) {
  return (
    <div className={framed ? `rounded-[9px] border border-border bg-background ${compact ? "p-3" : "px-6 py-3"}` : "bg-background px-4 pb-3 pt-2"}>
      <div className={`flex ${compact ? "flex-col gap-2" : "flex-wrap items-center justify-between gap-x-6 gap-y-2"}`}>
        <div className="min-w-0">
          <h2 className={`font-display leading-none ${compact ? "text-[20px]" : "text-[22px]"}`}>Value Counted</h2>
          <p className="mt-1 max-w-[62ch] text-[12px] leading-snug text-muted-foreground">{VALUE_MODE_HINT[value]}</p>
        </div>
        <ValueModeToggle value={value} onChange={onChange} full={compact} />
      </div>
      {children}
    </div>
  );
}

/** Exact: While on Their Roster from every day's real lineups and known picks. Estimated: the report says why. */
export function AccuracyTag({ kind }: { kind: "exact" | "estimated" }) {
  return <span title={kind === "exact" ? "Counted from each day's real lineups" : "Partly estimated; the trade's report says why"} className={`inline-flex h-5 items-center rounded px-1.5 text-[11px] font-semibold ${kind === "exact" ? "bg-success/10 text-success" : "bg-muted text-muted-foreground"}`}>{kind === "exact" ? "Exact" : "Estimated"}</span>;
}
