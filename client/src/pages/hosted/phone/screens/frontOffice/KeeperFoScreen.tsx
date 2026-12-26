/**
 * Front Office: Keepers (spec block `fo-keeper`, tools/s5.mjs). Six views as green tabs in one scrolling row; the Team
 * View joins My Keepers as its team picker. My Keepers in the spec's look: one status row, three tiles (keepers, spots
 * to fill, Frank $ kept with its place), "Most Frank $ first" with Rank By in a small menu, then the roster as standard
 * player rows with one 76 by 40 Keep button (filled with a check once kept). League Keepers is a to-scale bar of Frank $
 * kept per team with the league average marked. Every Player, Draft Pool, Draft Picks and Charts are today's phone views.
 *
 * The keeper ticks are today's desk (KeeperTeamView useDesk: every tick asks POST front-office/keepers/what-if, Save
 * Keepers is PUT /keepers), unchanged. Data: GET L/front-office/keepers through useKfoProps. No new reads.
 */
import { useEffect, useState, type ReactNode } from "react";
import type { KeeperFrontOffice as KeeperPage, KfoPlayer, KfoRosterRow, KfoTeam } from "@shared/hosted/foKeeperTypes";
import { ordinal } from "@shared/hosted/ordinal";
import { posList } from "@shared/hosted/playerPositions";
import { KEEPER_VIEWS, KEEPER_VIEW_LABEL, type KeeperView } from "../../../fun/frontOffice/foRoute";
import { useFoPlace, writeFoPlace } from "../../../fun/frontOffice/useFoRoute";
import { useFoPage } from "../../../fun/frontOffice/foEndpoints";
import { FoDraftPicks } from "../../../fun/frontOffice/FoDraftPicks";
import { mineFirst, sortRows } from "../../../fun/frontOffice/sortRows";
import { barWidth } from "../league/format";
import { useKfoProps } from "../../../fun/frontOffice/keeper/KeeperFrontOffice";
import { NO_TEAM_NOTE, useDesk } from "../../../fun/frontOffice/keeper/KeeperTeamView";
import { EveryPlayerPhone } from "../../../fun/frontOffice/keeper/EveryPlayer";
import { DraftPoolPhone } from "../../../fun/frontOffice/keeper/DraftPool";
import { KeeperChartsPhone } from "../../../fun/frontOffice/keeper/KeeperCharts";
import type { KfoProps } from "../../../fun/frontOffice/keeper/kfoProps";
import { ageText } from "../player/cardModel";
import { Chg, HostedPlayerRow, HostedRoot, Kpis, PlayerList, QuietLine, SectionHead, ViewTabs, usd, val, type RowAction } from "../../primitives/HostedKit";
import type { HostedScreenProps } from "../../types";
import { MenuButton, StatusRow, TeamBarRow, FoWaiting } from "./FoParts";
import { MenuRow, MenuSheet } from "../../primitives/MenuSheet";
import { dateLine } from "./foWords";
import { useHostedViewSettings } from "../../shell/viewSettingsContext";
import "./fo.css";

const ROWS_SHOWN = 6;
/** The spec's short tile labels, by the statement line they come from; any other line keeps its own label. */
const TILE_LABEL: Readonly<Record<string, string>> = { n: "Keepers", spots: "Spots to Fill", value: "Proj $ Kept" };

export function KeeperFoScreen({ ctx }: HostedScreenProps) {
  const [place, setPlace] = useFoPlace(KEEPER_VIEWS);
  useEffect(() => { writeFoPlace(KEEPER_VIEWS, {}); }, []);
  const q = useFoPage<KeeperPage>(ctx.leagueId, "keeper");
  if (q.isLoading || q.error || !q.data) return <FoWaiting loading={q.isLoading} onRetry={() => { void q.refetch(); }} />;
  return <KeeperBody page={q.data} leagueId={ctx.leagueId} place={place} setPlace={setPlace} />;
}

/**
 * What another Front Office look draws inside today's tab row: League Keepers' content, My
 * Keepers' (and the Team View's, for a reader with no team), and a line over the draft tab. Each returns undefined to
 * keep today's.
 */
export interface KeeperSlots {
  league?: (fo: KfoProps) => ReactNode | undefined;
  mine?: (fo: KfoProps) => ReactNode | undefined;
  /** Over the first draft tab (Draft Pool, else Draft Picks). */
  draftTop?: ReactNode;
}

/** Today's keeper Front Office tab row and views, at the place in the link (`?view=`, `team`, `season`). */
export function KeeperBody({ page, leagueId, place, setPlace, slots = {} }: { page: KeeperPage; leagueId: string; place: Parameters<typeof useKfoProps>[0]["place"]; setPlace: Parameters<typeof useKfoProps>[0]["setPlace"]; slots?: KeeperSlots }) {
  const { fo, views, view, pick } = useKfoProps({ page, leagueId, place, setPlace });
  if (!fo) return <HostedRoot><QuietLine>The Front Office fills in once the league has teams.</QuietLine></HostedRoot>;
  // The Team View joins My Keepers as its team picker; a reader with no team keeps it, under its own name.
  const hasMine = views.includes("mine");
  const tabs = views.filter((v) => v !== "team" || !hasMine);
  const active: KeeperView = view === "team" && hasMine ? "mine" : view;
  const label = (v: KeeperView) => (v === "mine" ? "My Keepers" : KEEPER_VIEW_LABEL[v]);
  const draftTab = tabs.includes("pool") ? "pool" : "picks";
  const top = active === draftTab ? slots.draftTop : null;
  return (
    <>
      <HostedRoot><ViewTabs items={tabs.map((v) => ({ id: v, label: label(v) }))} active={active} onChange={(id) => (id === "mine" ? setPlace({ view: "mine", team: null }, { push: true }) : pick(id as KeeperView))} /></HostedRoot>
      {top}
      {active === "keepers" && (slots.league?.(fo) ?? <LeagueKeepers fo={fo} />)}
      {(active === "mine" || active === "team") && (slots.mine?.(fo) ?? <MyKeepers fo={fo} />)}
      {active === "players" && <EveryPlayerPhone fo={fo} />}
      {active === "pool" && <DraftPoolPhone fo={fo} />}
      {active === "picks" && <FoDraftPicks leagueId={leagueId} teams={page.teams} myFranchiseId={page.myFranchiseId} isCommissioner={page.isCommissioner} roundValues={page.shape.cost === "pick"} phone />}
      {active === "charts" && <KeeperChartsPhone fo={fo} />}
    </>
  );
}

// ── League Keepers ───────────────────────────────────────────────────────────

/** Frank $ kept per team to scale, the league average marked; a team opens in My Keepers. Without Frank's dollars, the
 *  count kept. */
function LeagueKeepers({ fo }: { fo: KfoProps }) {
  const { page } = fo;
  const { shape } = page;
  const book = (t: KfoTeam) => t.books[fo.si] ?? t.books[0];
  const priced = shape.values;
  const teams = sortRows(page.teams, (t) => (priced ? book(t)?.value : book(t)?.n), -1);
  const top = Math.max(0, ...teams.map((t) => book(t)?.value ?? 0));
  // Where the amber mark sits: the read's Frank $ kept a team (the League Keepers tile's "$106 a team"), which is for the
  // first season, so only that season shows it.
  const avg = priced && fo.si === 0 ? page.facts?.perTeam ?? null : null;
  const date = dateLine(page.dates[0]);
  return (
    <HostedRoot>
      {date && <div className="onl">{date}</div>}
      <KeeperTiles page={page} />
      <SectionHead title="League Keepers" meta={priced ? `${page.seasons[fo.si] ?? page.season} Proj $ Kept` : "Kept"} />
      {teams.map((t) => {
        const b = book(t);
        return (
          <TeamBarRow key={t.franchiseId} me={t.mine} name={t.name} sub={t.setLine}
            width={priced ? barWidth(b?.value ?? 0, top) : null} mark={avg != null ? barWidth(avg, top) : null}
            big={priced ? usd(b?.value, page.unit) : `${b?.n ?? 0} of ${shape.count}`}
            onClick={() => fo.setPlace({ view: "mine", team: t.franchiseId }, { push: true })} testId={`fo-keepers-team-${t.franchiseId}`} />
        );
      })}
      {avg != null && <div className="onl" style={{ paddingBottom: 10 }}>The amber line marks the league average, {usd(avg, page.unit)} a team. Tap a team for its keepers.</div>}
    </HostedRoot>
  );
}

/** League Keepers' four tiles: keepers declared, Frank $ kept, players thrown back, the best player thrown back. */
export function KeeperTiles({ page }: { page: KeeperPage }) {
  return page.tiles.length > 0 ? <Kpis items={page.tiles.slice(0, 4).map((t) => ({ value: t.value, label: t.label }))} n={2} /> : null;
}

// ── My Keepers ───────────────────────────────────────────────────────────────

function MyKeepers({ fo }: { fo: KfoProps }) {
  const { page } = fo;
  const team = page.teams.find((t) => t.franchiseId === fo.teamId) ?? page.teams.find((t) => t.mine) ?? page.teams[0];
  if (!team) return <HostedRoot><QuietLine>{NO_TEAM_NOTE}</QuietLine></HostedRoot>;
  return <Desk key={team.franchiseId} fo={fo} base={team} />;
}

function Desk({ fo, base }: { fo: KfoProps; base: KfoTeam }) {
  const { page, rk } = fo;
  const { shape } = page;
  const d = useDesk(fo, base, page.views[base.franchiseId]);
  const { view } = d;
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState(false);
  const byId = new Map(page.players.filter((p) => p.franchiseId === base.franchiseId).map((p) => [p.playerId, p] as const));
  type Row = { r: KfoRosterRow; p: KfoPlayer };
  const free = shape.cost === "none";
  // The server's order: the most surplus first, the most Frank $ where keeping is free (shared/hosted/foKeeper.ts).
  const rows = view.roster.flatMap((r): Row[] => { const p = byId.get(r.playerId); return p ? [{ r, p }] : []; });
  const shown = all ? rows : rows.slice(0, ROWS_SHOWN);
  const lines = view.statement;
  const tileLines = ["n", "spots", "value"].map((k) => lines.find((l) => l.key === k)).filter((l): l is NonNullable<typeof l> => !!l);
  const rank = d.team.books[0]?.rank.value;
  const tiles = (tileLines.length ? tileLines : lines.slice(0, 3)).map((l) => {
    const c = l.cells[0];
    const main = l.key === "n" && c?.sub ? `${c.main} ${c.sub}` : c?.main ?? "-";
    const label = l.key === "value" && rank != null ? `${TILE_LABEL.value}, ${ordinal(rank)}` : TILE_LABEL[l.key] ?? l.label;
    return { value: main, label, tone: c?.mainTone === "up" ? ("g" as const) : c?.mainTone === "down" ? ("r" as const) : undefined };
  });
  const state = d.saved ? "saved" : view.changes > 0 ? view.changeLine.toLowerCase() : base.setLine.toLowerCase();
  const readOnly = shape.locked;
  const act = (r: KfoRosterRow, p: KfoPlayer): RowAction => {
    const kept = d.keep.has(r.playerId);
    if (r.cannotKeep) return { label: "Can't Keep", kind: "off", disabled: true, ariaLabel: `${p.name}: ${r.cannotKeep}` };
    if (readOnly) return { label: r.on ? "Kept" : "Back", kind: r.on ? "done" : "off", disabled: true };
    return { label: kept ? "Kept" : "Keep", kind: kept ? "done" : "out", onClick: () => d.toggle(r.playerId), ariaLabel: `${kept ? "Unkeep" : "Keep"} ${p.name}` };
  };
  const picker = mineFirst(page.teams).map((t) => ({ value: t.franchiseId, label: t.name }));
  const { deadline } = page;
  // Suggested Keepers, Clear and Undo sit in View Settings (spec fo-keeper Changes), on any team's desk while keepers are
  // open, as today's desk offers them; the change line under them answers each tap.
  useHostedViewSettings(readOnly ? null : (
    <div data-testid="fo-keep-whatif">
      <SectionHead title="What If" level={3} />
      <MenuRow label="Suggested Keepers" sub={view.suggestLine} onClick={() => d.fill(view.suggestedIds)} testId="fo-keep-suggest" />
      <MenuRow label="Clear" onClick={() => d.fill([])} testId="fo-keep-clear" />
      <MenuRow label="Undo" sub="Back to the keepers on file" onClick={d.undo} testId="fo-keep-undo" />
      <div className="onl" aria-live="polite" style={{ paddingBottom: 6 }}>{base.name}: {d.saved ? "Saved" : view.changeLine}</div>
    </div>
  ));
  return (
    <HostedRoot>
      <StatusRow>
        <b>{base.name}: {view.countLine}, {state}.</b>{view.saveNote ? ` ${view.saveNote}` : ""}
        {/* Today's desk line. Once declarations close the server's own note already gives the date, so it is not repeated. */}
        {deadline.day && !readOnly && (deadline.open || !view.saveNote) && <span data-testid="fo-keep-deadline"> Keeper Deadline {deadline.day}{deadline.away && deadline.open ? ` · ${deadline.away}` : ""}.</span>}
        {view.problem && <span className="hp5-bad"> {view.problem}</span>}
      </StatusRow>
      {tiles.length > 0 && <Kpis items={tiles} n={tiles.length} />}
      <div className="ctl" style={{ paddingTop: 0 }}>
        <div className="xs">{free ? "Most Proj $ first" : "Most surplus first"}</div>
        {rk.opt && <MenuButton onClick={() => setMenu(true)} testId="fo-keep-rankby">Rank By: {rk.head}</MenuButton>}
      </div>
      <div className="hp5-shpick">
        <SectionHead title={<>{base.name}{picker.length > 1 && <span className="hp5-caret" aria-hidden="true"> ▾</span>}</>} meta={shape.values ? `${page.seasons[0]} Proj $` : undefined} level={3} />
        {picker.length > 1 && (
          <select aria-label="Team" value={base.franchiseId} onChange={(e) => fo.setPlace({ team: e.target.value })}>
            {picker.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        )}
      </div>
      {rows.length === 0 ? <QuietLine>No players on this roster.</QuietLine> : (
        <PlayerList more={rows.length > ROWS_SHOWN ? (all ? "Show Fewer" : `All ${rows.length} Players`) : undefined} onMore={() => setAll(!all)}>
          {shown.map(({ r, p }) => (
            <HostedPlayerRow key={r.playerId} name={p.name} playerId={p.playerId} club={p.mlbTeam} pos={posList(p.positions).join(", ")}
              meta={[ageText(p.age), shape.cost === "pick" ? p.now : null, rk.text(p.playerId)]}
              right={free ? (shape.values ? val(r.value, page.unit) : undefined) : r.cost ?? "-"}
              detail={!free && shape.values ? <>Projected {val(r.value, page.unit)}{r.surplus != null && <> · <Chg n={r.surplus} unit={page.unit} /></>}</> : undefined}
              act={act(r, p)} />
          ))}
        </PlayerList>
      )}
      {view.canSave && !readOnly && (
        <div className="pad" style={{ marginTop: 10 }}>
          <button type="button" className="btn full" disabled={!!view.problem || d.saving} onClick={d.save} data-testid="fo-keep-save">{d.saving ? "Saving" : d.saved ? "Saved" : "Save Keepers"}</button>
        </div>
      )}
      {page.rules.length > 0 && (<>
        <SectionHead title="Keeper Rules" level={3} />
        <div className="stack"><div className="card">
          {page.rules.map((r) => <div key={r.k} className="lrow nodot" style={{ minHeight: 44 }}><span className="xs">{r.k}</span><span style={{ fontWeight: 600, textAlign: "right" }}>{r.v}</span></div>)}
        </div></div>
      </>)}
      <div style={{ height: 10 }} />
      {menu && rk.opt && (
        <MenuSheet title="Rank By" value={rk.opt.key} onClose={() => setMenu(false)} onPick={(v) => rk.pick(v)}
          options={(page.metrics?.options ?? []).map((o) => ({ value: o.key, label: o.label }))} />
      )}
    </HostedRoot>
  );
}
