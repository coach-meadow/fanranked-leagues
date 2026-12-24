/**
 * Splits card for the baseball player page: platoon, venue, hand x venue,
 * All-Star halves and months, from Statcast pitch data. Every number and
 * every better/worse call comes from the server and shared/baseball/splits.ts;
 * this file only lays them out. Render it inside the page's Card.
 */
import { useEffect, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { playerKeys } from "@/hooks/queries/players";
import { useIsMobile } from "@/hooks/use-mobile";
import { SeasonPicker, SectionTitle } from "./shared";
import { CardTabs, LEAGUE_COL_MARK, LeagueCategoryKey } from "./cardControls";
import { SideScroll } from "./cardControls";
import {
  SPLIT_COLUMNS, SPLIT_MONTH_KEYS, SPLIT_MONTH_SHORT, SPLIT_STATS, SPLIT_STAT_ORDER,
  compareToSeason, isThinSplit, paPerHr, platoonLabels, splitGroups, splitStatValue, splitTone,
  type PlayerSplitsPayload, type SplitColumn, type SplitColumnSet, type SplitKey, type SplitLine, type SplitStat, type SplitsKind, type SplitsSeason,
} from "@shared/baseball/splits";

type ColSet = SplitColumnSet;

export const COL_SET_TABS: { key: ColSet; label: string }[] = [
  { key: "std", label: "Standard" },
  { key: "qual", label: "Quality" },
];

// ─── Formatting (display only) ────────────────────────────────────────────
const dash = "-";
const f3 = (v: number | null) => (v == null ? dash : v.toFixed(3).replace(/^0/, ""));
const f1 = (v: number | null) => (v == null ? dash : v.toFixed(1));
const int = (v: number | null) => (v == null ? dash : String(v));

interface Col {
  label: string;
  fmt: (r: SplitLine) => string;
  /** Colored against the season line (OPS / wOBA / xwOBA). */
  tone?: SplitStat;
  /** The value line field the column is for each side (shared/hosted/ledgerLines.ts categoryLineField), so the player
   *  card can mark the league's categories: a pitcher's line is what batters did against him. */
  stat?: Partial<Record<SplitsKind, string>>;
}

/** How each column format prints (the columns themselves: shared/baseball/splits.ts SPLIT_COLUMNS). */
const COL_FMT: Record<SplitColumn["format"], (v: number | null) => string> = { int, rate: f3, tenth: f1 };
const colsOf = (set: ColSet): Col[] =>
  SPLIT_COLUMNS[set].map((c) => ({ label: c.label, fmt: (r: SplitLine) => COL_FMT[c.format](r[c.key]), tone: c.tone, stat: c.stat }));
export const COLS: Record<ColSet, Col[]> = { std: colsOf("std"), qual: colsOf("qual") };

/** How each grid / chart stat prints, plus the month chart's minimum axis top. */
export const STAT_VIEW: Record<SplitStat, { fmt: (r: SplitLine) => string; tick: (v: number) => string; axisFloor: number }> = {
  ops: { fmt: (r) => f3(r.ops), tick: (v) => v.toFixed(1), axisFloor: 1 },
  avg: { fmt: (r) => f3(r.avg), tick: (v) => f3(v), axisFloor: 0.3 },
  obp: { fmt: (r) => f3(r.obp), tick: (v) => f3(v), axisFloor: 0.4 },
  slg: { fmt: (r) => f3(r.slg), tick: (v) => f3(v), axisFloor: 0.6 },
  hr: { fmt: (r) => String(r.hr), tick: (v) => String(Math.round(v)), axisFloor: 5 },
  woba: { fmt: (r) => f3(r.woba), tick: (v) => f3(v), axisFloor: 0.4 },
  xwoba: { fmt: (r) => f3(r.xwoba), tick: (v) => f3(v), axisFloor: 0.4 },
  kPct: { fmt: (r) => f1(r.kPct), tick: (v) => `${Math.round(v)}%`, axisFloor: 30 },
  bbPct: { fmt: (r) => f1(r.bbPct), tick: (v) => `${Math.round(v)}%`, axisFloor: 15 },
};

export const TONE_CLASS = { better: "text-primary font-extrabold", worse: "text-destructive font-extrabold" } as const;

// ─── Pieces (render helpers, called as functions) ─────────────────────────

function gridCell(key: SplitKey, data: PlayerSplitsPayload, stat: SplitStat, compact: boolean) {
  const r = data.splits[key];
  const season = data.totals;
  if (!r || !season) {
    return <div key={key} className="rounded-md bg-muted px-1.5 py-2 text-center text-muted-foreground">{dash}</div>;
  }
  const cmp = compareToSeason(stat, r, season, data.kind);
  const strong = cmp != null && !cmp.even && cmp.intensity > 0.6;
  const bg =
    cmp == null || cmp.even
      ? "hsl(var(--muted))"
      : `hsl(var(${cmp.better ? "--primary" : "--destructive"}) / ${(0.12 + cmp.intensity * 0.5).toFixed(3)})`;
  const perHr = paPerHr(r);
  const sub = stat === "hr" ? (perHr == null ? "no HR" : `${perHr} PA/HR`) : `${r.hr} HR`;
  return (
    <div
      key={key}
      className={`rounded-md px-1.5 py-2 text-center tabular-nums ${strong ? "text-white" : "text-foreground"}`}
      style={{ background: bg }}
      title={`${r.pa} PA`}
      data-testid={`splits-cell-${key}`}
    >
      <b className="block font-display text-[17px] font-normal leading-tight tracking-wide">{STAT_VIEW[stat].fmt(r)}</b>
      <span className="text-[10.5px] opacity-[.85]">
        {r.pa} PA{compact && stat !== "hr" ? "" : ` · ${sub}`}
      </span>
    </div>
  );
}

function grid(data: PlayerSplitsPayload, stat: SplitStat, compact: boolean) {
  const { vl, vr } = platoonLabels(data.kind);
  const head = "px-1 py-1 text-center text-[12px] font-bold text-muted-foreground";
  const side = "px-1 py-2 text-left text-[12px] font-bold text-muted-foreground self-center";
  return (
    <div className="grid grid-cols-[72px_repeat(3,minmax(0,1fr))] gap-1 text-xs">
      <div />
      <div className={head}>Home</div>
      <div className={head}>Away</div>
      <div className={head}>Total</div>
      <div className={side}>{vl}</div>
      {gridCell("vlh", data, stat, compact)}
      {gridCell("vla", data, stat, compact)}
      {gridCell("vl", data, stat, compact)}
      <div className={side}>{vr}</div>
      {gridCell("vrh", data, stat, compact)}
      {gridCell("vra", data, stat, compact)}
      {gridCell("vr", data, stat, compact)}
      <div className={side}>Total</div>
      {gridCell("h", data, stat, compact)}
      {gridCell("a", data, stat, compact)}
      {gridCell("all", data, stat, compact)}
    </div>
  );
}

function monthChart(data: PlayerSplitsPayload, stat: SplitStat, seasonWord: string) {
  const season = data.totals;
  const months = SPLIT_MONTH_KEYS.filter((m) => data.splits[m]);
  if (!season || months.length === 0) return <p className="text-xs text-muted-foreground">No games by month.</p>;
  const view = STAT_VIEW[stat];
  const val = (r: SplitLine) => splitStatValue(stat, r) ?? 0;
  const seasonVal = val(season);
  // Chart geometry only: the axis top leaves headroom above the tallest bar and
  // the dashed season line (HR has no season line: a month is not a season of HR).
  const max = Math.max(view.axisFloor, stat === "hr" ? 0 : seasonVal, ...months.map((m) => val(data.splits[m]!))) * 1.15;
  const w = 360, h = 140, pl = 34, pr = 8, pt = 14, pb = 20;
  const bw = (w - pl - pr) / months.length;
  const y = (v: number) => pt + (1 - v / max) * (h - pt - pb);
  const perHr = paPerHr(season);
  const label = SPLIT_STATS[stat].label;
  return (
    <div>
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" role="img" aria-label={`${label} by month`} className="block">
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={pl} x2={w - pr} y1={y(max * f)} y2={y(max * f)} className="stroke-border" />
            <text x={pl - 5} y={y(max * f) + 3} fontSize="9.5" textAnchor="end" className="fill-muted-foreground tabular-nums">
              {view.tick(max * f)}
            </text>
          </g>
        ))}
        {stat !== "hr" && (
          <line x1={pl} x2={w - pr} y1={y(seasonVal)} y2={y(seasonVal)} strokeDasharray="3 2" className="stroke-foreground" />
        )}
        {months.map((m, i) => {
          const r = data.splits[m]!;
          const v = val(r);
          const x = pl + i * bw + bw * 0.18;
          const bwi = bw * 0.64;
          const better = compareToSeason(stat, r, season, data.kind)?.better ?? true;
          return (
            <g key={m} data-testid={`splits-month-${m}`}>
              <rect
                x={x}
                y={y(v)}
                width={bwi}
                height={Math.max(0, y(0) - y(v))}
                rx={3}
                className={better ? "fill-primary" : "fill-destructive"}
                fillOpacity={isThinSplit(r) ? 0.35 : 0.8}
              />
              <text x={x + bwi / 2} y={y(v) - 4} fontSize="9.5" fontWeight={700} textAnchor="middle" className="fill-foreground tabular-nums">
                {view.fmt(r)}
              </text>
              <text x={x + bwi / 2} y={h - 6} fontSize="9.5" textAnchor="middle" className="fill-muted-foreground">
                {SPLIT_MONTH_SHORT[m]}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="text-[11px] text-muted-foreground">
        {stat === "hr"
          ? `Bars colored by PA per HR vs his ${seasonWord} rate${perHr == null ? "" : ` (${perHr} PA/HR)`}`
          : `Dashed = ${seasonWord} ${label} ${view.fmt(season)}`}
      </div>
    </div>
  );
}

function table(data: PlayerSplitsPayload, cols: ColSet, totalLabel: string, marked?: ReadonlySet<string>) {
  const season = data.totals!;
  const set = COLS[cols];
  // The table runs to the card's edges, so the first and last cells carry the card's 14px inside them.
  const cell = "px-[7px] py-1.5 whitespace-nowrap last:pr-3.5";
  const th = `${cell} text-[11px] font-semibold text-muted-foreground border-b border-border`;
  const td = `${cell} border-b border-border/50 tabular-nums`;
  // The split name stays put, left-aligned and opaque, while the numbers
  // scroll sideways. Thin rows fade their numbers, not the
  // frozen cell, so nothing shows through it.
  const frozen = "sticky left-0 z-[1] bg-card pl-3.5 pr-2.5 text-left shadow-[1px_0_0_hsl(var(--border))]";
  const totalTint = "[background-image:linear-gradient(hsl(var(--primary)/0.1),hsl(var(--primary)/0.1))]";
  const row = (key: string, label: string, r: SplitLine, total: boolean) => {
    const thin = !total && isThinSplit(r);
    return (
    <tr key={key} className={total ? "bg-primary/10 font-extrabold" : ""} data-testid={`splits-row-${key}`}>
      <td className={`${td} ${frozen} ${total ? totalTint : ""} ${thin ? "text-muted-foreground" : ""}`}>{label}</td>
      {set.map((c) => {
        const tone = !total && c.tone ? splitTone(c.tone, r, season, data.kind) : null;
        return (
          <td key={c.label} className={`${td} text-right ${tone ? TONE_CLASS[tone] : ""} ${thin ? "opacity-[.55]" : ""}`}>
            {c.fmt(r)}
          </td>
        );
      })}
    </tr>
    );
  };
  const groups = splitGroups(data.kind);
  return (
    <SideScroll label={`Every split, ${cols === "std" ? "Standard" : "Quality"}, scrolls sideways`} testId="splits-table">
      <table className="w-full border-separate border-spacing-0 text-[12.5px]">
        <thead>
          <tr>
            <th className={`${th} ${frozen}`}>Split</th>
            {set.map((c) => {
              const stat = c.stat?.[data.kind];
              return (
                <th key={c.label} className={`${th} text-right${stat && marked?.has(stat) ? ` ${LEAGUE_COL_MARK}` : ""}`}>{c.label}</th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {row("total", totalLabel, season, true)}
          {groups.flatMap((g) => {
            const present = g.items.filter((it) => data.splits[it.key]);
            if (present.length === 0) return [];
            return [
              <tr key={`g-${g.id}`}>
                <td colSpan={set.length + 1} className="bg-muted px-3.5 pt-2 pb-1 text-left text-[11.5px] font-bold text-muted-foreground">
                  <span className="sticky left-3.5">{g.label}</span>
                </td>
              </tr>,
              ...present.map((it) => row(it.key, it.label, data.splits[it.key]!, false)),
            ];
          })}
        </tbody>
      </table>
    </SideScroll>
  );
}

export const statLabelFor = (stat: SplitStat, kind: SplitsKind) => `${SPLIT_STATS[stat].label}${kind === "pitcher" ? " Allowed" : ""}`;

// ─── Card ────────────────────────────────────────────────────────────────

const SPLITS_STALE_MS = 10 * 60 * 1000;

/** His splits for the season picked (his newest until one is), the season choices, and the pick. */
export function usePlayerSplits(playerId: string) {
  // null = let the server pick his newest season.
  const [season, setSeason] = useState<SplitsSeason | null>(null);
  const { data, isLoading, isError, isFetching } = useQuery<PlayerSplitsPayload>({
    queryKey: playerKeys.splits(playerId, season),
    placeholderData: keepPreviousData,
    staleTime: SPLITS_STALE_MS,
    retry: false,
  });

  // Once the first season shows, load the other years and Career quietly, so
  // switching is instant. The newest season is also stored
  // under its own year, so clicking back to it never refetches.
  const queryClient = useQueryClient();
  const seasonList = data?.seasons.join(",");
  useEffect(() => {
    if (!data || data.season == null || !seasonList) return;
    const opts = { staleTime: SPLITS_STALE_MS, retry: false } as const;
    if (season == null) queryClient.setQueryData(playerKeys.splits(playerId, data.season), data);
    const others: SplitsSeason[] = data.seasons.filter((s) => s !== data.season);
    if (data.seasons.length > 1 && data.season !== "career") others.push("career");
    for (const s of others) void queryClient.prefetchQuery({ queryKey: playerKeys.splits(playerId, s), ...opts });
    // Only on the first load of each player; later switches are already cached.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerId, seasonList]);

  const active = data?.season ?? null;
  const seasonOptions = data
    ? [...data.seasons.map((s) => ({ key: String(s), label: String(s) })), ...(data.seasons.length > 1 ? [{ key: "career", label: "Career" }] : [])]
    : [];
  const pickSeason = (k: string) => {
    if (k === String(active)) return;
    setSeason(k === "career" ? "career" : Number(k));
  };
  return { data, isLoading, isError, isFetching, active, seasonOptions, pickSeason };
}

export function SplitsCard({
  playerId,
  leagueStats,
}: {
  playerId: string;
  /** The player card: the value line fields that are the league's categories, marked in Every Split
   *  with a League Category key. The player page passes none.
   */
  leagueStats?: ReadonlySet<string>;
}) {
  const [cols, setCols] = useState<ColSet>("std");
  const [stat, setStat] = useState<SplitStat>("ops");
  const isMobile = useIsMobile();
  const { data, isLoading, isError, isFetching, active, seasonOptions, pickSeason } = usePlayerSplits(playerId);

  const yearControl =
    seasonOptions.length > 0 && active != null ? (
      <SeasonPicker options={seasonOptions} value={String(active)} onChange={pickSeason} menuFirst="career" testId="splits-season-select" />
    ) : undefined;

  const title = <SectionTitle right={yearControl}>Splits</SectionTitle>;

  if (isLoading) {
    return (
      <div data-testid="splits-card">
        {title}
        <p className="text-sm text-muted-foreground">Loading splits</p>
      </div>
    );
  }
  if (isError || !data) {
    return (
      <div data-testid="splits-card">
        {title}
        <p className="text-sm text-muted-foreground">Splits are unavailable right now. Try again in a few minutes.</p>
      </div>
    );
  }
  if (!data.totals || data.season == null) {
    return (
      <div data-testid="splits-card">
        {title}
        <p className="text-sm text-muted-foreground">No MLB splits yet.</p>
      </div>
    );
  }

  const first = data.seasons[data.seasons.length - 1];
  const last = data.seasons[0];
  const isCareer = data.season === "career";
  const totalLabel = isCareer ? `Career (${first === last ? first : `${first} to ${last}`})` : `${data.season} Season`;
  const seasonWord = isCareer ? "career" : `${data.season} season`;
  const statLabel = statLabelFor(stat, data.kind);
  const statTabs = SPLIT_STAT_ORDER.map((k) => ({ key: k, label: SPLIT_STATS[k].label }));
  const handNoun = data.kind === "pitcher" ? "Batter Hand" : "Pitcher Hand";

  return (
    <div data-testid="splits-card" className={isFetching ? "opacity-70 transition-opacity" : "transition-opacity"}>
      {title}
      {/* The stats as tabs, then the chosen stat's grid and month chart; Every Split shows every group, with
          Standard / Quality as its own tab row.
          */}
      <CardTabs items={statTabs} active={stat} onChange={setStat} label="Splits stat" className="mb-3" testId="splits-stat" />
      <div className="mb-3 grid grid-cols-1 gap-3 md:grid-cols-2">
        <div>
          <div className="mb-1.5 text-[11px] font-semibold text-muted-foreground">
            {statLabel} by {handNoun} and Venue
          </div>
          {grid(data, stat, isMobile)}
        </div>
        <div>
          <div className="mb-1.5 text-[11px] font-semibold text-muted-foreground">{statLabel} by Month</div>
          {monthChart(data, stat, seasonWord)}
        </div>
      </div>
      <div className="text-[13px] font-semibold text-muted-foreground">Every Split</div>
      <CardTabs items={COL_SET_TABS} active={cols} onChange={setCols} label="Every split view" testId="splits-cols" />
      {leagueStats && leagueStats.size > 0 && (
        <div className="mt-1.5 flex justify-end">
          <LeagueCategoryKey />
        </div>
      )}
      {table(data, cols, totalLabel, leagueStats)}
    </div>
  );
}
