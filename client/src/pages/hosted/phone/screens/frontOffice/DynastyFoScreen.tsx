/**
 * Front Office: Dynasty (spec block `fo-dynasty`, tools/s5.mjs). The five views as green tabs in one scrolling row;
 * League Assets in the spec's look: the first date, four tiles two by two and the best player as a plain line, one row a
 * team (seven-year Frank $ in Bebas with a to-scale bar, three seasons under the name), Hitters / Pitchers as the
 * segmented control and the age groups in a small menu, then the team picked's top assets as standard player rows.
 * Every Player, Draft Picks, Charts and the Team View are today's phone views under the tabs.
 *
 * Data: GET L/front-office/dynasty through today's DynastyFrontOffice hooks (useDfoProps: the place in the link, the
 * views this league offers, Rank By). No new reads.
 */
import { useEffect, useState, type ReactNode } from "react";
import type { DfoMetric, DfoPlayer, DfoTeam, DynastyFrontOffice as DynastyPage } from "@shared/hosted/foDynastyTypes";
import { posList } from "@shared/hosted/playerPositions";
import { DYNASTY_VIEWS, type DynastyView } from "../../../fun/frontOffice/foRoute";
import { useFoPlace, writeFoPlace } from "../../../fun/frontOffice/useFoRoute";
import { useFoPage } from "../../../fun/frontOffice/foEndpoints";
import { useDfoProps } from "../../../fun/frontOffice/dynasty/DynastyFrontOffice";
import { METRIC_LABEL, metricOf, metricsFor, playersByKey, rosterOf, type DfoProps } from "../../../fun/frontOffice/dynasty/dfoParts";
import { DfoPlayersPhone } from "../../../fun/frontOffice/dynasty/DfoPlayers";
import { DfoChartsPhone } from "../../../fun/frontOffice/dynasty/DfoCharts";
import { DfoTeamViewPhone } from "../../../fun/frontOffice/dynasty/DfoTeamView";
import { FoDraftPicks } from "../../../fun/frontOffice/FoDraftPicks";
import { countWord } from "../../../fun/frontOffice/kdFmt";
import { barWidth } from "../league/format";
import { sortRows } from "../../../fun/frontOffice/sortRows";
import { firstWithMine } from "../contracts/contractWords";
import { ageText } from "../player/cardModel";
import { HostedPlayerRow, HostedRoot, Kpis, PlayerList, QuietLine, SectionHead, Seg, ViewTabs, usd, val } from "../../primitives/HostedKit";
import type { HostedScreenProps } from "../../types";
import { AllButton, MenuButton, TeamBarRow, FoWaiting } from "./FoParts";
import { MenuSheet } from "../../primitives/MenuSheet";
import { dateLine, dynastyLine, seasonsLine } from "./foWords";
import "./fo.css";

const TEAMS_SHOWN = 4;
const ASSETS_SHOWN = 3;
/** The segmented control's metrics; the rest (the age groups, a salary league's salaries and surplus) sit in the menu. */
const SEG: readonly DfoMetric[] = ["value", "hit", "pit"];
const SEG_LABEL: Partial<Record<DfoMetric, string>> = { value: "All" };
/** The spec's shorter tile labels for the two that run long (shared/hosted/foDynasty.ts words them for the desktop). */
const tileLabel = (page: DynastyPage, t: { key: string; label: string }) => (t.key === "now" ? `Frank $ on Rosters, ${page.seasons[0]}` : t.key === "age" ? "Age, Weighted by Value" : t.label);
/** "Seven-Year Frank $": the head over the seven-year figures. */
const sevenHead = (page: DynastyPage) => `${countWord(page.seasons.length)}-Year Frank $`;

export function DynastyFoScreen({ ctx }: HostedScreenProps) {
  const [place, setPlace] = useFoPlace(DYNASTY_VIEWS);
  // Arriving from another tab can leave that tab's `view` in the link: rewritten once, as today's Front Office does.
  useEffect(() => { writeFoPlace(DYNASTY_VIEWS, {}); }, []);
  const q = useFoPage<DynastyPage>(ctx.leagueId, "dynasty");
  if (q.isLoading || q.error || !q.data) return <FoWaiting loading={q.isLoading} onRetry={() => { void q.refetch(); }} />;
  return <DynastyBody page={q.data} leagueId={ctx.leagueId} place={place} setPlace={setPlace} />;
}

/**
 * What another Front Office look draws inside today's tab row: League Assets' content, the
 * Team View's (the closest to a "my" tab: it opens on your team), and a line over Draft Picks. Each returns undefined to
 * keep today's.
 */
export interface DynastySlots {
  league?: (fo: DfoProps) => ReactNode | undefined;
  team?: (fo: DfoProps) => ReactNode | undefined;
  draftTop?: ReactNode;
}

/** Today's dynasty Front Office tab row and views, at the place in the link (`?view=`, `team`, `season`). */
export function DynastyBody({ page, leagueId, place, setPlace, slots = {} }: { page: DynastyPage; leagueId: string; place: Parameters<typeof useDfoProps>[0]["place"]; setPlace: Parameters<typeof useDfoProps>[0]["setPlace"]; slots?: DynastySlots }) {
  const { fo, items, view, pick } = useDfoProps({ page, leagueId, place, setPlace });
  if (!fo) return <HostedRoot><QuietLine>The Front Office fills in once the league has teams.</QuietLine></HostedRoot>;
  return (
    <>
      <HostedRoot><ViewTabs items={items.map((v) => ({ id: v.key, label: v.label }))} active={view} onChange={(id) => pick(id as DynastyView)} /></HostedRoot>
      {view === "picks" && slots.draftTop}
      {view === "assets" && (slots.league?.(fo) ?? <LeagueAssets fo={fo} />)}
      {view === "players" && <DfoPlayersPhone fo={fo} />}
      {view === "picks" && <FoDraftPicks leagueId={leagueId} teams={page.teams} myFranchiseId={page.myFranchiseId} isCommissioner={page.isCommissioner} phone />}
      {view === "charts" && <DfoChartsPhone fo={fo} />}
      {view === "team" && (slots.team?.(fo) ?? <DfoTeamViewPhone fo={fo} />)}
    </>
  );
}

function LeagueAssets({ fo }: { fo: DfoProps }) {
  const { page } = fo;
  const metrics = metricsFor(page);
  const seg = SEG.filter((m) => metrics.includes(m));
  const extra = metrics.filter((m) => !SEG.includes(m));
  const [segPick, setSeg] = useState<DfoMetric>(seg[0] ?? metrics[0] ?? "value");
  const [extraPick, setExtra] = useState<DfoMetric | null>(null);
  const [menu, setMenu] = useState(false);
  const [all, setAll] = useState(false);
  const [teamPick, setTeam] = useState<string | null>(null);
  const m: DfoMetric | null = extraPick ?? (metrics.includes(segPick) ? segPick : metrics[0] ?? null);
  const teams = m == null ? page.teams : sortRows(page.teams, (t) => t.total[m], -1);
  const top = Math.max(0, ...teams.map((t) => (m == null ? 0 : t.total[m] ?? 0)));
  const shown = all ? teams : firstWithMine(teams.map((t) => ({ teamId: t.franchiseId, t })), page.myFranchiseId, TEAMS_SHOWN).map((x) => x.t);
  const team = teams.find((t) => t.franchiseId === (teamPick ?? page.myFranchiseId)) ?? teams[0];
  const date = dateLine(page.dates[0]);
  const menuWord = extra.some((x) => x === "salary" || x === "net") ? "More" : "Age";
  const totalHead = m === "salary" || m === "net" ? "Total" : sevenHead(page);
  return (
    <HostedRoot>
      {date && <div className="onl">{date}</div>}
      <AssetTiles page={page} />
      <SectionHead title="League Assets" meta={m ? (m === "value" ? totalHead : `${METRIC_LABEL[m]}, ${totalHead}`) : undefined} />
      {(seg.length > 1 || extra.length > 0) && (
        <div className="ctl" style={{ paddingTop: 0 }}>
          <div>{seg.length > 1 && <Seg items={seg.map((k) => ({ id: k, label: SEG_LABEL[k] ?? METRIC_LABEL[k] }))} active={extraPick ? "" : segPick} onChange={(id) => { setSeg(id as DfoMetric); setExtra(null); }} />}</div>
          {extra.length > 0 && <MenuButton onClick={() => setMenu(true)} testId="fo-dyn-age">{extraPick ? METRIC_LABEL[extraPick] : menuWord}</MenuButton>}
        </div>
      )}
      <div style={{ height: 8 }} />
      {m == null ? <QuietLine>Frank has no dollars for these rosters yet.</QuietLine> : shown.map((t) => (
        <TeamBarRow key={t.franchiseId} me={t.mine} on={teamPick != null && t.franchiseId === team?.franchiseId} name={t.name} sub={seasonsLine(page.seasons, t.seasons.map((b) => metricOf(b, m)), (n) => usd(n, page.unit))}
          width={barWidth(t.total[m] ?? 0, top)} big={usd(t.total[m], page.unit)} onClick={() => setTeam(t.franchiseId)} testId={`fo-assets-team-${t.franchiseId}`} />
      ))}
      {teams.length > TEAMS_SHOWN && <AllButton n={teams.length} word="Teams" open={all} onClick={() => setAll(!all)} />}
      {team && <TopAssets fo={fo} team={team} />}
      {menu && (
        <MenuSheet title={menuWord} value={extraPick ?? ""} onClose={() => setMenu(false)} onPick={(v) => setExtra(v ? (v as DfoMetric) : null)}
          options={[{ value: "", label: menuWord === "Age" ? "All Ages" : "Frank $ by Group" }, ...extra.map((k) => ({ value: k, label: METRIC_LABEL[k] }))]} />
      )}
    </HostedRoot>
  );
}

/** League Assets' tiles two by two and the best player as a plain line. */
export function AssetTiles({ page }: { page: DynastyPage }) {
  const tiles = page.tiles.filter((t) => t.key !== "best");
  const line = dynastyLine(page.tiles, page.seasons.length);
  return (<>
    {tiles.length > 0 && <Kpis items={tiles.map((t) => ({ value: t.value, label: tileLabel(page, t) }))} n={2} />}
    {line && <div className="onl" style={{ paddingTop: 0 }}>{line}</div>}
  </>);
}

/** The team picked's best players by seven-year Frank $, three, then All N Players (the Team View lists every one). */
function TopAssets({ fo, team }: { fo: DfoProps; team: DfoTeam }) {
  const { page } = fo;
  const players = rosterOf(playersByKey(page), team);
  const count = players.length;
  if (players.length === 0) return <><SectionHead title={`${team.name}: Top Assets`} level={3} /><QuietLine>No players on this roster.</QuietLine></>;
  const row = (p: DfoPlayer) => (
    <HostedPlayerRow key={p.key} name={p.name} playerId={p.playerId} club={p.mlbTeam} pos={posList(p.positions).join(", ")}
      meta={[ageText(p.age), p.minors ? "In the Minors" : null]} right={page.shape.values ? val(p.total, page.unit) : undefined}
      detail={page.shape.values ? seasonsLine(page.seasons, p.values, (n) => val(n, page.unit)) : undefined} />
  );
  return (
    <>
      <SectionHead title={`${team.name}: Top Assets`} meta={page.shape.values ? sevenHead(page) : undefined} level={3} />
      <PlayerList more={count > ASSETS_SHOWN ? `All ${count} Players` : undefined} onMore={() => fo.setPlace({ view: "team", team: team.franchiseId }, { push: true })}>
        {players.slice(0, ASSETS_SHOWN).map(row)}
      </PlayerList>
    </>
  );
}
