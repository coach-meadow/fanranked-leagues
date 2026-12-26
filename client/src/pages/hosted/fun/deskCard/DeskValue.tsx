/**
 * The desktop hosted card's Value tab: the four figures, his seasons past and
 * ahead as bars beside the same seasons in a table, then this season's rolling value across the full width. The reads
 * and every figure are the other card's (cardTabs/ValueTab.tsx, shared/hosted/cardValue.ts; the rolling chart's points
 * and words come from PlayerProfile.tsx useValueTrend).
 */
import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { ValueBar } from "@shared/hosted/cardValue";
import { fmtDay, Loading, LoadError } from "../AppShell";
import { useCardValue } from "../cardTabs/ValueTab";
import { KeyMark, Segmented } from "../leagueFrame";
import { money, TIER_NAME, useValueTrend } from "../PlayerProfile";
import { labelAnchor, nearestPoint, tierBands, tierOf, trendDomain } from "../valueTrendChart";
import { AXIS, CardTable, Figures, MUTED_LINE, NAVY_TEXT, Sec, TWO_COL } from "./parts";

const INK = "hsl(var(--foreground))", MUTED = "hsl(var(--muted-foreground))", SURFACE = "hsl(var(--background))";

export function DeskValue({ d, careerUrl, frankUrl, trendUrl }: { d: any; careerUrl: string; frankUrl: string; trendUrl: string }) {
  const { careerQ, frankQ, model, loading } = useCardValue(d, careerUrl, frankUrl);
  const ageOf = new Map(model.bars.map((b) => [b.season, b.age]));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5" data-testid="card-tab-value">
      <Figures items={model.tiles} />
      <div className={TWO_COL}>
        <Sec title="Past and Future Value" info={<><KeyMark className="h-[11px] w-[11px] rounded-[2px] bg-secondary dark:bg-[#7F95BD]">Actual</KeyMark><KeyMark className="h-[11px] w-[11px] rounded-[2px] bg-primary">Projected</KeyMark></>}>
          {frankQ.error && <LoadError pad="px-0" error={frankQ.error} retry={() => frankQ.refetch()} />}
          {careerQ.error && <LoadError pad="px-0" error={careerQ.error} retry={() => careerQ.refetch()} />}
          {model.bars.length ? <div className="pt-2"><Bars bars={model.bars} /></div> : loading ? <Loading pad="px-0" /> : <div className={MUTED_LINE}>No seasons to draw yet: he has no MLB season priced here and no projection.</div>}
        </Sec>
        <Sec title="Season by Season" info={<span>{model.note}</span>}>
          {model.rows.length ? <CardTable label="Value season by season" cols={[{ key: "season", label: "Season", w: "17%", right: false }, { key: "age", label: "Age", w: "11%", right: true }, { key: "source", label: "Source", w: "19%", right: false }, { key: "value", label: "Value", w: "17%", right: true }, { key: "rank", label: "Rank", w: "14%", right: true }, { key: "middle", label: "Middle Half", w: "22%", right: true }]}
            rows={model.rows.map((r) => { const g = r.source === "Projected" ? "text-primary" : ""; return { key: `${r.source}${r.season}`, cells: { season: { v: r.season, cls: `font-semibold ${g}` }, age: ageOf.get(r.season) ?? "-", source: { v: r.source, cls: g }, value: { v: r.value, cls: `font-semibold ${g}` }, rank: { v: r.rank, cls: g }, middle: r.middle } }; })} />
            : loading ? <Loading pad="px-0" /> : <div className={MUTED_LINE}>No seasons yet.</div>}
        </Sec>
      </div>
      <Rolling d={d} careerUrl={careerUrl} trendUrl={trendUrl} />
    </div>
  );
}

/** A bar a season, a season below replacement under the line. */
function Bars({ bars }: { bars: ValueBar[] }) {
  const W = 520, H = 330, top = 18, foot = 42;
  const hi = Math.max(1, ...bars.map((b) => b.dollars)) * 1.06, lo = Math.min(0, ...bars.map((b) => b.dollars)) * 1.6;
  const y = (v: number) => top + (1 - (v - lo) / (hi - lo)) * (H - top - foot);
  const w = (W - 10) / bars.length;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" className="block w-full" style={AXIS} aria-label={bars.map((b) => `${b.season} ${b.kind === "frank" ? "Projected" : "actual"} ${b.text}`).join(", ")}>
      {bars.map((b, i) => {
        const x = 5 + i * w, mid = x + w / 2, t = Math.min(y(0), y(b.dollars));
        return (
          <g key={`${b.kind}${b.season}`}>
            <rect x={x + w * 0.18} y={t} width={w * 0.64} height={Math.max(2, Math.abs(y(0) - y(b.dollars)))} rx={2} className={b.kind === "frank" ? "fill-primary" : "fill-secondary dark:fill-[#7F95BD]"} />
            <text x={mid} y={t - 6} textAnchor="middle" fontSize={12} fontWeight={600} fill={INK}>{b.text}</text>
            <text x={mid} y={H - 20} textAnchor="middle" fontSize={12} fontWeight={600} fill={INK}>{b.season}</text>
            {b.age != null && <text x={mid} y={H - 5} textAnchor="middle" fill={MUTED}>Age {b.age}</text>}
          </g>
        );
      })}
      <line x1={5} x2={W - 5} y1={y(0)} y2={y(0)} stroke={MUTED} strokeWidth={1} />
    </svg>
  );
}

const month = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });

function Rolling({ d, careerUrl, trendUrl }: { d: any; careerUrl: string; trendUrl: string }) {
  const leagueSeason: number | null = d.values?.dollars ?? null;
  const t = useValueTrend({ inSeason: true, trend: d.trend ?? { season: [], rolling: [] }, seasonValue: leagueSeason, careerPath: careerUrl, trendPath: trendUrl });
  const [touched, setTouched] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(1078);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((e) => { const w = Math.round(e[0]?.contentRect.width ?? 0); if (w > 0) setW(w); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { pts, tiers, last, best, worst, seasonValue, own } = t;
  const drawn = pts.length >= 2;
  const H = 300, x0 = 50, x1 = W - (tiers ? 128 : 16), top = 14, foot = 28;
  const { lo, hi } = trendDomain(pts.map((p) => p.v), tiers, seasonValue);
  const x = (i: number) => x0 + (drawn ? (i / (pts.length - 1)) * (x1 - x0) : 0);
  const y = (v: number) => top + (1 - (v - lo) / (hi - lo || 1)) * (H - top - foot);
  const months = Array.from(new Set(pts.map((p) => p.date.slice(0, 7)))).map((ym) => ({ ym, i: pts.findIndex((p) => p.date.startsWith(ym)) }));
  // The league's moves on the days they fall in this season, as the other card marks them.
  const marks = own && drawn ? (d.moves ?? []).map((m: any) => ({ m, i: pts.findIndex((p) => p.date >= m.date) })).filter((k: any) => k.i >= 0) : [];
  const stats = !drawn ? [] : [
    { label: own ? "Rank Now" : "Last Rank", value: last.r, note: "" }, { label: "Best", value: best.r, note: best.r != null ? fmtDay(best.date) : "" }, { label: "Worst", value: worst.r, note: worst.r != null ? fmtDay(worst.date) : "" },
    own ? { label: "Season", value: d.values?.rank ?? null, note: "" } : { label: "Games", value: null, text: String(t.rolling.length), note: "" },
  ];
  const onPoint = (e: PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); if (r.width > 0 && drawn) setTouched(nearestPoint(((e.clientX - r.left) / r.width) * W, x0, x1, pts.length)); };
  const tp = touched != null ? pts[touched] : undefined;
  return (
    <Sec title="In Season: Rolling Value" testId="card-in-season-value"
      info={<><span>What he has been worth over the games picked, as a full season in this league.</span>{tiers && <span>The dashed lines are cut where this league's roster slots fall.</span>}{seasonValue != null && <span>The dotted line is his season value, {money(seasonValue)}.</span>}{marks.length > 0 && <span>A navy dot is a league move.</span>}<span>Point at the chart to read any day.</span></>}
      right={<>
        {t.yearOptions.length > 0 && t.year != null && <select value={t.year} onChange={(e) => { t.setPicked(Number(e.target.value)); setTouched(null); }} aria-label="Season" data-testid="trend-year" className="h-[31px] rounded-md border border-border bg-background px-2 text-[12.5px] font-semibold text-foreground">{t.yearOptions.map((o) => <option key={o} value={o}>{o}</option>)}</select>}
        <Segmented label="Games counted" items={t.modes.map(([key, label]) => ({ key, label }))} active={t.mode} onChange={(m) => { t.setMode(m); setTouched(null); }} />
      </>}>
      <div ref={box} />
      {last && (
        <div className="flex flex-wrap items-end gap-x-[26px] gap-y-2 px-1 py-3">
          <div className="mr-auto">
            <div className={`font-display text-[34px] leading-none ${NAVY_TEXT}`}>{money(last.v)}</div>
            <div className="mt-1 text-[12px] text-muted-foreground">{tiers && last.r != null && <><b className="font-semibold text-primary">{TIER_NAME[t.nowTier]}</b>. </>}{t.what}</div>
          </div>
          {stats.map((s) => <div key={s.label} className="text-right"><div className="text-[12px] text-muted-foreground">{s.label}</div><div className={`font-display text-[22px] leading-[1.15] ${NAVY_TEXT}`}>{"text" in s ? s.text : s.value != null ? `#${s.value}` : "-"}</div><div className="min-h-[17px] text-[12px] text-muted-foreground">{s.note}</div></div>)}
        </div>
      )}
      {!drawn ? (t.empty && <div className={MUTED_LINE} data-testid="trend-empty">{t.empty}</div>) : (
        <div className="relative">
          <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" style={AXIS} role="img" aria-label="Value over the season against the league's tiers" onPointerMove={onPoint} onPointerDown={onPoint} onPointerLeave={() => setTouched(null)}>
            {tierBands(tiers, lo, hi).filter((b) => b.key !== "below").map((b) => (
              <g key={b.key}>
                <line x1={x0} x2={x1} y1={y(b.bottom)} y2={y(b.bottom)} stroke={b.key === "star" ? "hsl(var(--primary))" : MUTED} strokeOpacity={b.key === "star" ? 1 : 0.55} strokeDasharray="4 3" />
                <text x={x1 + 8} y={y(b.bottom) + 4} fill={MUTED}>{TIER_NAME[b.key]}, {b.cutoff}</text>
                <text x={x0 - 6} y={y(b.bottom) + 4} textAnchor="end" fill={MUTED}>{money(b.bottom)}</text>
              </g>
            ))}
            {seasonValue != null && t.mode !== "season" && <line x1={x0} x2={x1} y1={y(seasonValue)} y2={y(seasonValue)} stroke={MUTED} strokeWidth={1.25} strokeDasharray="1.5 4" strokeLinecap="round" />}
            <polyline points={pts.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ")} fill="none" className="stroke-secondary dark:stroke-foreground" strokeWidth={2.2} strokeLinejoin="round" />
            {marks.map(({ m, i }: any, k: number) => <circle key={k} cx={x(i)} cy={y(pts[i].v)} r={4.5} className="fill-secondary dark:fill-foreground" stroke={SURFACE} strokeWidth={2}><title>{`${fmtDay(m.date)}: ${m.text}`}</title></circle>)}
            <circle cx={x(pts.length - 1)} cy={y(last.v)} r={5} fill="hsl(var(--primary))" stroke={SURFACE} strokeWidth={2} />
            {months.map((m) => <text key={m.ym} x={x(m.i)} y={H - 6} textAnchor={labelAnchor(x(m.i), x0, x1)} fill={MUTED}>{month(m.ym)}</text>)}
            {tp && touched != null && <g><line x1={x(touched)} x2={x(touched)} y1={top} y2={H - foot} stroke={MUTED} strokeOpacity={0.6} /><circle cx={x(touched)} cy={y(tp.v)} r={4.5} className="fill-secondary dark:fill-foreground" stroke={SURFACE} strokeWidth={2} /></g>}
          </svg>
          {tp && touched != null && (
            <div className="pointer-events-none absolute w-[150px] rounded-md border border-border bg-popover px-2.5 py-1.5 text-[12px] shadow-md" style={{ left: Math.min(Math.max(x(touched) + 12, x0), x1 - 150), top: Math.min(y(tp.v) + 12, H - 90) }}>
              <div className="text-muted-foreground">{fmtDay(tp.date)}</div><b className="text-[14px]">{money(tp.v)}</b>
              {tp.r != null && <div>{tiers ? `${TIER_NAME[tierOf(tp.r, tiers)]}, #${tp.r}` : `#${tp.r}`}</div>}
            </div>
          )}
        </div>
      )}
    </Sec>
  );
}
