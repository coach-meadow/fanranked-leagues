/**
 * Rank By, in the Front Office: the manager
 * picks what one extra column on a list of players shows and sorts by: the dynasty consensus, the FanRanked staff
 * board, one of his own boards, last season's dollars, Frank's next season. The numbers are the server's
 * (server/hosted/rankMetrics.ts); the choice stays in the browser under the key the old tab used, so nobody's pick is lost.
 */
import { useState } from "react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";
import { fmtDollarTenths } from "../numbers";

export interface RankOption { key: string; label: string; short: string; kind: "rank" | "dollars"; note?: string }
export interface RankMetricsPayload { options: RankOption[]; byPlayer: Record<string, Record<string, number>>; boardsUrl: string }

const RANK_KEY = "fr.dynasty.rankBy";

export interface Ranker {
  opt: RankOption | null;
  /** The column's header ("Consensus", "My Board"). */
  head: string;
  /** His number as it prints: "#12", "$31.5", "-". */
  show: (playerId: string) => string;
  /** His number as a phrase on a player row (the hosted phone's keeper rows): "Consensus Rank 4", "Staff Rank 12",
   *  "2027 Proj $31.5"; null without a figure. */
  text: (playerId: string) => string | null;
  /** What the column sorts by, the best first on the first click (a rank is turned over so the lowest leads). */
  sv: (playerId: string) => number | null;
  pick: (key: string) => void;
}

/** A short name that already ends in Rank is not doubled ("Staff Rank 12"); "2027 Proj $" with $31.5 reads "2027 Proj $31.5". */
export function rankPhrase(opt: Pick<RankOption, "short" | "kind">, v: number): string {
  if (opt.kind === "dollars") return `${opt.short.replace(/\s*\$$/, "")} ${fmtDollarTenths(v)}`;
  return `${/\brank$/i.test(opt.short) ? opt.short : `${opt.short} Rank`} ${v}`;
}

/** The manager's Rank By choice over the page's metrics; `opt` is null when the page has none. */
export function useRankBy(metrics: RankMetricsPayload | null | undefined): Ranker {
  const [key, setKey] = useState<string>(() => { try { return localStorage.getItem(RANK_KEY) ?? "consensus"; } catch { return "consensus"; } });
  const opts = metrics?.options ?? [];
  const opt = opts.find((o) => o.key === key) ?? opts[0] ?? null;
  const read = (id: string): number | null => (opt ? metrics?.byPlayer[id]?.[opt.key] ?? null : null);
  return {
    opt, head: opt?.short ?? "",
    show: (id) => { const v = read(id); return v == null || !opt ? "-" : opt.kind === "dollars" ? fmtDollarTenths(v) : `#${v}`; },
    text: (id) => { const v = read(id); return v == null || !opt ? null : rankPhrase(opt, v); },
    sv: (id) => { const v = read(id); return v == null || !opt ? null : opt.kind === "rank" ? -v : v; },
    pick: (k) => { setKey(k); try { localStorage.setItem(RANK_KEY, k); } catch { /* private window */ } },
  };
}

/** The selector: what the extra column shows, the option's own note, and the way to the manager's boards. */
export function RankBy({ metrics, rk, phone }: { metrics: RankMetricsPayload | null | undefined; rk: Ranker; phone?: boolean }) {
  if (!metrics?.options.length || !rk.opt) return null;
  const mine = metrics.options.some((o) => o.key.startsWith("board:"));
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-muted-foreground", phone && "w-full")} data-testid="fo-rank-by">
      <label className={cn("inline-flex items-center gap-1.5", phone && "w-full")}>Rank By
        <select value={rk.opt.key} onChange={(e) => rk.pick(e.target.value)} aria-label="Rank By" className={cn("rounded-md border border-[#d5dae0] bg-background px-2 text-[12px] font-semibold text-foreground dark:border-border", phone ? "h-11 min-w-0 flex-1" : "h-7")}>
          {metrics.options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
        </select>
      </label>
      <Link href={metrics.boardsUrl} className="font-semibold text-secondary underline-offset-2 hover:underline dark:text-foreground">{mine ? "Edit My Boards" : "Make Your Own Board"}</Link>
    </span>
  );
}
