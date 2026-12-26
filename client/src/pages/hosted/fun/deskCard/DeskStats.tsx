/**
 * The desktop hosted card's Stats tab: his line in this league, one season's
 * stats each with a bar to its MLB percentile, then every season in the four sets with no shading. The reads, the
 * columns and their formats are the player page's own (components/player/StatsCard.tsx).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { playerKeys } from "@/hooks/queries/players";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { TeamBadge } from "@/components/ui/team-badge";
import { buildMinorRows, CAREER_SETS, HIT_SETS, MINOR_HIT_COLS, MINOR_PITCH_COLS, PITCH_SETS, SET_LABELS, type StatPercentilesResponse, type StatSet, type StatsResponse } from "@/components/player/StatsCard";
import { seasonAge } from "@shared/baseball/seasonStatSets";
import { ledgerValueLine } from "@shared/hosted/ledgerLines";
import { Loading, LoadError } from "../AppShell";
import { cardStatFacts } from "../cardTabs/statTabParts";
import { leagueStripLabels, leagueStripNote } from "../cardTabs/StatsTab";
import { Segmented } from "../leagueFrame";
import { fmtDollarTenths, fmtStat } from "../numbers";
import { catLabel } from "../rosterRow";
import { CardTable, LINK, MARK_NOTE, MUTED_LINE, NAVY_TEXT, PercentRow, Sec, type TableRow } from "./parts";

const MLB_SETS = ["std", "adv", "sc"] as const;
/** This card's standard line reads runs, hits, doubles, homers, RBI, walks, strikeouts, steals; the player page keeps its own order. */
const HIT_ORDER = ["pa", "runs", "hits", "doubles", "hr", "rbi", "bb", "so", "sb"];
const HIT_STD = [...HIT_ORDER.map((k) => HIT_SETS.std.find((c) => c.key === k)!), ...HIT_SETS.std.filter((c) => !HIT_ORDER.includes(c.key))];
const DESK_HIT_SETS = { ...HIT_SETS, std: HIT_STD };
/** The longest heads, shortened so every Statcast column fits the card; the bars above and the hover carry the full name. */
const SHORT_HEAD: Record<string, string> = { "Sweet Spot %": "Sweet %", "Launch Angle": "Launch", "Sprint Speed": "Sprint" };
const Team = ({ team }: { team: string | null | undefined }) => (team ? <TeamBadge team={team} className="!font-sans !text-[11px]" /> : <>-</>);

export function DeskStats({ d, playerId }: { d: any; playerId: string }) {
  const f = cardStatFacts(d, playerId);
  const ranges: any[] = d?.ranges ?? [];
  const season = ranges.find((r) => r.key === "season") ?? null, proj = ranges.find((r) => r.projected) ?? null;
  const year: number | null = d?.statsSeason ?? d?.trend?.year ?? null;
  const labels = leagueStripLabels(year, proj);
  const strip = [...(season ? [{ label: labels.season, row: season, frank: false }] : []), ...(proj ? [{ label: labels.proj, row: proj, frank: true }] : [])];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5" data-testid="card-stats-tab">
      {f.sideCats.length > 0 && strip.length > 0 && (
        <Sec title="In This League" right={leagueStripNote(f.sideCats, f.sctx)} testId="card-in-this-league">
          <CardTable label="In this league" cols={[{ key: "range", label: "Range", w: 150 }, ...f.sideCats.map((c) => ({ key: `c:${c}`, label: catLabel(c, f.sctx) })), { key: "value", label: "Value" }, { key: "rank", label: "Rank" }]}
            rows={strip.map(({ label, row, frank }) => ({ key: row.key, tone: frank ? "frank" as const : undefined, testId: `league-strip-${frank ? "proj" : "season"}`, cells: {
              range: <b className="font-semibold">{label}</b>,
              ...Object.fromEntries(f.sideCats.map((c) => [`c:${c}`, row.stats?.[c] != null ? fmtStat(c, row.stats[c]) : "-"])),
              value: { v: row.value != null ? fmtDollarTenths(row.value) : "-", cls: "font-semibold" }, rank: { v: row.rank != null ? `#${row.rank}` : "-", cls: "font-semibold" },
            } }))} />
        </Sec>
      )}
      {HAS_PLAYER_PAGES && <SeasonStats f={f} proj={proj} />}
    </div>
  );
}

function SeasonStats({ f, proj }: { f: ReturnType<typeof cardStatFacts>; proj: any }) {
  const q = useQuery<StatsResponse>({ queryKey: playerKeys.stats(f.id) });
  const pcts = useQuery<StatPercentilesResponse>({ queryKey: playerKeys.statPercentiles(f.id), staleTime: 10 * 60 * 1000 }).data;
  const [year, setYear] = useState<string | null>(null);
  const [picked, setPicked] = useState<StatSet | null>(null);
  const [levels, setLevels] = useState(false);
  if (q.isLoading) return <Loading pad="px-0" />;
  if (q.error) return <LoadError pad="px-0" error={q.error} retry={() => q.refetch()} />;
  const data = q.data;
  const kind = f.pitcher ? "pitching" as const : "hitting" as const;
  const COLS = f.pitcher ? PITCH_SETS : DESK_HIT_SETS;
  const seasons = [...((f.pitcher ? data?.pitchingSeasons : data?.hittingSeasons) ?? [])].sort((a, b) => a.season - b.season);
  const career = (f.pitcher ? data?.pitchingCareer : data?.hittingCareer) ?? null;
  const minors = (f.pitcher ? data?.minorPitchingSeasons : data?.minorHittingSeasons) ?? [];
  const minorLevels = (f.pitcher ? data?.minorPitchingLevels : data?.minorHittingLevels) ?? [];
  const sets: StatSet[] = [...(seasons.length ? MLB_SETS : []), ...(minors.length ? ["mil" as const] : [])];
  if (!sets.length) return <Sec title="Season by Season"><div className={MUTED_LINE} data-testid="text-no-stats">No stats yet.</div></Sec>;
  const set = picked && sets.includes(picked) ? picked : sets[0];

  // The seasons with percentiles to draw, newest first.
  const ranked = seasons.filter((s) => Object.keys(pcts?.[kind]?.[String(s.season)] ?? {}).length > 0).reverse();
  const row = ranked.find((s) => String(s.season) === year) ?? ranked[0];
  const pct = row ? pcts?.[kind]?.[String(row.season)] ?? {} : {};
  const line = proj?.season ? ledgerValueLine(proj.box ?? {}, proj.stats ?? {}, f.role) as Record<string, number> : null;

  const splitLevels = minors.some((r) => String(r.level).includes("/"));
  const table = () => {
    if (set === "mil") {
      const cols = f.pitcher ? MINOR_PITCH_COLS : MINOR_HIT_COLS;
      return <CardTable label="Minor league seasons" testId="minor-league-stats" cols={[{ key: "year", label: "Year", w: 52 }, { key: "level", label: "Level", w: 120, right: false }, { key: "team", label: "Team", w: 58, right: false }, { key: "age", label: "Age", w: 44, right: true }, ...cols.map((c) => ({ key: c.key, label: c.label }))]}
        rows={buildMinorRows(minors, minorLevels, levels).map((r, i): TableRow => ({ key: `${r.season}-${r.level}-${i}`, tone: r._detail ? "quiet" : undefined, cells: { ...Object.fromEntries(cols.map((c) => [c.key, c.fmt(r[c.key])])), year: r._detail ? "" : <b className="font-semibold">{r.season}</b>, level: String(r.level ?? "-").split("/").join(", "), team: { v: r.org ? <Team team={r.org} /> : r.team ?? "-", cls: r.org ? "" : "!whitespace-normal" }, age: r.age ?? "-" } }))} />;
    }
    const cols = COLS[set];
    const rows: TableRow[] = seasons.map((r) => ({ key: String(r.season), cells: { ...Object.fromEntries(cols.map((c) => [c.key, c.fmt(r[c.key])])), year: <b className="font-semibold">{r.season}</b>, team: <Team team={r.team} />, age: r.age ?? "-" } }));
    if (set === "std" && line) rows.push({ key: "proj", tone: "frank", testId: "stats-row-projection", cells: { ...Object.fromEntries(cols.map((c) => [c.key, c.fmt(line[c.key])])), year: <b className="font-semibold">{proj.season} Proj</b>, team: "Projected", age: seasonAge(seasons, proj.season) ?? "-" } });
    if (career && CAREER_SETS.has(set)) rows.push({ key: "career", tone: "me", cells: { ...Object.fromEntries(cols.map((c) => [c.key, c.fmt(career[c.key])])), year: "Career", team: "-", age: "-" } });
    return <CardTable label={`${SET_LABELS[set]} stats by season`} testId="stats-tables" cols={[{ key: "year", label: "Year", w: set === "std" ? 82 : 52 }, { key: "team", label: "Team", w: 54, right: false }, { key: "age", label: "Age", w: 40, right: true }, ...cols.map((c) => ({ key: c.key, label: SHORT_HEAD[c.label] ?? c.label, title: SHORT_HEAD[c.label] ? c.label : undefined, mark: f.leagueStats.has(c.key) }))]} rows={rows} />;
  };
  return (
    <>
      {row && (
        <Sec title="Percentiles" testId="stats-percentiles" info={<span>His place among qualified MLB {f.pitcher ? "pitchers" : "hitters"} that season, 100 the best. A dash has no percentile.</span>}
          right={ranked.length > 1 ? <Segmented label="Season" items={ranked.slice(0, 5).map((s) => ({ key: String(s.season), label: String(s.season) }))} active={String(row.season)} onChange={setYear} /> : String(row.season)}>
          <div className="grid gap-x-[30px] md:grid-cols-3">
            {MLB_SETS.map((k) => (
              <div key={k} className="min-w-0">
                <div className={`pb-1 pt-3 text-[13px] font-semibold ${NAVY_TEXT}`}>{SET_LABELS[k]}</div>
                {COLS[k].filter((c) => c.key !== "pa" && c.key !== "ip").map((c) => <PercentRow key={c.key} label={c.label} value={c.fmt(row[c.key])} pct={pct[c.key]} cols="100px 46px minmax(0,1fr) 38px" />)}
              </div>
            ))}
          </div>
        </Sec>
      )}
      <Sec title="Season by Season" info={f.leagueStats.size > 0 ? <span>{MARK_NOTE}</span> : undefined}
        right={<>{set === "mil" && splitLevels && <button type="button" onClick={() => setLevels((v) => !v)} className={LINK} data-testid="toggle-level-splits">{levels ? "Hide level splits" : "Show level splits"}</button>}<Segmented label="Stat set" items={sets.map((k) => ({ key: k, label: SET_LABELS[k] }))} active={set} onChange={setPicked} /></>}>
        {table()}
      </Sec>
    </>
  );
}
