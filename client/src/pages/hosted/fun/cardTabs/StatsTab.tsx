/**
 * The player card's Stats tab: first In This League, the league's own
 * categories for the season and Frank's projection row with the value and rank in this league (the card's profile
 * answer: its season and projection ranges); then the player page's stats table (StatsCard: Standard, Advanced,
 * Statcast and Minors, the percentile shading, the Career row) with the league's categories marked and Frank's
 * next-season line under his seasons. Display only.
 */
import { useQuery } from "@tanstack/react-query";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { StatsCard, type StatsCardProjection } from "@/components/player/StatsCard";
import { PageCard, SectionTitle } from "@/components/player/shared";
import { LEAGUE_COL_MARK, SideScroll } from "@/components/player/cardControls";
import { playerKeys } from "@/hooks/queries/players";
import { cn } from "@/lib/utils";
import { percentileBand } from "@shared/playerStatsCard";
import { categoryLineField, ledgerValueLine } from "@shared/hosted/ledgerLines";
import type { ScoringContext } from "@shared/hosted/scoringFormats";
import { catLabel, isPitchCat } from "../rosterRow";
import { fmtDollarTenths, fmtStat } from "../numbers";
import { cardStatFacts, TAB_NOTE } from "./statTabParts";

/** One range row of the profile answer (server/hosted/fun/playerProfile.ts RangeRow). */
interface RangeRow { key: string; label: string; box?: Record<string, number>; stats?: Record<string, number | null>; value: number | null; rank: number | null; projected?: boolean; season?: number }

/** Season -> stat key -> league percentile, a side each (GET /api/players/:id/stat-percentiles, StatsCard's own read). */
type Percentiles = Record<"hitting" | "pitching", Record<string, Record<string, number>>>;

/** The In This League rows' first cells: "2026 Season", "2027 Frank Proj" (in season, "Frank ROS Proj"). */
export function leagueStripLabels(year: number | null | undefined, proj: { season?: number } | null): { season: string; proj: string } {
  return { season: year ? `${year} Season` : "Season", proj: proj?.season ? `${proj.season} Frank Proj` : "Frank ROS Proj" };
}

/** In This League's note: how many of the league's categories show, and on which side. */
export function leagueStripNote(cats: readonly string[], sctx: ScoringContext): string {
  const pitching = cats.filter((c) => isPitchCat(c, sctx)).length;
  const side = pitching === 0 ? "hitting " : pitching === cats.length ? "pitching " : "";
  return `The league's ${cats.length} ${side}${cats.length === 1 ? "category" : "categories"}, priced in its own settings`;
}

function InThisLeague({ rows, cats, sctx, pcts, year }: {
  rows: { label: string; row: RangeRow; projected: boolean }[]; cats: string[]; sctx: ScoringContext; pcts: Percentiles | undefined; year: number | null;
}) {
  const th = "whitespace-nowrap border-b border-border px-2 py-[7px] text-right text-[11.5px] font-semibold text-muted-foreground";
  const td = "whitespace-nowrap border-b border-border/60 px-2 py-[7px] text-right";
  const pin = "sticky left-0 z-[1] bg-card pl-3.5 text-left shadow-[1px_0_0_hsl(var(--border))]";
  // The season row's cells are shaded by his MLB percentile that season, as the stats table below shades them.
  const band = (c: string) => {
    const side = isPitchCat(c, sctx) ? "pitching" : "hitting";
    const field = categoryLineField(c, side === "pitching" ? "P" : "H");
    return field && year != null ? percentileBand(pcts?.[side]?.[String(year)]?.[field]) : null;
  };
  return (
    <PageCard testId="card-in-this-league">
      <SectionTitle right={<span className="text-right text-[11.5px] text-muted-foreground">{leagueStripNote(cats, sctx)}</span>}>In This League</SectionTitle>
      <SideScroll label="In this league, scrolls sideways">
        <table className="w-full border-separate border-spacing-0 text-[12.5px] tabular-nums">
          <thead>
            <tr>
              <th scope="col" className={cn(th, pin, "text-left")}>Range</th>
              {cats.map((c) => <th key={c} scope="col" className={cn(th, LEAGUE_COL_MARK)}>{catLabel(c, sctx)}</th>)}
              <th scope="col" className={th}>Value</th>
              <th scope="col" className={cn(th, "pr-3.5")}>Rank</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ label, row, projected }) => (
              <tr key={row.key} className={projected ? "text-primary" : "text-foreground"} data-testid={`league-strip-${projected ? "proj" : "season"}`}>
                <th scope="row" className={cn(td, pin, projected ? "font-semibold" : "font-bold")}>{label}</th>
                {cats.map((c) => {
                  const v = row.stats?.[c];
                  const b = projected ? null : band(c);
                  return <td key={c} className={cn(td, b && `pct-band pct-${b}`)} data-band={b ?? undefined}>{v != null ? fmtStat(c, v) : "-"}</td>;
                })}
                <td className={cn(td, "font-bold text-primary")}>{row.value != null ? fmtDollarTenths(row.value) : "-"}</td>
                <td className={cn(td, "pr-3.5 font-bold")}>{row.rank != null ? `#${row.rank}` : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </SideScroll>
    </PageCard>
  );
}

/** The tab's body; `d` is the card's profile answer. cardTabs/index.tsx draws it inside its boundary. */
export function StatsTab({ d, playerId }: { d: any; playerId: string }) {
  const f = cardStatFacts(d, playerId);
  const ranges: RangeRow[] = d?.ranges ?? [];
  const season = ranges.find((r) => r.key === "season") ?? null;
  const proj = ranges.find((r) => r.projected) ?? null;
  // The season his stats are from ("2026 Season" in the 2027 offseason), not the league's season (the trend's year).
  const year: number | null = d?.statsSeason ?? d?.trend?.year ?? null;
  // StatsCard's own read (the same key), so the shading costs no second request.
  const pcts = useQuery<Percentiles>({ queryKey: playerKeys.statPercentiles(f.id), enabled: HAS_PLAYER_PAGES, staleTime: 10 * 60 * 1000 }).data;
  const labels = leagueStripLabels(year, proj);
  const strip = [
    ...(season ? [{ label: labels.season, row: season, projected: false }] : []),
    ...(proj ? [{ label: labels.proj, row: proj, projected: true }] : []),
  ];
  // Frank's full next season under his seasons; a rest-of-season line is not a season, so it stays in the strip only.
  const projection: StatsCardProjection | undefined = proj?.season
    ? { side: f.pitcher ? "pitching" : "hitting", season: proj.season, label: `${proj.season} Proj`, source: "Frank", line: ledgerValueLine(proj.box ?? {}, proj.stats ?? {}, f.role) }
    : undefined;
  return (
    <div className="flex flex-col gap-4" data-testid="card-stats-tab">
      {f.sideCats.length > 0 && strip.length > 0 && <InThisLeague rows={strip} cats={f.sideCats} sctx={f.sctx} pcts={pcts} year={year} />}
      {HAS_PLAYER_PAGES && <div className="flex flex-col gap-1.5">
        <PageCard>
          <StatsCard playerId={f.id} kind={f.pitcher ? "pitcher" : "hitter"} leagueStats={f.leagueStats} projection={projection} />
        </PageCard>
        <p className={TAB_NOTE}>
          Shading is his percentile among qualified MLB {f.pitcher ? "pitchers" : "hitters"} that season, as on the player page. The table scrolls sideways on a phone with Year pinned.
        </p>
      </div>}
    </div>
  );
}
