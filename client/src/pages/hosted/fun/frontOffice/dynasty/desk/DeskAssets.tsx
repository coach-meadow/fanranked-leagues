/**
 * League Assets on the framed desktop, two ways: every team a row of figures, or every team one long bar to scale, a
 * block a season. Either way a team opens to its players, the best first and then all of them.
 */
import { useState } from "react";
import { ordinal, plural } from "@shared/hosted/ordinal";
import { averageTeamAge, countsToward } from "@shared/hosted/foDynastyCharts";
import { DFO_ROSTER_SHOWN, type DfoMetric, type DfoPlayer, type DfoTeam } from "@shared/hosted/foDynastyTypes";
import { KeyMark, Segmented } from "../../../leagueFrame";
import { type SortState, sortRows } from "../../foParts";
import { share } from "../../kdParts";
import { METRIC_LABEL, metricOf, metricRank, metricText, metricsFor, playersByKey, rosterOf } from "../dfoParts";
import { Bar, Fig, FoCard, FoTable, PlayerCell, SegBar, TeamCell, TextLink, playerRow, useKeptLook, type DeskProps, type StatCol } from "./deskParts";

type Look = "table" | "bars";
const LOOKS: { key: Look; label: string }[] = [{ key: "table", label: "Clean Table" }, { key: "bars", label: "Seven-Season Bars" }];
/** A block a season, next season the darkest: navy, and green on the reader's team. */
const NAVY = ["#1C3155", "#33496F", "#4B6187", "#64799D", "#8092B0", "#9CABC2", "#B8C3D4"], GREEN = ["var(--brand-deep)", "var(--brand-ink)", "var(--brand-mid)", "var(--brand-soft)", "var(--brand-pale)", "var(--brand-faint)", "color-mix(in srgb, var(--brand-faint) 65%, white)"];
const ink = (mine: boolean, i: number) => (i >= (mine ? 3 : 4) ? "text-[#132339]" : "text-white");

export function DeskAssets({ fo }: { fo: DeskProps }) {
  const { page } = fo;
  const metrics = metricsFor(page);
  const [kept, setLook] = useKeptLook<Look>("assets", ["table", "bars"]);
  const look: Look = page.shape.values ? kept : "table";
  // A surplus can be under zero, which a bar cannot draw: it stays in the table.
  const offered = look === "bars" ? metrics.filter((m) => m !== "net") : metrics;
  const [picked, setMetric] = useState<DfoMetric>("value");
  const m = offered.includes(picked) ? picked : offered[0] ?? null;
  const [open, setOpen] = useState<string | null>(page.myFranchiseId);
  const [all, setAll] = useState(false);
  const toggle = (id: string) => { setOpen(open === id ? null : id); setAll(false); };
  const by = playersByKey(page);
  // The players the picked figure counts: Hitters lists the hitters alone.
  const listed = (t: DfoTeam) => rosterOf(by, t).filter((p) => countsToward(p, m));
  const roster = (t: DfoTeam) => (all ? listed(t) : listed(t).slice(0, DFO_ROSTER_SHOWN));
  const rest = (t: DfoTeam) => { const more = listed(t).slice(DFO_ROSTER_SHOWN); return (
    <span className="flex flex-wrap items-center gap-x-3.5 text-[12px] font-normal text-muted-foreground">
      {!all && more.length > 0 && <span>{plural(more.length, "more player")}{page.shape.values && more.length === t.rest?.count && t.rest.value != null ? `, ${fo.f.usd0(t.rest.value)} over seven years` : ""}</span>}
      {more.length > 0 && <TextLink onClick={() => setAll(!all)}>{all ? `Show the Top ${DFO_ROSTER_SHOWN}` : "Show All"}</TextLink>}
      <TextLink onClick={() => fo.setPlace({ view: "team", team: t.franchiseId }, { push: true })}>Team View ›</TextLink>
    </span>
  ); };
  const shared = { fo, m, open, toggle, roster, rest };
  return (
    <FoCard fo={fo} info={<><span>{page.copy.assetsNote}</span><span>{page.copy.assetsFoot}</span></>}>
      <div data-testid="fo-assets">
        {(page.shape.values || offered.length > 1) && (
          <Bar right={look === "bars" && page.seasons.map((y, i) => <KeyMark key={y} style={{ background: NAVY[i] }}>{y}</KeyMark>)}>
            {page.shape.values && <Segmented items={LOOKS} active={look} onChange={setLook} />}
            {offered.length > 1 && m && <span className="inline-flex items-center gap-2">Show<Segmented items={offered.map((key) => ({ key, label: METRIC_LABEL[key] }))} active={m} onChange={setMetric} label="What the seasons show" /></span>}
          </Bar>
        )}
        {look === "bars" && m ? <Bars {...shared} m={m} /> : <Table {...shared} />}
      </div>
    </FoCard>
  );
}

interface ViewProps { fo: DeskProps; m: DfoMetric | null; open: string | null; toggle: (id: string) => void; roster: (t: DfoTeam) => DfoPlayer[]; rest: (t: DfoTeam) => React.ReactNode }

const isPay = (m: DfoMetric) => m === "salary" || m === "net";

function Table({ fo, m, open, toggle, roster, rest }: ViewProps) {
  const { page, f } = fo;
  const { shape, league } = page;
  const [sort, setSort] = useState<SortState<string>>({ key: "tot", dir: -1 });
  const youngest = (t: DfoTeam) => (t.ageRank != null ? `${ordinal(t.ageRank)} youngest` : undefined);
  const pay = (p: DfoPlayer, k: number) => (p.salary?.seasons[k] != null ? f.usd(p.salary.seasons[k]) : "-");
  const cols: StatCol<DfoTeam>[] = [
    {
      k: "name", label: "Team", l: true, w: "180px", sv: (t) => t.name, total: "League",
      cell: (t) => <TeamCell fo={fo} t={t} onTeam={toggle} sub={<span className="text-[11px]">{[t.lastLine, open === t.franchiseId ? "Hide Roster" : "Show Roster"].filter(Boolean).join(" · ")}</span>} />,
      sub: (p) => <span className="block pl-[38px]"><PlayerCell p={p} /></span>,
    },
    ...(shape.earned ? [{ k: "earned", label: `${page.baseSeason} Earned`, sv: (t: DfoTeam) => t.earned, text: (t: DfoTeam) => f.usd0(t.earned), cell: (t: DfoTeam) => f.usd0(t.earned), sub: (p: DfoPlayer) => f.fv(p.earned), total: f.usd0(league.earned) }] : []),
    ...(m ? page.seasons.map((s, k): StatCol<DfoTeam> => ({
      k: `y${k}`, label: String(s), season: true, sv: (t) => metricOf(t.seasons[k], m), text: (t) => metricText(f, m, metricOf(t.seasons[k], m)),
      cell: (t) => { const r = metricRank(t.seasons[k], m); return <Fig b sub={r != null && ordinal(r)}>{metricText(f, m, metricOf(t.seasons[k], m))}</Fig>; },
      sub: (p) => (m === "salary" ? pay(p, k) : m === "net" ? "" : f.fv(p.values[k])), total: metricText(f, m, league.seasons[m][k]),
    })) : []),
    ...(m ? [{
      k: "tot", label: isPay(m) ? "Total" : "Seven-Year Total", sv: (t: DfoTeam) => t.total[m], text: (t: DfoTeam) => metricText(f, m, t.total[m]),
      cell: (t: DfoTeam) => <Fig b sub={t.totalRank[m] != null && ordinal(t.totalRank[m]!)}>{metricText(f, m, t.total[m])}</Fig>,
      sub: (p: DfoPlayer) => (isPay(m) ? "" : <b className="font-semibold">{f.fv(p.total)}</b>), total: metricText(f, m, league.total[m]),
    }] : []),
    ...(shape.values ? [{ k: "age", label: "Average Age", sv: (t: DfoTeam) => (t.age == null ? null : -t.age), text: (t: DfoTeam) => f.age(t.age), cell: (t: DfoTeam) => <Fig sub={youngest(t)}>{f.age(t.age)}</Fig>, sub: (p: DfoPlayer) => f.age(p.age), total: f.age(averageTeamAge(page.teams)) }] : []),
    ...(shape.minors ? [{ k: "minors", label: "In Minors", sv: (t: DfoTeam) => t.minors, text: (t: DfoTeam) => String(t.minors), cell: (t: DfoTeam) => t.minors, total: league.minors }] : []),
    ...(shape.picks ? [
      { k: "picks", label: "Picks Held", sv: (t: DfoTeam) => t.picks?.held, text: (t: DfoTeam) => (t.picks ? `${t.picks.held} of ${t.picks.of}` : "-"), cell: (t: DfoTeam) => (t.picks ? <Fig sub={plural(t.picks.firsts, "first")}>{t.picks.held} of {t.picks.of}</Fig> : "-"), total: league.picks },
      { k: "pkVal", label: "Pick Value", sv: (t: DfoTeam) => t.picks?.value, text: (t: DfoTeam) => f.pick(t.picks?.value), cell: (t: DfoTeam) => f.pick(t.picks?.value), total: f.pick(league.pickValue) },
    ] : []),
  ];
  return (
    <FoTable cols={cols} rows={page.teams} rowKey={(t) => t.franchiseId} mine={(t) => t.mine} sort={sort} onSort={setSort} total nameW={180}
      after={(t) => (open !== t.franchiseId ? [] : [...roster(t).map((p) => playerRow(cols, p)), { key: `rest-${t.franchiseId}`, className: "hidden", cells: {}, after: <div className="border-b border-border/70 bg-muted/25 py-2 pl-[58px] pr-5">{rest(t)}</div> }])} />
  );
}

function Bars({ fo, m, open, toggle, roster, rest }: ViewProps & { m: DfoMetric }) {
  const { page, f } = fo;
  const { shape, league } = page;
  const teams = sortRows(page.teams, (t) => t.total[m], -1);
  const max = Math.max(1, ...page.teams.map((t) => t.total[m] ?? 0));
  const seasonsOf = (p: DfoPlayer) => (m === "salary" ? p.salary?.seasons ?? [] : p.values);
  const len = (v: readonly (number | null)[]) => v.reduce((a: number, n) => a + Math.max(0, n ?? 0), 0);
  const maxPlayer = Math.max(1, ...page.players.map((p) => len(seasonsOf(p))));
  const grid = { gridTemplateColumns: ["250px minmax(0,1fr) 104px", shape.earned && "74px", "92px", shape.minors && "56px", shape.picks && "72px 72px"].filter(Boolean).join(" ") };
  const line = "grid items-center gap-x-3 border-b border-border/70 px-5";
  const bar = (mine: boolean, v: readonly (number | null)[], of: number, big: boolean) => (
    <SegBar h={big ? 26 : 15} width={share(len(v), of)} parts={v.map((n, i) => ({ key: String(page.seasons[i]), v: n ?? 0, color: (mine ? GREEN : NAVY)[i], ink: ink(mine, i), title: `${page.seasons[i]} ${big ? metricText(f, m, n) : f.fv(n)}`, text: big ? metricText(f, m, n) : undefined }))} />
  );
  const r = "text-right";
  return (
    <div className="overflow-x-auto"><div className="min-w-[860px] text-[13px]" data-testid="fo-season-bars">
      <div className={`${line} bg-muted/60 py-2 text-[12px] font-bold text-muted-foreground`} style={grid}>
        <span>Team</span><span>{METRIC_LABEL[m]} by Season, to Scale</span><span className={r}>{isPay(m) ? "Total" : "Seven-Year Total"}</span>{shape.earned && <span className={r}>Earned</span>}<span className={r}>Average Age</span>{shape.minors && <span className={r}>Minors</span>}{shape.picks && <><span className={r}>Picks Held</span><span className={r}>Pick Value</span></>}
      </div>
      {teams.map((t) => (
        <div key={t.franchiseId}>
          <div className={`${line} min-h-[46px] py-1.5 ${t.mine ? "bg-primary/10" : ""}`} style={grid}>
            <TeamCell fo={fo} t={t} onTeam={toggle} />
            {bar(t.mine, t.seasons.map((b) => metricOf(b, m)), max, true)}
            <span className={r}><Fig b sub={t.totalRank[m] != null && ordinal(t.totalRank[m]!)}>{metricText(f, m, t.total[m])}</Fig></span>
            {shape.earned && <span className={r}>{f.usd0(t.earned)}</span>}
            <span className={r}><Fig sub={t.ageRank != null && `${ordinal(t.ageRank)} youngest`}>{f.age(t.age)}</Fig></span>
            {shape.minors && <span className={r}>{t.minors}</span>}
            {shape.picks && <><span className={r}>{t.picks ? `${t.picks.held} of ${t.picks.of}` : "-"}</span><span className={r}>{f.pick(t.picks?.value)}</span></>}
          </div>
          {open === t.franchiseId && (<>
            {roster(t).map((p) => (
              <div key={p.key} className={`${line} bg-muted/25 py-1`} style={grid}>
                <span className="pl-[38px]"><PlayerCell p={p} /></span>
                {bar(t.mine, seasonsOf(p), maxPlayer, false)}
                <span className={`${r} font-semibold`}>{m === "salary" ? "" : f.fv(p.total)}</span>
                {shape.earned && <span className={r}>{f.fv(p.earned)}</span>}
                <span className={r}>{f.age(p.age)}</span>
              </div>
            ))}
            <div className="border-b border-border/70 bg-muted/25 py-2 pl-[58px] pr-5">{rest(t)}</div>
          </>)}
        </div>
      ))}
      <div className={`${line} bg-muted/60 py-2 font-bold`} style={grid}>
        <span>League</span><span className="text-[12px] font-semibold text-muted-foreground">{page.seasons.map((y, i) => (league.seasons[m][i] == null ? null : `${y} ${metricText(f, m, league.seasons[m][i])}`)).filter(Boolean).join(" · ")}</span><span className={r}>{metricText(f, m, league.total[m])}</span>{shape.earned && <span className={r}>{f.usd0(league.earned)}</span>}<span className={r}>{f.age(averageTeamAge(page.teams))}</span>{shape.minors && <span className={r}>{league.minors}</span>}{shape.picks && <><span className={r}>{league.picks}</span><span className={r}>{f.pick(league.pickValue)}</span></>}
      </div>
    </div></div>
  );
}
