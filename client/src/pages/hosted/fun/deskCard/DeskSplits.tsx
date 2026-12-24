/**
 * The desktop hosted card's Splits: one stat at a time as the hand by venue grid beside its
 * months, green where he beats his total and red where he trails it, then every split. The lines, the comparison and
 * the formats are the player page's own (shared/baseball/splits.ts, components/player/SplitsCard.tsx).
 */
import { useState } from "react";
import { COLS, COL_SET_TABS, STAT_VIEW, statLabelFor, TONE_CLASS, usePlayerSplits } from "@/components/player/SplitsCard";
import {
  compareToSeason, isThinSplit, paPerHr, platoonLabels, SPLIT_MONTH_KEYS, SPLIT_MONTH_SHORT, SPLIT_STAT_ORDER, splitGroups, splitStatValue, splitTone,
  type PlayerSplitsPayload, type SplitColumnSet, type SplitKey, type SplitStat,
} from "@shared/baseball/splits";
import { Loading } from "../AppShell";
import { cardStatFacts } from "../cardTabs/statTabParts";
import { FrameTabs, Segmented } from "../leagueFrame";
import { AXIS, CardTable, MARK_NOTE, MUTED_LINE, NAVY_TEXT, Sec, type TableRow } from "./parts";

export function DeskSplits({ d, playerId }: { d: any; playerId: string }) {
  const f = cardStatFacts(d, playerId);
  const { data, isLoading, isError, isFetching, active, seasonOptions, pickSeason } = usePlayerSplits(f.id);
  const [stat, setStat] = useState<SplitStat>("ops");
  const [set, setSet] = useState<SplitColumnSet>("std");
  if (isLoading) return <Loading pad="px-0" />;
  if (isError || !data) return <Sec title="Splits"><div className={MUTED_LINE}>Splits are unavailable right now. Try again in a few minutes.</div></Sec>;
  if (!data.totals || data.season == null) return <Sec title="Splits"><div className={MUTED_LINE}>No MLB splits yet.</div></Sec>;
  const word = data.season === "career" ? "Career" : `${data.season} Season`;
  const total = data.totals;
  const cols = COLS[set];
  const line = (key: string, label: string, r: NonNullable<PlayerSplitsPayload["totals"]>, me = false): TableRow => {
    const thin = !me && isThinSplit(r);
    return { key, tone: me ? "me" : undefined, testId: `splits-row-${key}`, cells: { split: { v: label, cls: thin ? "text-muted-foreground" : "" }, ...Object.fromEntries(cols.map((c) => { const t = !me && c.tone ? splitTone(c.tone, r, total, data.kind) : null; return [c.label, { v: c.fmt(r), cls: `${t ? TONE_CLASS[t].replace("font-extrabold", "font-semibold") : ""} ${thin ? "opacity-60" : ""}` }]; })) } };
  };
  const rows: TableRow[] = [line("total", word, total, true), ...splitGroups(data.kind).flatMap((g) => {
    const present = g.items.filter((it) => data.splits[it.key]);
    return present.length ? [{ key: `g-${g.id}`, band: g.label, cells: {} }, ...present.map((it) => line(it.key, it.label, data.splits[it.key]!))] : [];
  })];
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)] gap-5 ${isFetching ? "opacity-70" : ""}`} data-testid="card-splits-tab">
      <Sec title="Splits" info={<><span>Green is better than his total for the range. The dashed line is that total.</span><span>A pale month is a short one. From Statcast pitch data.</span></>}
        right={seasonOptions.length > 0 && active != null ? <Segmented label="Season" items={seasonOptions} active={String(active)} onChange={pickSeason} /> : undefined}>
        <FrameTabs label="Splits stat" items={SPLIT_STAT_ORDER.map((k) => ({ key: k, label: statLabelFor(k, data.kind) }))} active={stat} onChange={setStat} />
        <div className="grid items-end gap-x-9 gap-y-4 pt-3 lg:grid-cols-2"><Grid data={data} stat={stat} /><Months data={data} stat={stat} /></div>
      </Sec>
      <Sec title="Every Split" info={<><span>Green beats his season line by a clear margin; red trails it. A gray row is a short sample.</span>{f.leagueStats.size > 0 && <span>{MARK_NOTE}</span>}</>} right={<Segmented label="Every split view" items={COL_SET_TABS} active={set} onChange={setSet} />}>
        <CardTable label="Every split" testId="splits-table" cols={[{ key: "split", label: "Split", w: 170 }, ...cols.map((c) => { const s = c.stat?.[data.kind]; return { key: c.label, label: c.label, mark: !!s && f.leagueStats.has(s) }; })]} rows={rows} />
      </Sec>
    </div>
  );
}

/** Home, away and both, against each hand and both. */
function Grid({ data, stat }: { data: PlayerSplitsPayload; stat: SplitStat }) {
  const { vl, vr } = platoonLabels(data.kind);
  const rows: [string, SplitKey[]][] = [[vl, ["vlh", "vla", "vl"]], [vr, ["vrh", "vra", "vr"]], ["Total", ["h", "a", "all"]]];
  const cell = (key: SplitKey) => {
    const r = data.splits[key];
    if (!r || !data.totals) return <td key={key} className="border-b border-border/70 text-center text-muted-foreground">-</td>;
    const cmp = key === "all" ? null : compareToSeason(stat, r, data.totals, data.kind);
    const tone = !cmp || cmp.even ? NAVY_TEXT : cmp.better ? "text-primary" : "text-destructive";
    const per = paPerHr(r);
    return (
      <td key={key} className="border-b border-border/70 px-1.5 py-3 text-center" data-testid={`splits-cell-${key}`}>
        <span className={`block font-display text-[25px] leading-none ${tone}`}>{STAT_VIEW[stat].fmt(r)}</span>
        <span className="mt-1 block text-[12px] text-muted-foreground">{r.pa} PA, {stat === "hr" ? (per == null ? "no HR" : `${per} PA/HR`) : `${r.hr} HR`}</span>
      </td>
    );
  };
  return (
    <table className="w-full table-fixed border-separate border-spacing-0 tabular-nums" aria-label="By hand and venue">
      <colgroup><col style={{ width: 78 }} /><col /><col /><col /></colgroup>
      <thead><tr><th className="border-b border-border" />{["Home", "Away", "Total"].map((h) => <th key={h} scope="col" className="border-b border-border py-2 text-[12px] font-semibold text-muted-foreground">{h}</th>)}</tr></thead>
      <tbody>{rows.map(([label, keys]) => <tr key={label}><th scope="row" className="border-b border-border/70 px-1 text-left text-[13px] font-semibold">{label}</th>{keys.map(cell)}</tr>)}</tbody>
    </table>
  );
}

function Months({ data, stat }: { data: PlayerSplitsPayload; stat: SplitStat }) {
  const season = data.totals!;
  const months = SPLIT_MONTH_KEYS.filter((m) => data.splits[m]);
  if (!months.length) return <div className={MUTED_LINE}>No games by month.</div>;
  const view = STAT_VIEW[stat];
  const val = (m: (typeof months)[number]) => splitStatValue(stat, data.splits[m]!) ?? 0;
  // A month is not a season of home runs, so that stat has no total to draw a line at.
  const line = stat === "hr" ? null : splitStatValue(stat, season) ?? 0;
  const W = 520, H = 250, foot = 40, top = 20;
  const max = Math.max(line ?? 0, ...months.map(val)) * 1.06 || 1;
  const y = (v: number) => top + (1 - v / max) * (H - top - foot);
  const bw = (W - 10) / months.length;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${statLabelFor(stat, data.kind)} by month`} className="block w-full" style={AXIS}>
      {months.map((m, i) => {
        const r = data.splits[m]!, x = 5 + i * bw + bw * 0.16, w = bw * 0.68;
        const better = compareToSeason(stat, r, season, data.kind)?.better ?? true;
        return <rect key={m} x={x} y={y(val(m))} width={w} height={Math.max(2, y(0) - y(val(m)))} rx={2} className={better ? "fill-primary" : "fill-[#8793A5]"} fillOpacity={isThinSplit(r) ? 0.45 : 1} />;
      })}
      {/* The total's line goes over the bars and under the numbers. */}
      {line != null && <line x1={5} x2={W - 5} y1={y(line)} y2={y(line)} strokeDasharray="4 3" className="stroke-secondary dark:stroke-foreground" />}
      {months.map((m, i) => {
        const r = data.splits[m]!, mid = 5 + (i + 0.5) * bw;
        return (
          <g key={m} data-testid={`splits-month-${m}`}>
            <text x={mid} y={y(val(m)) - 6} textAnchor="middle" fontSize={12} fontWeight={600} className="fill-foreground" stroke="hsl(var(--background))" strokeWidth={3} paintOrder="stroke">{view.fmt(r)}</text>
            <text x={mid} y={H - 22} textAnchor="middle" className="fill-foreground">{SPLIT_MONTH_SHORT[m]}</text>
            <text x={mid} y={H - 7} textAnchor="middle" className="fill-muted-foreground">{r.pa} PA</text>
          </g>
        );
      })}
    </svg>
  );
}
