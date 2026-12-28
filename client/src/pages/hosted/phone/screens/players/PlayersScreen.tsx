/**
 * Spec block `players` (Players: Free Agents), in direction B, "Quick Views", with the two-line
 * rows B1b, "Two-Line Scroll". The frame: search and
 * Players Settings in the title bar; green-underline tabs (in season Best, Streamers or Probables, Prospects, Watching;
 * offseason Best, Prospects, Watching, Everyone); Hitters or Pitchers; the positions as one row of buttons; the count
 * with its (i) and the adds used or Adds Closed; a settings line while a setting is changed; a note line where the list
 * needs one. The rows are PlayersRows (B1b); Players Settings is PlayersSettings.
 *
 * Every action runs through today's code: usePlayersBoard (the same state, reads, pages and watch list as today's
 * phone list, with the read and range Players Settings picks), usePlayerAdds inside it (Add and Claim go to My Team, or
 * today's confirm sheet). Streamers lists the Streamers read's rows on the same rows; its "pushing" categories are the
 * green heads. What the screen shows is decided in shared/hosted/playersQuickViews.ts and the board.
 */
import "./players.css";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { textMeasurer } from "@/lib/textWidth";
import { useQuery } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { usePlayersBoard } from "../../../fun/AvailablePlayers";
import { useSeasonValueView } from "../../../fun/SeasonValuePicker";
import { IntlBoard } from "../../../fun/IntlBoard";
import { InjuryTagBadge } from "../../../fun/InjuryTagBadge";
import { PlayerOverrideMark, usePlayerCard } from "../../../fun/PlayerCard";
import { ProRow, fmtMoney, fmtPts, posList } from "../../../fun/AppShell";
import { catLabel } from "../../../fun/rosterRow";
import { useLeagueScoring } from "../../../fun/leagueScoring";
import { VALUE_READ_SORTS, nextSort } from "../../../fun/playersFilters";
import { pageLinks } from "../../../fun/pager";
import { VALUE_VIEW_COPY } from "@shared/baseball/valueViews";
import { seasonValueRead } from "@shared/baseball/seasonValueRead";
import { lineCats } from "@shared/hosted/categoryOrder";
import { PICKUP_SURPLUS_TIP } from "@shared/hosted/keeperOutlook";
import { addsUsedLabel } from "@shared/hosted/rules";
import { shortDate } from "@shared/playerStatsCard";
import {
  neededCats, quickCountWords, quickHeadsInfo, quickRangeChoices, quickTabFilters, quickTabForPool, quickTabOnSlot, quickTabs, quickValueHead, quickValueInfo, streamRowsShown,
  type QuickPool, type QuickRangeKey, type QuickTab,
} from "@shared/hosted/playersQuickViews";
import { InfoTap } from "../../primitives/InfoTap";
import { ClubChip, HostedRoot, NvSeg, QuietLine, Seg, ViewTabs } from "../../primitives/HostedKit";
import { useHostedBar } from "../../shell/barContext";
import { useHostedSettingsOpener } from "../../shell/viewSettingsContext";
import { HostedIcon } from "../../icons";
import type { HostedScreenProps } from "../../types";
import { PlayersRows, type RowHead, type RowValue } from "./PlayersRows";
import { PlayersSettings, type PlayersSheet, type SortChoice } from "./PlayersSettings";
import { clsx as cx } from "clsx";
import { fmtIsoWeekday } from "@shared/hosted/etTime";

/** The Streamers read (GET /fun/streams), as far as this screen reads it. */
interface StreamsRead {
  from: string; to: string; line: string; push: string[];
  rows: { id: string; name: string; team: string; positions: string[]; rank: number | null; dollars: number | null; games: number; why: string[];
    ytd?: Record<string, number | null> | null; points?: number | null; rate?: number | null; net?: number | null; rateRank?: number | null; netRank?: number | null }[];
}

/** The pager under the list (today's Pager: */
function Pager({ page, pages, start, end, total, onPage }: { page: number; pages: number; start: number; end: number; total: number; onPage: (n: number) => void }) {
  if (total === 0) return null;
  return (
    <div className="pgr">
      <span>{start + 1} to {end} of {total.toLocaleString()}</span>
      {pages > 1 && (
        <nav className="pgb" aria-label="Pages">
          {page > 1 && <button type="button" onClick={() => onPage(page - 1)} aria-label="Previous page"><HostedIcon name="back" size="s" /></button>}
          {pageLinks(page, pages).map((n, i) => n == null
            ? <i key={`gap${i}`}>…</i>
            : <button key={n} type="button" className={n === page ? "on" : undefined} aria-current={n === page ? "page" : undefined} onClick={() => onPage(n)}>{n}</button>)}
          {page < pages && <button type="button" onClick={() => onPage(page + 1)} aria-label="Next page"><HostedIcon name="chev" size="s" /></button>}
        </nav>
      )}
    </div>
  );
}

export function PlayersScreen({ ctx }: HostedScreenProps) {
  const leagueId = ctx.leagueId;
  const offseason = !!ctx.offseason;
  const [readPicked, setRead] = useSeasonValueView(leagueId, "players");
  const [range, setRange] = useState<QuickRangeKey>("season");
  const b = usePlayersBoard({ leagueId, onAddViaTeam: ctx.addViaTeam, read: readPicked, range });
  // A league's own category names itself (R+RBI's "Runs Plus RBI", never the key R_RBI).
  const sctx = useLeagueScoring();
  const openCard = usePlayerCard();
  const [tabPicked, setTab] = useState<QuickTab>("best");
  const [sheet, setSheet] = useState<PlayersSheet | null>(null);
  const scrollX = useRef(0);
  const slot = b.slot;
  const data = b.av.data;

  // Search sits in the title bar beside Players Settings; the field opens over Hitters or Pitchers.
  const searchOn = b.searchOpen || !!b.q;
  const { setQ, setSearchOpen } = b;
  const toggleSearch = useCallback(() => { if (searchOn) { setQ(""); setSearchOpen(false); } else setSearchOpen(true); }, [searchOn, setQ, setSearchOpen]);
  useHostedBar({ title: ctx.league?.name ?? "", sub: "", search: { on: searchOn, toggle: toggleSearch, label: "Search players" } });
  const openSettings = useCallback(() => setSheet("view"), []);
  useHostedSettingsOpener(openSettings);

  // The Streamers read: its rows on the Streamers tab, its "pushing" categories as the green heads. Dynasty, in season.
  const streamsQ = useQuery<StreamsRead>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/streams?slot=${slot}`], staleTime: 10 * 60_000, retry: false, enabled: b.dynasty && !offseason });
  const streams = streamsQ.data ?? null;

  const tabs = quickTabs(slot, offseason, { streams: b.dynasty, probables: b.canProbables || b.dynasty, prospects: b.dynasty });
  const tab: QuickTab = tabs.some((t) => t.key === tabPicked) ? tabPicked : "best";
  const pickTab = (k: QuickTab) => { const f = quickTabFilters(k); setTab(k); b.setScope(f.scope); b.setPool(f.pool); b.setSort(null); };
  const pickSlot = (s: "H" | "P") => {
    if (s === slot) return;
    const next = quickTabOnSlot(tab, s);
    b.switchSlot(s); setTab(next); b.setScope(quickTabFilters(next).scope);
  };
  const pickPool = (p: QuickPool) => { b.setPool(p); b.setScope("fa"); setTab(quickTabForPool(p)); };

  const searching = !!b.qd;
  const streamList = tab === "streams" && !searching;
  const ptsValue: boolean = b.ptsValue;
  const read = b.read;
  const statsSeason: number = data?.statsSeason ?? new Date().getFullYear();

  // The stat line: the lead cell, then every category the league scores in the site's order (fantasy points first where
  // the board shows them). The lead's own key (AB under H/AB, IP) never repeats as a category: the head, the sort sheet
  // and the cells are keyed by it.
  const catKeys: string[] = [...(b.statKeys.includes("PTS") ? ["PTS"] : []), ...lineCats(b.statKeys.filter((k: string) => k !== "PTS" && k !== b.leadKey), slot)];
  const need = neededCats(streams?.push, catKeys, offseason);
  // A league's own category can carry a long name; its head's track fits it (10px bold, plus the sort arrow).
  const measure = useMemo(() => textMeasurer(), []);
  const cats: RowHead[] = catKeys.map((k) => {
    const label = k === "PTS" ? "Pts" : catLabel(k, sctx);
    return { key: k, label, need: need.includes(k), ...(sctx?.custom.has(k) ? { minW: measure(label, "700", 10) + 14 } : {}) };
  });
  const lead: RowHead = { key: b.leadKey, label: b.bandCols[0] };
  const rankKey = VALUE_READ_SORTS[read].rank;
  // A site that prices nobody shows where he ranks overall in the value's place.
  const noDollars = !!data?.noDollars;
  const valueKey = ptsValue ? "points" : noDollars ? "overall" : VALUE_READ_SORTS[read].dollars;
  const valueHead = quickValueHead({ points: ptsValue, offseason, statsSeason, read, noDollars });
  const rank: RowHead = { key: rankKey, label: "#" };
  const value: RowHead = { key: valueKey, label: valueHead };
  const onSort = (key: string) => b.setSort(nextSort(b.sort, key));

  // The rows: the board's page, or the Streamers read's rows (in its order, at the position picked, by the head sorted).
  const streamRows = streamList && streams
    ? streamRowsShown(streams.rows, b.pos, b.sort).map((r) => ({ ...r, hasLine: true, stream: { games: r.games, why: r.why } }))
    : [];
  const rows: any[] = streamList ? streamRows : b.players;
  const total: number = streamList ? streamRows.length : b.total;

  const valueOf = (p: any): RowValue => {
    if (ptsValue) return { rank: p.rank ?? null, text: p.points != null ? fmtPts(p.points) : "-" };
    const v = seasonValueRead(p, read);
    if (noDollars) return { rank: v.rank, text: v.overall != null ? String(v.overall) : "-" };
    return { rank: v.rank, text: v.dollars != null ? fmtMoney(Math.round(v.dollars)) : "-", pickup: !p.owner && p.pickup ? p.pickup : null };
  };

  const addCol = !!b.canAdd && !b.roster?.addsClosed;
  const add = (p: any): ReactNode => {
    const a = b.addFor(p);
    if (!a) return <span className="fa" aria-hidden />;
    if (a.kind === "locked") return <span className="fa lk" title={a.title} aria-label={a.ariaLabel}><Lock aria-hidden /></span>;
    if (a.kind === "off") return <button type="button" className="fa off" disabled title={a.title} aria-label={a.ariaLabel}><HostedIcon name="plus" /></button>;
    return <button type="button" className={cx("fa", a.kind === "claim" && "claim")} onClick={() => b.startAdd(p)} title={a.title} aria-label={a.ariaLabel}><HostedIcon name="plus" /></button>;
  };
  const star = (p: any): ReactNode => {
    const on = b.watched.has(p.id);
    return <button type="button" className={cx("fw", on && "on")} onClick={() => b.flipWatch(p)} aria-pressed={on} aria-label={on ? `Stop watching ${p.name}` : `Watch ${p.name}`}><HostedIcon name="star" /></button>;
  };
  const other = (p: any) => !!(b.qd && p.kind && p.kind !== slot);
  const name = (p: any): ReactNode => (
    <>
      <button type="button" className="pn" onClick={() => openCard?.(p.id, p.name)}>{p.name}</button>
      <PlayerOverrideMark id={p.id} />
      {b.started && !p.alive && <i className="tg">Out</i>}
      {other(p) && <i className="tg">{p.kind === "P" ? "Pitcher" : "Hitter"}</i>}
    </>
  );
  const meta = (p: any): ReactNode => {
    const g = b.nextGame(p);
    const bits: ReactNode[] = [];
    if (p.owner) bits.push(<span className="own">{p.owner}</span>);
    if (p.stream) bits.push(<span>{p.stream.games} Games{p.stream.why.length ? ` · ${p.stream.why.map((w: string) => catLabel(w, sctx)).join(", ")}` : ""}</span>);
    else if (b.showStarts && !searching) bits.push(<span>{p.starts7?.length ? `${p.starts7.length} ${p.starts7.length === 1 ? "Start" : "Starts"}: ${p.starts7.map((x: any) => `${fmtIsoWeekday(x.date)} ${x.home ? "v" : "@"} ${x.opp ?? "TBD"}`).join(", ")}` : "No Start Announced"}</span>);
    else if (g) bits.push(<span className="gmv">{g.home ? "v" : "@"} {g.opp && <ClubChip team={g.opp} />} {fmtIsoWeekday(g.date)}{g.start ? ` ${b.clock(g.start)}` : ""}</span>);
    return (
      <>
        {p.team && <ClubChip team={p.team} />}
        <span>{posList(p.positions).join(", ")}</span>
        {p.owner && p.salary ? <i className="sbadge">{p.salary}</i> : !p.owner && p.pickup ? <i className="sbadge">{fmtMoney(p.pickup.salary)}</i> : null}
        {p.injuryTag ? <InjuryTagBadge tag={p.injuryTag} /> : p.onIl && <i className="mk il" title="On the injured list" aria-label="On the injured list">IL</i>}
        {p.prospect && <i className="mk p" title="Prospect" aria-label="Prospect">P</i>}
        {!p.prospect && p.inMinors && <i className="mk m" title="In the minors" aria-label="In the minors">M</i>}
        {bits.map((x, i) => <span key={i} className="fmb"><span className="sep">·</span>{x}</span>)}
      </>
    );
  };

  // The count line: how many, with the value's (i); the adds used, or Adds Closed with its words.
  const valueInfo = quickValueInfo({ points: ptsValue, statsSeason, read, readNote: VALUE_VIEW_COPY[read].note, pickupTip: data?.pickupHead ? PICKUP_SURPLUS_TIP : null, noDollars });
  const roster = b.roster;
  const addsWords = addsUsedLabel(roster?.budget);
  const limit: ReactNode = roster?.addsClosed
    ? <span className="lim gray">Adds Closed<InfoTap title="Adds Closed" text={roster.addsClosed} /></span>
    : addsWords ? <span className={cx("lim", !!b.limitReason && "bad")}>{addsWords}</span>
    : b.limitLine ? <span className={cx("lim", b.limitLine.red && "bad")}>{b.limitLine.text}</span>
    : null;
  const countWords = quickCountWords(tab, total, b.qd);

  // The settings line, while a setting is not its default.
  const ranges = quickRangeChoices(data?.capabilities, offseason, statsSeason);
  const sorts: SortChoice[] = [{ key: valueKey, label: ptsValue ? "Pts" : noDollars ? "Overall" : read === "gross" ? "$" : VALUE_VIEW_COPY[read].head }, { key: lead.key, label: lead.label }, ...cats.map((c) => ({ key: c.key, label: c.label }))];
  const sortName = !b.sort ? null : b.sort.key === rankKey ? "Rank" : sorts.find((s) => s.key === b.sort!.key)?.label ?? null;
  const set = [
    range !== "season" ? ranges.find((r) => r.key === range)?.label : null,
    !ptsValue && read !== "gross" ? VALUE_VIEW_COPY[read].head : null,
    b.team ? `Club: ${b.team}` : null,
    b.pool === "il" ? "Pool: IL" : b.pool === "all" ? "Pool: Everyone" : null,
    sortName ? `By ${sortName}` : null,
  ].filter(Boolean);

  // The note line: the minors, the streamers' needs, the probables' week, a short range's dates.
  const rangeMeta = data?.rangeMeta;
  const note: ReactNode = searching ? null
    : tab === "prospects" ? <><span>Minor-League Lines</span><InfoTap title="Minors" text={b.note} /></>
    : streamList ? (streams ? <><span>{streams.push.length ? `Pushing ${streams.push.map((c) => catLabel(c, sctx)).join(", ")}` : "By Production"}</span><InfoTap title="Streamers" text={`${streams.line} Games this week from ${shortDate(streams.from)} to ${shortDate(streams.to)}.`} /></> : null)
    : b.showStarts ? <><span>{data?.window7 ? `Starts ${shortDate(data.window7.from)} to ${shortDate(data.window7.to)}` : "No Starts"}</span>{b.probNote && <InfoTap title="Probable Pitchers" text={b.probNote} />}</>
    : range !== "season" && rangeMeta?.from && rangeMeta?.to ? <span>{shortDate(rangeMeta.from)} to {shortDate(rangeMeta.to)}</span>
    : null;

  const loading = streamList ? streamsQ.isLoading : b.av.isLoading;
  const failed = streamList ? streamsQ.isError && !streams : b.av.error && !data;
  const proLocked = !streamList && data?.proLocked;
  const emptyWords: ReactNode = streamList ? "No streamers this week." : data?.empty ? <><b>{data.empty.title}.</b> {data.empty.line}</> : b.empty;
  const showPager = !streamList && !(b.pager.pages <= 1 && (searching || tab === "watch"));
  const posItems: string[] = b.posOptions.filter((p: string) => p !== "CI" && p !== "MI");

  return (
    <>
      <HostedRoot>
        <div className="body plb" style={proLocked ? { paddingBottom: 0 } : undefined}>
          <div className="btabs-w"><ViewTabs items={tabs.map((t) => ({ id: t.key, label: t.label }))} active={tab} onChange={(k) => pickTab(k as QuickTab)} /></div>
          {searchOn && <div className="pad" style={{ padding: "8px 10px 0" }}><input className="srch" value={b.q} onChange={(e) => b.setQ(e.target.value)} placeholder="Find Any Player" aria-label="Find Any Player" autoComplete="off" autoFocus /></div>}
          <div className="pad" style={{ padding: "10px 10px 0" }}><NvSeg items={[{ id: "H", label: "Hitters" }, { id: "P", label: "Pitchers" }]} active={slot} onChange={(s) => pickSlot(s as "H" | "P")} /></div>
          <div className="posr" role="group" aria-label="Position" style={{ ["--n" as string]: posItems.length + 1 }}>
            {[["", "All"], ...posItems.map((p) => [p, p])].map(([v, l]) => (
              <button key={v || "all"} type="button" className={b.pos === v ? "on" : undefined} aria-pressed={b.pos === v} onClick={() => b.setPos(v)}>{l}</button>
            ))}
          </div>
          {b.started && <div className="pad" style={{ padding: "8px 10px 0" }}><Seg items={[{ id: "ytd", label: "Year to Date" }, { id: "post", label: "Postseason" }]} active={b.view} onChange={(v) => b.setView(v as "ytd" | "post")} /></div>}
          <div className="plcnt2">
            <span><b>{countWords}</b><InfoTap title={valueInfo.title} text={valueInfo.text} /></span>
            {limit}
          </div>
          {set.length > 0 && (
            <button type="button" className="bset" onClick={openSettings}><HostedIcon name="filter" size="s" /><span>{set.join(" · ")}</span><i>Change</i></button>
          )}
          {note && <div className="nline">{note}</div>}
          {!proLocked && (
            <>
              {rows.length > 0 && (
                <div className={streamList ? undefined : b.stale} ref={streamList ? undefined : b.topRef}>
                  <PlayersRows
                    rows={rows} rowKey={(p) => p.id} side={slot === "P" ? "Pitching" : "Hitting"}
                    lead={lead} cats={cats} value={value} rank={rank} sort={b.sort} onSort={onSort}
                    headsInfo={quickHeadsInfo(need.map((k) => catLabel(k, sctx)))} addCol={addCol}
                    name={name} meta={meta} star={star} add={add} noLine={other} dim={(p) => b.started && !p.alive}
                    leadCell={(p) => { const l = b.leadFor(p); return l.level ? <span title={l.level}>{l.text}</span> : l.text; }}
                    cell={(p, k) => b.statCell(p, k)} valueOf={valueOf} scrollX={scrollX}
                    busy={!streamList && b.av.isPlaceholderData}
                  />
                </div>
              )}
              {loading && <QuietLine>{streamList ? "Loading the streamers." : "Loading the player pool."}</QuietLine>}
              {failed && <QuietLine>The players did not load. <button type="button" className="link" onClick={() => void (streamList ? streamsQ.refetch() : b.av.refetch())}>Try Again</button></QuietLine>}
              {!loading && !failed && (streamList ? !!streams : !!data) && rows.length === 0 && <QuietLine>{emptyWords}</QuietLine>}
              {showPager && <Pager {...b.pager} onPage={b.goPage} />}
            </>
          )}
        </div>
      </HostedRoot>
      {/* The Pro lock, the overseas board and the add's
          confirm sheet.
          */}
      {proLocked && <ProRow text={data.proLocked} />}
      {b.sheet}
      <IntlBoard leagueId={leagueId} isCommissioner={ctx.isCommissioner} franchises={ctx.franchises} compact />
      {/* Players Settings in its own sheet layer (H0's hp-layer: above today's sticky heads, under today's sheets). */}
      {sheet && (
        <HostedRoot className="hp-layer">
          <PlayersSettings
            sheet={sheet} setSheet={setSheet}
            ranges={ranges} range={range} onRange={setRange}
            read={ptsValue || noDollars ? null : read} onRead={setRead}
            teams={(b.fieldTeams as string[]).filter((t) => t !== "(N/A)" && t !== "FA")} team={b.team} onTeam={b.setTeam}
            pool={b.dynasty ? (b.pool as QuickPool) : null} onPool={pickPool}
            sorts={sorts} sortKey={b.sort && b.sort.key !== rankKey ? b.sort.key : null} onSort={(k) => b.setSort(k ? nextSort(null, k) : null)}
          />
        </HostedRoot>
      )}
    </>
  );
}
