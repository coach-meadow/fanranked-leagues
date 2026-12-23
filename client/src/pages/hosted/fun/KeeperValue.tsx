/**
 * My Team's keeper values:
 *  - KeeperValueView: the Team tab's Keeper Value view (desktop), one table of the roster with this season's salary or
 *    round, $ Earned, and next season's keeper cost, Frank's value and the surplus, and a team total row;
 *  - SalaryCommittedCard and BestKeepsCard: the desktop rail's cards (kept salary per season against the cap in a
 *    salary cap league; the three keeps worth the most over their cost);
 *  - KeeperValueSection: the phone's collapsible list of the same rows.
 * Every number and word comes from GET /keeper-outlook?team= (shared/hosted/keeperOutlook.ts); this file lays it out.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { TeamBadge } from "@/components/ui/team-badge";
import type { KeeperOutlookPayload, TeamOutlookPayload, CommittedChart } from "@shared/hosted/keeperOutlook";
import { Card, CardHead } from "./DesktopShell";
import { Loading, LoadError, HIT_ROW } from "./AppShell";
import { PlayerName } from "./PlayerCard";
import { toneBold } from "./keeperTone";

const keeperValueKey = (leagueId: string, franchiseId: string | null | undefined) => `/api/hosted/leagues/${leagueId}/keeper-outlook${franchiseId ? `?team=${encodeURIComponent(franchiseId)}` : ""}`;

/** One read per team, shared by the view, the rail cards and the phone section. */
function useKeeperValue(leagueId: string, franchiseId: string | null | undefined) {
  const q = useQuery<KeeperOutlookPayload>({ queryKey: [keeperValueKey(leagueId, franchiseId)], staleTime: 5 * 60_000 });
  const team = q.data && q.data.available && "team" in q.data ? (q.data as TeamOutlookPayload) : null;
  return { q, team };
}

/** The Team tab's Keeper Value view (desktop): the roster as the board lays it out, most surplus first. */
export function KeeperValueView({ leagueId, franchiseId }: { leagueId: string; franchiseId: string | null | undefined }) {
  const { q, team: d } = useKeeperValue(leagueId, franchiseId);
  if (q.isLoading) return <Loading pad="px-6" />;
  if (q.error) return <LoadError pad="px-6" error={q.error} retry={() => q.refetch()} />;
  if (!d) return <div className="px-6 py-4 text-[13px] text-muted-foreground">This league keeps nobody, so there are no keeper values to show.</div>;
  const t = d.team;
  const h = t.heads;
  const th = "whitespace-nowrap px-2.5 py-2 text-right font-semibold";
  // The next season's columns read a step lighter than this season's, as on the board.
  const next = "bg-secondary/85";
  return (
    <div className="px-6 pb-4 pt-3" data-testid="keeper-value-view">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="font-display text-[22px] leading-none">Keeper Value</span>
        {t.capLine && <span className="text-[12px] text-muted-foreground" data-testid="keeper-value-cap">{t.capLine}</span>}
      </div>
      <div className="mt-2.5 overflow-x-auto rounded-[10px] border border-border bg-card">
        <table className="w-full border-collapse text-[13px] tabular-nums">
          <thead>
            <tr className="bg-secondary text-[11.5px] text-secondary-foreground">
              <th className="w-[52px] px-2.5 py-2 text-left font-semibold">Pos</th>
              <th className="px-2.5 py-2 text-left font-semibold">Player</th>
              {h.now && <th className={th}>{h.now}</th>}
              <th className={th}>{h.earned}</th>
              {h.cost && <th className={`${th} ${next}`}>{h.cost}</th>}
              <th className={`${th} ${next}`}>{h.value}</th>
              {h.surplus && <th className={`${th} ${next}`}>{h.surplus}</th>}
              {h.total7 && <th className={`${th} ${next}`}>{h.total7}</th>}
            </tr>
          </thead>
          <tbody>
            {t.rows.map((r, i) => (
              <tr key={r.playerId} className={`border-t border-border/60 ${i % 2 ? "bg-muted/30" : ""}`}>
                <td className="px-2.5 py-1.5 text-left align-middle">
                  <span className="inline-flex h-6 min-w-[34px] items-center justify-center rounded-[5px] border border-border px-1 text-[11px] font-bold text-primary">{r.minors ? "MiLB" : r.pos || "-"}</span>
                </td>
                <td className="px-2.5 py-1.5 text-left">
                  <PlayerName id={r.playerId} name={r.name} noTouchTarget className="whitespace-nowrap font-bold text-primary hover:underline" />
                  <div className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-[11px] text-muted-foreground">{r.mlb && <TeamBadge team={r.mlb} />}<span>{[r.pos, r.how, r.minors ? "Minors" : null].filter(Boolean).join(" · ")}</span></div>
                </td>
                {h.now && <td className="whitespace-nowrap px-2.5 py-1.5 text-right">{r.now}</td>}
                <td className="whitespace-nowrap px-2.5 py-1.5 text-right">{r.earned}</td>
                {h.cost && <td className="whitespace-nowrap px-2.5 py-1.5 text-right">{r.cost}{r.costSub && <span className="block text-[11px] text-muted-foreground">{r.costSub}</span>}</td>}
                <td className="whitespace-nowrap px-2.5 py-1.5 text-right">{r.value}</td>
                {h.surplus && <td className={`whitespace-nowrap px-2.5 py-1.5 text-right ${toneBold(r.tone)}`}>{r.surplus}</td>}
                {h.total7 && <td className="whitespace-nowrap px-2.5 py-1.5 text-right">{r.total7}</td>}
              </tr>
            ))}
            <tr className="border-t-2 border-border font-bold">
              <td colSpan={2} className="px-2.5 py-2 text-left">{t.total.label}</td>
              {h.now && <td className="whitespace-nowrap px-2.5 py-2 text-right">{t.total.now}</td>}
              <td className="whitespace-nowrap px-2.5 py-2 text-right">{t.total.earned}</td>
              {h.cost && <td className="whitespace-nowrap px-2.5 py-2 text-right">{t.total.cost}</td>}
              <td className="whitespace-nowrap px-2.5 py-2 text-right">{t.total.value}</td>
              {h.surplus && <td className={`whitespace-nowrap px-2.5 py-2 text-right ${toneBold(t.total.tone)}`}>{t.total.surplus}</td>}
              {h.total7 && <td className="whitespace-nowrap px-2.5 py-2 text-right">{t.total.total7}</td>}
            </tr>
          </tbody>
        </table>
      </div>
      <div className="mt-2 text-[12px] leading-snug text-muted-foreground">{t.note}</div>
    </div>
  );
}

/** Round, readable steps for the bars' axis: 0 and up to four more, past the tallest bar and the cap. */
function axisSteps(top: number): number[] {
  const raw = Math.max(1, top) / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  return Array.from({ length: Math.ceil(top / step) + 1 }, (_, i) => i * step);
}

/** Kept salary per season as bars against the team's cap line (the board's SVG, drawn from the server's bars). */
function CommittedBars({ c }: { c: CommittedChart }) {
  const W = 288, H = 220, left = 40, right = 6, top = 16, base = 192;
  const caps = c.bars.map((b) => b.cap ?? 0);
  const steps = axisSteps(Math.max(...c.bars.map((b) => b.amount), ...caps) * 1.08);
  const max = steps[steps.length - 1] || 1;
  const y = (v: number) => base - (v / max) * (base - top);
  const slot = (W - left - right) / c.bars.length;
  const bw = Math.min(40, slot * 0.62);
  const flatCap = caps.every((x) => x === caps[0]) && c.bars[0]?.cap != null;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={c.summary} className="mt-2 block max-w-full">
      {steps.map((s) => (
        <g key={s}>
          <line x1={left} x2={W - right} y1={y(s)} y2={y(s)} stroke="hsl(var(--border))" strokeWidth={1} />
          <text x={left - 6} y={y(s) + 4} textAnchor="end" fontSize={11} fill="hsl(var(--muted-foreground))">{`$${s}`}</text>
        </g>
      ))}
      {c.bars.map((b, i) => {
        const cx = left + slot * i + slot / 2;
        const h = Math.max(0, base - y(b.amount));
        const x = cx - bw / 2, r = Math.min(4, h);
        return (
          <g key={b.season} tabIndex={0} aria-label={`${b.season}: ${b.label}${b.over != null ? `, $${b.over} over the cap` : ""}`} className="outline-none focus-visible:opacity-80">
            <title>{`${b.season}: ${b.label}${b.capLabel ? ` of ${b.capLabel}` : ""}`}</title>
            <path d={`M${x} ${base} V${base - h + r} a${r} ${r} 0 0 1 ${r} ${-r} H${x + bw - r} a${r} ${r} 0 0 1 ${r} ${r} V${base} Z`} fill="var(--keeper-cost)" />
            <text x={cx} y={base - h - 5} textAnchor="middle" fontSize={11.5} fontWeight={700} fill="hsl(var(--foreground))">{b.label}</text>
            <text x={cx} y={base + 18} textAnchor="middle" fontSize={11} fill="hsl(var(--muted-foreground))">{b.season}</text>
            {!flatCap && b.cap != null && <line x1={cx - slot / 2 + 4} x2={cx + slot / 2 - 4} y1={y(b.cap)} y2={y(b.cap)} stroke="hsl(var(--foreground))" strokeWidth={1.5} />}
          </g>
        );
      })}
      {flatCap && <line x1={left} x2={W - right} y1={y(caps[0])} y2={y(caps[0])} stroke="hsl(var(--foreground))" strokeWidth={1.5} />}
      {c.bars[0]?.capLabel && <text x={left + 4} y={y(caps[0]) - 5} fontSize={11} fontWeight={600} fill="hsl(var(--foreground))">{`Cap ${c.bars[0].capLabel}`}</text>}
    </svg>
  );
}

/** The rail's Salary Committed by Season (a salary cap league): what keeping the roster costs each season, against the cap. */
export function SalaryCommittedCard({ leagueId, franchiseId }: { leagueId: string; franchiseId: string }) {
  const { team: d } = useKeeperValue(leagueId, franchiseId);
  const c = d?.team.committed;
  if (!c) return null;
  return (
    <Card>
      <CardHead title="Salary Committed by Season" pad="px-4" />
      <div className="px-4 pb-3 pt-2">
        <div className="text-[12px] text-muted-foreground">{c.caption}</div>
        <CommittedBars c={c} />
        <div className="mt-1.5 text-[12.5px] leading-snug text-foreground/80">{c.line}</div>
      </div>
    </Card>
  );
}

/** The rail's Best Keeps: the three players worth the most over what keeping them costs, and the way to the Keepers desk. */
export function BestKeepsCard({ leagueId, franchiseId, onDesk }: { leagueId: string; franchiseId: string; onDesk?: () => void }) {
  const { team: d } = useKeeperValue(leagueId, franchiseId);
  if (!d || d.kind === "values") return null;
  const best = d.team.bestKeeps;
  return (
    <Card>
      <CardHead title="Best Keeps" pad="px-4" right={<span className="text-[11px] text-muted-foreground">{d.seasons[0]} Keeper Surplus</span>} />
      <div className="px-4 pb-3 pt-2">
        {best.length === 0 ? <div className="text-[13px] text-muted-foreground">Nobody on this roster is worth more than his keeper cost next season.</div> : (
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 text-[13px]">
            {best.map((b) => <div key={b.playerId} className="contents"><PlayerName id={b.playerId} name={b.name} noTouchTarget className="whitespace-nowrap text-left hover:underline" /><b className="text-right tabular-nums text-primary">{b.surplus}</b></div>)}
          </div>
        )}
        {onDesk && <button type="button" onClick={onDesk} className="mt-2.5 text-[13px] font-bold text-primary hover:underline">Open the Keepers Desk</button>}
      </div>
    </Card>
  );
}

/**
 * The phone's Keeper Value, closed by default under the roster like the Outlook: each player on two lines (his name and
 * the surplus, then the cost now, next season's cost and value), the team total, and the committed line.
 */
export function KeeperValueSection({ leagueId, franchiseId }: { leagueId: string; franchiseId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t border-border">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left" aria-expanded={open}>
        <span><span className="font-display text-[18px] leading-none">Keeper Value</span><span className="ml-2 text-[12px] text-muted-foreground">Cost, Value and Surplus Next Season</span></span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <KeeperValuePhoneList leagueId={leagueId} franchiseId={franchiseId} />}
    </div>
  );
}

export function KeeperValuePhoneList({ leagueId, franchiseId }: { leagueId: string; franchiseId: string }) {
  const { q, team: d } = useKeeperValue(leagueId, franchiseId);
  if (q.isLoading) return <Loading />;
  if (q.error) return <LoadError error={q.error} retry={() => q.refetch()} />;
  if (!d) return <div className="px-4 pb-3 text-[12.5px] text-muted-foreground">This league keeps nobody, so there are no keeper values to show.</div>;
  const t = d.team;
  const h = t.heads;
  const priced = !!h.surplus;
  const detail = (r: { now: string | null; cost: string | null; costSub: string | null; value: string; total7: string | null }) => [
    h.now && r.now ? `${r.now} now` : null,
    priced ? `${r.cost}${r.costSub ? ` (${r.costSub})` : ""} in ${d.seasons[0]}` : null,
    `${r.value} next season`,
    !priced && r.total7 ? `${r.total7} over seven` : null,
  ].filter(Boolean).join(" · ");
  return (
    <div className="pb-3">
      {t.capLine && <div className="px-4 pb-1.5 text-[11.5px] text-muted-foreground">{t.capLine}</div>}
      {t.rows.map((r) => (
        <div key={r.playerId} className="border-b border-border/60 px-4 py-2">
          <div className="flex items-baseline justify-between gap-3">
            <PlayerName id={r.playerId} name={r.name} noTouchTarget className={`${HIT_ROW} whitespace-nowrap text-[13.5px] font-bold text-primary`} />
            <span className={`shrink-0 text-[13px] tabular-nums ${priced ? toneBold(r.tone) : "font-semibold"}`}>{priced ? r.surplus : r.value}</span>
          </div>
          <div className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">{detail(r)}</div>
        </div>
      ))}
      <div className="flex items-baseline justify-between gap-3 px-4 py-2 text-[13px] font-bold">
        <span>{t.total.label}</span>
        <span className={`tabular-nums ${priced ? toneBold(t.total.tone) : ""}`}>{priced ? t.total.surplus : t.total.value}</span>
      </div>
      {t.committed && <div className="px-4 pb-1 text-[12px] leading-snug text-muted-foreground">{t.committed.line}</div>}
      <div className="px-4 text-[11px] leading-snug text-muted-foreground">{t.note}</div>
    </div>
  );
}
