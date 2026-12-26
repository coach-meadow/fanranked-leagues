/**
 * Dynasty Front Office, League Assets: every team's roster in Frank's dollars for the
 * seven seasons ahead, one row a team, with its age, its minor leaguers and its rookie picks. A switch picks what the
 * season columns show, a team opens to its best players, and the league's totals close the table. The phone shows three
 * seasons and the seven-year total. Every figure is a field of the page the server sent.
 */
import { useState } from "react";
import { PanelFoot, PanelNote, Seg } from "@/components/leagues/look/kit";
import { ordinal, plural } from "@shared/hosted/ordinal";
import { DFO_ROSTER_SHOWN, type DfoMetric, type DfoPlayer, type DfoTeam } from "@shared/hosted/foDynastyTypes";
import { cn } from "@/lib/utils";
import { HIT_ROW } from "../../AppShell";
import { GridButton, PhoneHead, PhoneTableCard, Scroll, Sub, TeamName, Tools, nextSort, rowTone, type SortState } from "../foParts";
import { useFoEndpoints } from "../foEndpoints";
import { GridTable, KPn, NoteRow, PhoneNote, SubRows, TeamButton, Tiles, V, yy, type Col } from "../kdParts";
import { LOOK_TABLE_MAX, METRIC_LABEL, metricOf, metricRank, metricText, metricsFor, playerLine, playersByKey, rosterOf, type DfoProps } from "./dfoParts";

/** A player's cell in a row opened under his team. */
function PlayerCell({ p, phone, minorsWord }: { p: DfoPlayer; phone?: boolean; minorsWord: string | null }) {
  return <><KPn id={p.playerId} name={p.name} phone={phone} /><Sub team={p.mlbTeam}>{playerLine(p, p.minors && minorsWord)}</Sub></>;
}

function useAssets(fo: DfoProps) {
  const { page } = fo;
  const metrics = metricsFor(page);
  const [pick, setMetric] = useState<DfoMetric>("value");
  const [sort, setSort] = useState<SortState<string>>({ key: "tot", dir: -1 });
  const [open, setOpen] = useState<string | null>(page.myFranchiseId);
  const metric = metrics.includes(pick) ? pick : metrics[0] ?? null;
  return { metrics, metric, setMetric, sort, onSort: (k: string) => setSort(nextSort(sort, k)), open, toggle: (id: string) => setOpen(open === id ? null : id), by: playersByKey(page) };
}

/** What a player's season cell prints under his team: his own dollars, or his salary where the columns show salaries. */
const playerCell = (fo: DfoProps, p: DfoPlayer, m: DfoMetric, k: number): string =>
  (m === "salary" ? (p.salary?.seasons[k] != null ? fo.f.usd(p.salary.seasons[k]) : "-") : m === "net" ? "" : fo.f.fv(p.values[k]));

export function LeagueAssets({ fo }: { fo: DfoProps }) {
  const { page, f } = fo;
  const { shape } = page;
  const a = useAssets(fo);
  const m = a.metric;
  const n = page.seasons.length;
  const picksTo = page.pickSeasons[page.pickSeasons.length - 1];
  const seasonCols: Col<DfoTeam>[] = m == null ? [] : page.seasons.map((s, k): Col<DfoTeam> => ({
    k: `y${k}`, label: String(s), w: "minmax(66px,.9fr)", sep: k === 0, sv: (t) => metricOf(t.seasons[k], m),
    cell: (t) => { const r = metricRank(t.seasons[k], m); return <V b={k === 0} sub={r != null ? ordinal(r) : undefined}>{metricText(f, m, metricOf(t.seasons[k], m))}</V>; },
    sub: (p: DfoPlayer) => playerCell(fo, p, m, k), total: metricText(f, m, page.league.seasons[m][k]),
  }));
  const cols: Col<DfoTeam>[] = [
    {
      k: "name", label: "Team", w: "minmax(230px,2fr)", l: true, sv: (t) => t.name,
      cell: (t) => <><TeamButton mine={t.mine} aria-expanded={a.open === t.franchiseId} onClick={() => a.toggle(t.franchiseId)} teamId={t.franchiseId}>{t.name}</TeamButton><Sub>{[t.lastLine, a.open === t.franchiseId ? "Hide Roster" : "Show Roster"].filter(Boolean).join(" · ")}</Sub></>,
      sub: (p: DfoPlayer) => <span className="block pl-[18px]"><PlayerCell p={p} minorsWord="In the Minors" /></span>, total: <b>League</b>,
    },
    ...(shape.earned ? [{ k: "earned", label: "Earned", w: "minmax(60px,.7fr)", sep: true, sv: (t: DfoTeam) => t.earned, cell: (t: DfoTeam) => f.usd0(t.earned), sub: (p: DfoPlayer) => f.fv(p.earned), total: f.usd0(page.league.earned) }] : []),
    ...seasonCols,
    ...(m != null ? [{
      k: "tot", label: m === "salary" || m === "net" ? `${page.salarySeasons}-Season Total` : "Seven-Year Total", w: "minmax(126px,1.1fr)", sep: true, sv: (t: DfoTeam) => t.total[m],
      cell: (t: DfoTeam) => <V b sub={t.totalRank[m] != null ? ordinal(t.totalRank[m]!) : undefined}>{metricText(f, m, t.total[m])}</V>,
      sub: (p: DfoPlayer) => (m === "salary" || m === "net" ? "" : <b className="font-semibold">{f.fv(p.total)}</b>), total: metricText(f, m, page.league.total[m]),
    }] : []),
    ...(shape.values ? [{
      k: "age", label: "Average Age", w: "minmax(100px,.8fr)", sep: true, sv: (t: DfoTeam) => (t.age == null ? null : -t.age),
      cell: (t: DfoTeam) => <V sub={t.ageRank != null ? `${ordinal(t.ageRank)} youngest` : undefined}>{f.age(t.age)}</V>, sub: (p: DfoPlayer) => f.age(p.age),
    }] : []),
    ...(shape.minors ? [{ k: "minors", label: "In Minors", w: "minmax(64px,.7fr)", sep: !shape.values, sv: (t: DfoTeam) => t.minors, cell: (t: DfoTeam) => t.minors, total: page.league.minors }] : []),
    ...(shape.picks ? [
      { k: "picks", label: "Picks Held", w: "minmax(74px,.8fr)", sep: true, sv: (t: DfoTeam) => t.picks?.held, cell: (t: DfoTeam) => (t.picks ? <V b sub={plural(t.picks.firsts, "first")}>{t.picks.held} of {t.picks.of}</V> : "-"), total: page.league.picks },
      { k: "pkVal", label: "Pick Value", w: "minmax(70px,.8fr)", sv: (t: DfoTeam) => t.picks?.value, cell: (t: DfoTeam) => f.pick(t.picks?.value), total: f.pick(page.league.pickValue) },
    ] : []),
  ];
  const roster = (shape.values ? 1 : 0) + (shape.minors ? 1 : 0);
  const groups = [
    { span: 1 },
    ...(shape.earned ? [{ span: 1, sep: true, label: String(page.baseSeason) }] : []),
    ...(m != null ? [{ span: n, sep: true, label: `${METRIC_LABEL[m]}${m === "value" || m === "salary" || m === "net" ? "" : " Proj $"} by Season` }, { span: 1, sep: true, label: m === "salary" || m === "net" ? "Total" : "Seven Years" }] : []),
    ...(roster ? [{ span: roster, sep: true, label: "Roster" }] : []),
    ...(shape.picks ? [{ span: 2, sep: true, label: `Rookie Picks to ${picksTo}` }] : []),
  ];
  return (
    <div data-testid="fo-assets">
      {!fo.bare && <PanelNote>{page.copy.assetsNote}</PanelNote>}
      {a.metrics.length > 1 && m != null && (
        <Tools>
          <span className="text-[12px] text-muted-foreground">Show</span>
          <Seg items={a.metrics.map((key) => ({ key, label: METRIC_LABEL[key], testId: `fo-metric-${key}` }))} active={m} onChange={a.setMetric} itemClassName="min-h-[28px]" label="What the season columns show" />
        </Tools>
      )}
      {/* The synced look's card is 1174px inside: its columns' least widths fit in it (LOOK_TABLE_MAX), so it never scrolls. */}
      <Scroll minWidth={cols.length > 8 ? (fo.bare ? LOOK_TABLE_MAX : 1180) : 760}>
        <GridTable cols={cols} rows={page.teams} rowKey={(t) => t.franchiseId} sort={a.sort} onSort={a.onSort} groups={groups} tone={(t, i) => rowTone(i, t.mine)} total rowTestId={(t) => `fo-assets-team-${t.franchiseId}`}
          after={(t) => a.open === t.franchiseId && (<>
            <SubRows cols={cols} rows={rosterOf(a.by, t).slice(0, DFO_ROSTER_SHOWN)} rowKey={(p: DfoPlayer) => p.key} />
            {t.rest && <NoteRow><span className="pl-[18px]">{fo.bare ? `${plural(t.rest.count, "More Player", "More Players")} in the Team View` : <>The other {plural(t.rest.count, "player")} on the roster{shape.values && t.rest.value != null ? ` add ${f.usd0(t.rest.value)} over seven years` : ""}. The Team View lists every one.</>}</span></NoteRow>}
          </>)} />
      </Scroll>
      {!fo.bare && <PanelFoot>{page.copy.assetsFoot}</PanelFoot>}
    </div>
  );
}

// ── Phone ────────────────────────────────────────────────────────────────────

export function LeagueAssetsPhone({ fo }: { fo: DfoProps }) {
  const { phoneCard } = useFoEndpoints();
  const { page, f } = fo;
  const a = useAssets(fo);
  const m = a.metric;
  const cols: Col<DfoTeam>[] = [
    {
      k: "name", label: "Team", w: "minmax(0,1fr)", l: true, sv: (t) => t.name,
      cell: (t) => <button type="button" aria-expanded={a.open === t.franchiseId} onClick={() => a.toggle(t.franchiseId)} className={cn("block w-full border-0 bg-transparent p-0 text-left", HIT_ROW)}><TeamName mine={t.mine} id={t.franchiseId}>{t.name}</TeamName>{t.lastLine && <Sub>{t.lastLine}</Sub>}</button>,
      sub: (p: DfoPlayer) => <PlayerCell p={p} phone minorsWord="Minors" />,
    },
    ...(m == null ? [] : [0, 1, 2].filter((k) => k < page.seasons.length).map((k): Col<DfoTeam> => ({
      k: `y${k}`, label: yy(page.seasons[k]), w: "52px", sep: k === 0, sv: (t) => metricOf(t.seasons[k], m), cell: (t) => <V b={k === 0}>{metricText(f, m, metricOf(t.seasons[k], m))}</V>, sub: (p: DfoPlayer) => playerCell(fo, p, m, k),
    }))),
    ...(m == null ? [] : [{ k: "tot", label: m === "salary" || m === "net" ? "Total" : "7-Yr", w: "62px", sep: true, sv: (t: DfoTeam) => t.total[m], cell: (t: DfoTeam) => <V b>{metricText(f, m, t.total[m])}</V>, sub: (p: DfoPlayer) => (m === "salary" || m === "net" ? "" : <b className="font-semibold">{f.fv(p.total)}</b>) }]),
  ];
  return (
    <div data-testid="fo-assets">
      <Tiles tiles={page.tiles} phone />
      <PhoneHead>League Assets</PhoneHead>
      {a.metrics.length > 1 && m != null && (
        <div className="grid grid-cols-3 gap-1.5 px-3 pb-2.5 pt-1">
          {a.metrics.map((key) => <GridButton key={key} on={key === m} onClick={() => a.setMetric(key)} data-testid={`fo-metric-${key}`}>{METRIC_LABEL[key]}</GridButton>)}
        </div>
      )}
      <PhoneTableCard on={phoneCard}>
      <GridTable cols={cols} rows={page.teams} rowKey={(t) => t.franchiseId} sort={a.sort} onSort={a.onSort} tone={(t, i) => rowTone(i, t.mine)} phone rowTestId={(t) => `fo-assets-team-${t.franchiseId}`}
        after={(t) => a.open === t.franchiseId && (<>
          <SubRows cols={cols} rows={rosterOf(a.by, t).slice(0, DFO_ROSTER_SHOWN)} rowKey={(p: DfoPlayer) => p.key} phone />
          {t.rest && <NoteRow phone>{fo.bare ? `${plural(t.rest.count, "More Player", "More Players")} in the Team View` : `The other ${plural(t.rest.count, "player")} are in the Team View.`}</NoteRow>}
        </>)} />
      </PhoneTableCard>
      {!fo.bare && <PhoneNote>{page.shape.values ? "The projected dollars on each roster by season, and the seven-year total. Tap a team for its best players." : "Tap a team for its players."}</PhoneNote>}
    </div>
  );
}
