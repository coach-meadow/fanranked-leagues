/**
 * MLB Stats — dense mono tables in the redesign style (projections: ProjectionsCard.tsx).
 * Stats: the stat sets (Standard / Advanced / Statcast / Minors) as underline
 * tabs at the top of the card, with no title row; per-season rows oldest first with the latest season
 * highlighted, and a career total row with a heavy top rule on the sets that
 * have one. Every table keeps every column, scrolls sideways and pins the
 * year column. Two-way players get stacked Hitting / Pitching sections. Every
 * value comes from /api/players/:id/stats as-is; this file only formats it.
 * MLB season cells are shaded green / red by league percentile from
 * /api/players/:id/stat-percentiles (bands from shared percentileBand); the
 * key for the shading is an (i) in the table's first header cell.
 */
import { Fragment, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { playerKeys } from "@/hooks/queries/players";
import { cn } from "@/lib/utils";
import { Overline, SectionTitle, TeamChip } from "./shared";
import { CardInfo, CardTabs, LEAGUE_COL_MARK, LeagueCategoryKey, SideScroll } from "./cardControls";
import { percentileBand } from "@shared/playerStatsCard";
import { MINOR_STAT_COLUMNS, SEASON_STAT_COLUMNS, seasonAge, type SeasonStatFormat } from "@shared/baseball/seasonStatSets";

export interface StatsResponse {
  hittingSeasons: Record<string, any>[];
  pitchingSeasons: Record<string, any>[];
  hittingCareer: Record<string, any> | null;
  pitchingCareer: Record<string, any> | null;
  minorHittingSeasons?: Record<string, any>[];
  minorPitchingSeasons?: Record<string, any>[];
  minorHittingLevels?: Record<string, any>[];
  minorPitchingLevels?: Record<string, any>[];
}

/** Season -> stat key -> league percentile, per kind (GET /api/players/:id/stat-percentiles). */
export interface StatPercentilesResponse {
  hitting: Record<string, Record<string, number>>;
  pitching: Record<string, Record<string, number>>;
}

export const intFmt = (v: any) => (v != null ? String(Math.round(v)) : "-");
export const avgFmt = (v: any) => (v != null ? Number(v).toFixed(3).replace(/^0/, "") : "-");
export const eraFmt = (v: any) => (v != null ? Number(v).toFixed(2) : "-");
export const decFmt = (v: any) => (v != null ? Number(v).toFixed(1) : "-");
// MiLB rate stats are stored as fractions (0.244) → percent.
const pctFmt = (v: any) => (v != null ? `${(Number(v) * 100).toFixed(1)}` : "-");

export interface Col {
  key: string;
  label: string;
  fmt: (v: any) => string;
  hi?: boolean;
}

type MlbSet = "std" | "adv" | "sc";
export type StatSet = MlbSet | "mil";

export const SET_LABELS: Record<StatSet, string> = {
  std: "Standard",
  adv: "Advanced",
  sc: "Statcast",
  mil: "Minors",
};
/** Sets whose stats have a career total (Statcast has no career line). */
export const CAREER_SETS = new Set<MlbSet>(["std", "adv"]);

/** How each format prints here (the lists and their units: shared/baseball/seasonStatSets.ts). */
const SET_FMT: Record<SeasonStatFormat, (v: any) => string> = { int: intFmt, rate: avgFmt, hundredth: eraFmt, tenth: decFmt, pct: pctFmt };
const setsOf = (side: "hitters" | "pitchers"): Record<MlbSet, Col[]> => ({
  std: SEASON_STAT_COLUMNS[side].std.map((c) => ({ key: c.key, label: c.label, fmt: SET_FMT[c.format] })),
  adv: SEASON_STAT_COLUMNS[side].adv.map((c) => ({ key: c.key, label: c.label, fmt: SET_FMT[c.format] })),
  sc: SEASON_STAT_COLUMNS[side].sc.map((c) => ({ key: c.key, label: c.label, fmt: SET_FMT[c.format] })),
});
export const HIT_SETS = setsOf("hitters");
export const PITCH_SETS = setsOf("pitchers");

// Minor-league columns (the list: shared/baseball/seasonStatSets.ts MINOR_STAT_COLUMNS). Statcast trio (EV/Brl%/HH%)
// is AAA-only → renders "—" at lower levels where Hawk-Eye coverage doesn't exist. `hi` marks the headline columns.
const minorCols = (side: "hitters" | "pitchers", hi: ReadonlySet<string>): Col[] =>
  MINOR_STAT_COLUMNS[side].map((c) => ({ key: c.key, label: c.label, fmt: SET_FMT[c.format], hi: hi.has(c.key) || undefined }));
export const MINOR_HIT_COLS = minorCols("hitters", new Set(["hr", "ops", "exitVelocity"]));
export const MINOR_PITCH_COLS = minorCols("pitchers", new Set(["era", "so"]));

// Interleave season totals with their per-level detail rows. A detail row is
// only emitted when a season actually spans more than one level (otherwise the
// total already is that single level). Detail rows are tagged for muted styling.
export function buildMinorRows(
  totals: Record<string, any>[],
  levels: Record<string, any>[],
  showLevels: boolean,
): Record<string, any>[] {
  // Oldest season first, newest at the bottom.
  const oldestFirst = [...totals].sort((a, b) => (a.season ?? 0) - (b.season ?? 0));
  if (!showLevels) return oldestFirst;
  const out: Record<string, any>[] = [];
  for (const t of oldestFirst) {
    const detail = levels.filter((l) => l.season === t.season);
    out.push({ ...t, _total: detail.length > 1 });
    if (detail.length > 1) {
      for (const d of detail) out.push({ ...d, _detail: true });
    }
  }
  return out;
}

// Every stat column gets the same width: fixed layout, the
// Year / (Lvl) / Tm / Age columns sized once, the stat columns share the rest.
// Below the minimum the table scrolls sideways instead of squeezing.
// The tables run to the card's edges (a PageCard's px-3.5), so the year cell
// and the last column carry that 14px inside them instead.
const EDGE_PAD = 14;
const YEAR_COL = 46 + EDGE_PAD;
/** The year column with the shading (i) beside the word Year. */
const YEAR_COL_INFO = YEAR_COL + 22;
const LEAD_COLS = [60, 40]; // Tm, Age
const LEVEL_COL = 56;
const STAT_COL_MIN = 50;
// Headers wrap at spaces and hyphens, so each column must fit the longest
// unbreakable word of any header (PITCHING+): ~7px per 10px uppercase glyph + padding.
function statColWidth(cols: Col[]) {
  const longest = Math.max(0, ...cols.flatMap((c) => c.label.split(/[\s-]/)).map((w) => w.length));
  return Math.max(STAT_COL_MIN, Math.ceil(longest * 7 + 12));
}
function tableMinWidth(cols: Col[], extra: number, yearCol: number) {
  return yearCol + LEAD_COLS.reduce((a, b) => a + b, 0) + extra * LEVEL_COL + cols.length * statColWidth(cols) + EDGE_PAD - 6;
}
function FixedCols({ n, extra, yearCol }: { n: number; extra: number; yearCol: number }) {
  return (
    <colgroup>
      <col style={{ width: yearCol }} />
      {extra > 0 && <col style={{ width: LEVEL_COL }} />}
      <col style={{ width: LEAD_COLS[0] }} />
      <col style={{ width: LEAD_COLS[1] }} />
      {Array.from({ length: n }, (_, i) => (
        <col key={i} />
      ))}
    </colgroup>
  );
}

// Shared by the MLB and minor-league tables. Scoped to .st-tbl because the
// projections table reuses the cell classes without the pinned year.
const TABLE_CSS = `
  .st-tbl .th-cell { font-size:10px; font-weight:600; letter-spacing:.04em; text-transform:uppercase; color:hsl(var(--muted-foreground)); padding:5px 6px; border-bottom:1px solid hsl(var(--border)); white-space:normal; line-height:1.2; vertical-align:bottom; text-align:center; }
  .st-tbl .th-cell.text-left { text-align:left; }
  .st-tbl .td-cell { text-align:center; padding:5px 6px; font-family:var(--font-mono); font-variant-numeric:tabular-nums; border-bottom:.5px solid hsl(var(--border) / .5); white-space:nowrap; }
  .st-tbl .td-cell.text-left { text-align:left; }
  .st-tbl tr:last-child .td-cell { border-bottom:0; }
  .st-tbl tr > :last-child { padding-right:${EDGE_PAD}px; }
  .st-tbl tr > .st-pin { position:sticky; left:0; z-index:1; padding-left:${EDGE_PAD}px; background:hsl(var(--card)); box-shadow:1px 0 0 hsl(var(--border)); }
  .st-tbl tr.st-latest > .st-pin { background:linear-gradient(hsl(var(--muted) / .6), hsl(var(--muted) / .6)), hsl(var(--card)); }
  .st-tbl .th-cell.st-info { padding-right:2px; }
  .st-tbl .td-detail .td-cell { color:hsl(var(--muted-foreground)); font-weight:400; border-bottom:.5px solid hsl(var(--border) / .3); }
  .st-tbl .pl-4 { padding-left:18px; }
`;

// Minor-league season table — adds a Level column. Rows arrive pre-sorted
// (oldest season first); detail rows (_detail) render indented and muted.
function MinorTable({ cols, rows, label }: { cols: Col[]; rows: Record<string, any>[]; label: string }) {
  return (
    <SideScroll label={label}>
      <table className="st-tbl w-full table-fixed border-separate border-spacing-0 text-xs" style={{ minWidth: tableMinWidth(cols, 1, YEAR_COL) }}>
        <FixedCols n={cols.length} extra={1} yearCol={YEAR_COL} />
        <thead>
          <tr>
            <th className="text-left th-cell st-pin">Year</th>
            <th className="th-cell">Lvl</th>
            <th className="text-left th-cell">Tm</th>
            <th className="th-cell">Age</th>
            {cols.map((c) => (
              <th key={c.key} className="th-cell">{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.season}-${r.level}-${i}`} className={r._detail ? "td-detail" : ""}>
              <td className="td-cell st-pin text-left font-semibold text-foreground">{r._detail ? "" : r.season}</td>
              <td className={`td-cell font-semibold ${r._detail ? "pl-4 text-left text-muted-foreground" : ""}`}>{r.level}</td>
              {/* Parent org chip, like an MLB row; an unresolved affiliate name wraps instead of running into Age. */}
              <td className="td-cell text-left" style={r.org ? undefined : { whiteSpace: "normal" }}>{r.org ? <TeamChip team={r.org} /> : r.team ?? "-"}</td>
              <td className="td-cell">{r.age ?? "-"}</td>
              {cols.map((c) => (
                <td key={c.key} className={`td-cell ${c.hi && !r._detail ? "text-primary font-bold" : ""}`}>
                  {c.fmt(r[c.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <style>{TABLE_CSS}</style>
    </SideScroll>
  );
}

/**
 * A projection row under his seasons: Frank's line for a season ahead,
 * in the stats table's fields (`line`), on the Standard set of its own side. The player page passes none.
 */
export interface StatsCardProjection {
  side: "hitting" | "pitching";
  season: number;
  /** The row's first cell ("2027 Proj"). */
  label: string;
  /** What the Tm cell says ("Frank"). */
  source: string;
  line: Record<string, number>;
}

function DenseTable({
  cols,
  rows,
  career,
  pcts,
  info,
  label,
  marked,
  projection,
}: {
  cols: Col[];
  rows: Record<string, any>[];
  career: Record<string, any> | null;
  /** Season -> stat key -> league percentile; a cell with no entry stays plain. */
  pcts?: Record<string, Record<string, number>>;
  /** The shading key's (i), set beside Year in the first header cell. */
  info?: ReactNode;
  /** Names the sideways scroller for a screen reader. */
  label: string;
  /** The stat keys that are the league's categories: their heads get the green bar (the player card). */
  marked?: ReadonlySet<string>;
  projection?: StatsCardProjection;
}) {
  // Oldest season first, newest at the bottom above Career;
  // the newest is the highlighted row (neutral grey, so it never reads as a green band).
  const sorted = [...rows].sort((a, b) => (a.season ?? 0) - (b.season ?? 0));
  const newestIdx = sorted.length - 1;
  const yearCol = info ? YEAR_COL_INFO : YEAR_COL;
  return (
    <SideScroll label={label}>
      <table className="st-tbl w-full table-fixed border-separate border-spacing-0 text-xs" style={{ minWidth: tableMinWidth(cols, 0, yearCol) }}>
        <FixedCols n={cols.length} extra={0} yearCol={yearCol} />
        <thead>
          <tr>
            <th className={cn("text-left th-cell st-pin", info && "st-info")}>
              {info ? (
                <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                  Year
                  {info}
                </span>
              ) : (
                "Year"
              )}
            </th>
            <th className="text-left th-cell">Tm</th>
            <th className="th-cell">Age</th>
            {cols.map((c) => (
              <th key={c.key} className={cn("th-cell", marked?.has(c.key) && LEAGUE_COL_MARK)}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r, i) => (
            <tr key={r.season} className={i === newestIdx ? "st-latest bg-muted/60" : undefined} data-testid={i === newestIdx ? "stats-row-latest" : undefined}>
              <td className="td-cell st-pin text-left font-semibold text-foreground">{r.season}</td>
              <td className="td-cell text-left">{r.team ? <TeamChip team={r.team} /> : "-"}</td>
              <td className="td-cell">{r.age ?? "-"}</td>
              {cols.map((c) => {
                const band = percentileBand(pcts?.[String(r.season)]?.[c.key]);
                return (
                  <td key={c.key} className={`td-cell ${band ? `pct-band pct-${band}` : ""}`} data-band={band ?? undefined}>
                    {c.fmt(r[c.key])}
                  </td>
                );
              })}
            </tr>
          ))}
          {projection && (
            <tr className="text-primary" data-testid="stats-row-projection">
              <td className="td-cell st-pin text-left font-semibold">{projection.label}</td>
              <td className="td-cell text-left">{projection.source}</td>
              <td className="td-cell">{seasonAge(rows, projection.season) ?? "-"}</td>
              {cols.map((c) => (
                <td key={c.key} className="td-cell">
                  {c.fmt(projection.line[c.key])}
                </td>
              ))}
            </tr>
          )}
          {career && (
            <tr className="font-bold">
              <td className="td-cell st-pin text-left border-t-[1.5px] border-t-foreground">Career</td>
              <td className="td-cell text-left border-t-[1.5px] border-t-foreground">-</td>
              <td className="td-cell border-t-[1.5px] border-t-foreground">-</td>
              {cols.map((c) => (
                <td key={c.key} className="td-cell border-t-[1.5px] border-t-foreground">
                  {c.fmt(career[c.key])}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
      <style>{TABLE_CSS}</style>
    </SideScroll>
  );
}

const SHADING_ROWS = [
  ["Top", ["g1", "g2", "g3"]],
  ["Bottom", ["r1", "r2", "r3"]],
] as const;

/** The key for the percentile shading: the (i) in an MLB table's first header cell. */
function ShadingInfo({ who }: { who: "hitters" | "pitchers" }) {
  return (
    <CardInfo label="What the shading means" testId={`stats-shading-info-${who}`}>
      <p className="mb-2 font-semibold">Shaded against qualified MLB {who} that season</p>
      <div className="grid grid-cols-[auto_repeat(3,44px)] items-center justify-start gap-x-2 gap-y-1.5">
        <span />
        {["20%", "10%", "5%"].map((t) => (
          <span key={t} className="text-center text-[11px] font-semibold text-muted-foreground">
            {t}
          </span>
        ))}
        {SHADING_ROWS.map(([row, bands]) => (
          <Fragment key={row}>
            <span className="pr-1.5 text-muted-foreground">{row}</span>
            {bands.map((b) => (
              <span key={b} className={`pct-band pct-${b} block h-4 w-11 rounded-[3px]`} aria-hidden="true" />
            ))}
          </Fragment>
        ))}
      </div>
    </CardInfo>
  );
}

/**
 * `kind` keeps the page to its own side: a pitcher page shows
 * no Batting table (pre-DH at-bats) and a hitter page no Pitching table (mop-up
 * innings). Two-way players are two player pages, one per side. Without a kind
 * (tests, other surfaces) every table shows.
 */
export function StatsCard({
  playerId,
  kind,
  prospect = false,
  leagueStats,
  projection,
}: {
  playerId: string;
  kind?: "hitter" | "pitcher";
  prospect?: boolean;
  /** The player card: the stat keys that are the league's categories, marked with a green bar and a
   *  League Category key. The player page passes none.
   */
  leagueStats?: ReadonlySet<string>;
  /** The player card's projection row (StatsCardProjection). */
  projection?: StatsCardProjection;
}) {
  const { data } = useQuery<StatsResponse>({
    queryKey: playerKeys.stats(playerId),
  });
  const { data: pcts } = useQuery<StatPercentilesResponse>({
    queryKey: playerKeys.statPercentiles(playerId),
    staleTime: 10 * 60 * 1000,
  });

  const [showLevels, setShowLevels] = useState(false);
  const [picked, setPicked] = useState<StatSet | null>(null);

  const showHitting = kind !== "pitcher";
  const showPitching = kind !== "hitter";
  const hitting = showHitting ? data?.hittingSeasons ?? [] : [];
  const pitching = showPitching ? data?.pitchingSeasons ?? [] : [];
  const minorHitting = showHitting ? data?.minorHittingSeasons ?? [] : [];
  const minorPitching = showPitching ? data?.minorPitchingSeasons ?? [] : [];
  const minorHittingLevels = showHitting ? data?.minorHittingLevels ?? [] : [];
  const minorPitchingLevels = showPitching ? data?.minorPitchingLevels ?? [] : [];
  const hasMlb = hitting.length > 0 || pitching.length > 0;
  const hasMinor = minorHitting.length > 0 || minorPitching.length > 0;
  // Only offer the toggle when some season actually spans multiple levels.
  const hasSplits = [...minorHitting, ...minorPitching].some((r) => String(r.level).includes("/"));

  const sets: StatSet[] = [...(hasMlb ? (["std", "adv", "sc"] as const) : []), ...(hasMinor ? (["mil"] as const) : [])];
  const set: StatSet = picked && sets.includes(picked) ? picked : sets[0] ?? "std";
  const hits = hitting.length > 0 || (!hasMlb && minorHitting.length > 0);
  const pitches = pitching.length > 0 || (!hasMlb && minorPitching.length > 0);
  const noun = hits && pitches ? "Batting and Pitching" : pitches ? "Pitching" : "Batting";

  if (!hasMlb && !hasMinor) {
    // Nothing to tab between, so the card keeps a title to say what is missing.
    return (
      <div>
        <SectionTitle>{noun}</SectionTitle>
        <p className="text-sm text-muted-foreground" data-testid="text-no-stats">No stats yet.</p>
      </div>
    );
  }

  const both = hitting.length > 0 && pitching.length > 0;
  // The (i) only shows on a table with some season actually shaded.
  const shadedHit = Object.keys(pcts?.hitting ?? {}).length > 0;
  const shadedPitch = Object.keys(pcts?.pitching ?? {}).length > 0;
  // Minor-league seasons (all of them, earliest first) with the level-splits toggle.
  const minorSection = (
    <div className="flex flex-col gap-2" data-testid="minor-league-stats">
      <div className="flex items-center justify-between gap-2">
        <Overline className="block">Minor League{hasMlb ? "" : " (Statcast on AAA)"}</Overline>
        {hasSplits && (
          <button
            type="button"
            onClick={() => setShowLevels((v) => !v)}
            className="text-[11px] font-semibold text-muted-foreground hover:text-foreground transition-colors"
            data-testid="toggle-level-splits"
          >
            {showLevels ? "Hide level splits" : "Show level splits"}
          </button>
        )}
      </div>
      {minorHitting.length > 0 && (
        <div>
          {minorPitching.length > 0 && <Overline className="block mb-1 opacity-70">Hitting</Overline>}
          <MinorTable cols={MINOR_HIT_COLS} rows={buildMinorRows(minorHitting, minorHittingLevels, showLevels)} label="Minor league hitting, scrolls sideways" />
        </div>
      )}
      {minorPitching.length > 0 && (
        <div>
          {minorHitting.length > 0 && <Overline className="block mb-1 opacity-70">Pitching</Overline>}
          <MinorTable cols={MINOR_PITCH_COLS} rows={buildMinorRows(minorPitching, minorPitchingLevels, showLevels)} label="Minor league pitching, scrolls sideways" />
        </div>
      )}
    </div>
  );
  return (
    <div>
      {/* No title row: the sets are the card's head, flush with its top edge (the PageCard's py-3). */}
      <CardTabs
        items={sets.map((k) => ({ key: k, label: SET_LABELS[k] }))}
        active={set}
        onChange={setPicked}
        label={`${noun} stats`}
        className="-mt-3 mb-2"
        testId="stats-set"
      />
      {leagueStats && leagueStats.size > 0 && set !== "mil" && (
        <div className="mb-1.5 flex justify-end">
          <LeagueCategoryKey />
        </div>
      )}
      {set === "mil" ? (
        minorSection
      ) : (
        <div className="flex flex-col gap-3" data-testid="stats-tables">
          {hitting.length > 0 && (
            <div>
              {both && <Overline className="block mb-1">Hitting</Overline>}
              <DenseTable
                cols={HIT_SETS[set]}
                rows={hitting}
                career={CAREER_SETS.has(set) ? data?.hittingCareer ?? null : null}
                pcts={pcts?.hitting}
                info={shadedHit ? <ShadingInfo who="hitters" /> : undefined}
                label={`Hitting, ${SET_LABELS[set]}, scrolls sideways`}
                marked={leagueStats}
                projection={set === "std" && projection?.side === "hitting" ? projection : undefined}
              />
            </div>
          )}
          {pitching.length > 0 && (
            <div>
              {both && <Overline className="block mb-1">Pitching</Overline>}
              <DenseTable
                cols={PITCH_SETS[set]}
                rows={pitching}
                career={CAREER_SETS.has(set) ? data?.pitchingCareer ?? null : null}
                pcts={pcts?.pitching}
                info={shadedPitch ? <ShadingInfo who="pitchers" /> : undefined}
                label={`Pitching, ${SET_LABELS[set]}, scrolls sideways`}
                marked={leagueStats}
                projection={set === "std" && projection?.side === "pitching" ? projection : undefined}
              />
            </div>
          )}
        </div>
      )}
      {/* Prospect-eligible players: their minor-league history right under the MLB table, not only behind the Minors tab. */}
      {prospect && hasMlb && hasMinor && set !== "mil" && <div className="mt-4">{minorSection}</div>}
    </div>
  );
}
