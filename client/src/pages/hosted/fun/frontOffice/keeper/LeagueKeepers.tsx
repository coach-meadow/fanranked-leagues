/**
 * Keeper Front Office, League Keepers: who every team is keeping and what it costs,
 * one row a team, read off the league's own rules. A salary league shows last season's Paid and Earned, the kept
 * salaries, Frank's dollars and the surplus, the room for the draft, and the salary if the same keepers stay; a league
 * whose keepers cost a pick shows the rounds used, their Round Value, the first pick still held and the picks left; a
 * league that keeps for free shows the count, Frank's dollars kept and where the line falls. A team opens to its roster.
 * Every figure is a field of the page the server sent.
 */
import { useState } from "react";
import { cn } from "@/lib/utils";
import { PanelFoot, PanelNote } from "@/components/leagues/look/kit";
import type { KfoPlayer, KfoTeam, KfoWho } from "@shared/hosted/foKeeperTypes";
import { ordinal } from "@shared/hosted/ordinal";
import { settingsHref } from "@shared/hosted/whatsNew";
import { goWithin } from "../../SetupChecklist";
import { HIT_ROW } from "../../AppShell";
import { AMBER, NAME_GREEN, PhoneHead, PhoneTableCard, Scroll, Sub, TeamManager, TryButton, nextSort, rowTone, sortRows, type SortState } from "../foParts";
import { GridTable, KPn, NoteRow, PhoneNote, SubRows, TeamButton, Tiles, V, toneCls } from "../kdParts";
import { groupsOf, kfoMarks, playerLineFor, withGroupRules, type GCol, type KfoProps } from "./kfoProps";
import { useFoEndpoints } from "../foEndpoints";

/** A team's roster under its row: the kept first, then the most surplus (the most value where keeping is free). */
export function rosterOf(players: readonly KfoPlayer[], t: KfoTeam): KfoPlayer[] {
  const mine = players.filter((p) => p.franchiseId === t.franchiseId);
  const key = (p: KfoPlayer) => p.seasons[0]?.surplus ?? p.seasons[0]?.value ?? null;
  return [...sortRows(mine.filter((p) => p.kept), key, -1), ...sortRows(mine.filter((p) => !p.kept), key, -1)];
}

/** Under an opened team: Kept, Back, or Suggested for a player in a set the team has not saved. */
const keptWord = (x: KfoPlayer) => <span className={x.kept ? cn("font-semibold", NAME_GREEN) : "text-muted-foreground"}>{x.kept ? (x.status === "Suggested" ? "Suggested" : "Kept") : "Back"}</span>;

/** The Keeping cell: "3 of 3" once saved, "Not Saved" in amber over "3 suggested" until then (the server's words). */
export function KeepingCell({ t, count }: { t: KfoTeam; count: number }) {
  const k = t.keeping ?? { main: `${t.books[0].n} of ${count}`, sub: null, warn: false };
  return <><span className={cn("whitespace-nowrap", k.warn && cn("font-semibold", AMBER))}>{k.main}</span>{k.sub && <Sub className="whitespace-nowrap">{k.sub}</Sub>}</>;
}

/** A team's figures that are only its Suggested Keepers print grey and plain until it saves. */
const GREY = "font-normal text-muted-foreground";
const grey = (t: { unsaved?: boolean }) => (t.unsaved ? GREY : undefined);

export function teamColumns(fo: KfoProps, open: string | null, setOpen: (id: string | null) => void, bare: boolean): GCol<KfoTeam>[] {
  const { page, f } = fo;
  const { shape, league, copy } = page;
  const b = page.baseSeason, n = page.season;
  const lg = league[0];
  const later = page.seasons.slice(1);
  const who = (w: KfoWho | null, t: KfoTeam) => (w ? <V sub={shape.values ? f.fv(w.value) : undefined} className={cn("whitespace-nowrap", grey(t))}>{w.name}</V> : "-");
  // The league's total is grey while any team's figures are suggestions.
  const anyGrey = page.teams.some((t) => t.unsaved);
  const lgCls = anyGrey ? GREY : undefined;
  const cols: GCol<KfoTeam>[] = [{
    k: "name", label: "Team", w: shape.cost === "pick" ? "minmax(220px,1.6fr)" : shape.cost === "none" ? "minmax(216px,2fr)" : "minmax(250px,2fr)", l: true, sv: (t) => t.name,
    cell: (t) => (
      <>
        <TeamButton mine={t.mine} aria-expanded={open === t.franchiseId} onClick={() => setOpen(open === t.franchiseId ? null : t.franchiseId)} data-testid={`fo-open-${t.franchiseId}`} teamId={t.franchiseId}>{t.name}</TeamButton>
        <Sub>{[t.setLine, open === t.franchiseId ? "Hide Roster" : "Show Roster"].filter(Boolean).join(" · ")}</Sub>
      </>
    ),
    sub: (x: KfoPlayer) => <div className="pl-[18px]"><KPn id={x.playerId} name={x.name} off={!x.kept} marks={kfoMarks(x)} /><Sub team={x.mlbTeam}>{playerLineFor(fo, x, x.how)}</Sub></div>,
    total: <span className="font-semibold">League</span>,
  }];
  const last = `${b} Season`, keep = `${n} Keepers`;
  if (shape.paid) cols.push({ k: "paid", label: "Paid", w: "minmax(52px,.6fr)", g: last, sv: (t) => t.paid, cell: (t) => f.usd0(t.paid), sub: (x: KfoPlayer) => f.usd(x.nowAmount), total: f.usd0(lg.paid) });
  if (shape.earned) cols.push({ k: "earned", label: "Earned", w: "minmax(56px,.6fr)", g: last, sv: (t) => t.earned, cell: (t) => f.usd0(t.earned), sub: (x: KfoPlayer) => <V sub={x.finishRank != null ? `#${x.finishRank}` : undefined}>{f.fv(x.earned)}</V>, total: f.usd0(lg.earned) });
  if (shape.paid && shape.earned) cols.push({ k: "per", label: `Per ${page.unit}1`, w: "minmax(52px,.6fr)", g: last, sv: (t) => t.perDollar, cell: (t) => <V b>{t.perDollar == null ? "-" : `${page.unit}${t.perDollar.toFixed(2)}`}</V> });
  // A league with no draft order (a synced league) has no slots to print.
  if (shape.cost !== "salary" && !bare) cols.push({ k: "slot", label: "Draft Slot", w: "minmax(60px,.6fr)", g: last, sv: (t) => (t.slot == null ? null : -t.slot), cell: (t) => (t.slot == null ? "-" : ordinal(t.slot)) });
  cols.push({ k: "n", label: "Keeping", w: "minmax(84px,.8fr)", g: keep, sv: (t) => (t.unsaved ? -1 : t.books[0].n), cell: (t) => <KeepingCell t={t} count={shape.count} />, sub: keptWord, total: `${lg.saved ?? lg.n} of ${lg.of}` });
  if (shape.cost === "salary") {
    cols.push({ k: "cost", label: "Kept Salary", w: "minmax(170px,1.4fr)", g: keep, sv: (t) => t.books[0].cost, cell: (t) => <V b>{f.usd0(t.books[0].cost)}</V>, sub: (x: KfoPlayer) => <V b sub={x.raiseLine ?? undefined}>{x.seasons[0]?.label}</V>, total: f.usd0(lg.cost) });
  } else if (shape.cost === "pick") {
    cols.push({ k: "rounds", label: "Rounds Used", w: "minmax(200px,2fr)", g: keep, sv: (t) => (t.books[0].rounds.length ? -t.books[0].rounds[0] : null), cell: (t) => <V b>{t.books[0].rounds.join(", ") || "-"}</V>, sub: (x: KfoPlayer) => <V b sub={x.moved ?? undefined}>{x.seasons[0]?.out ? "Not Keepable" : x.seasons[0]?.label}</V> });
    if (shape.values) cols.push({ k: "cost", label: "Round Value", w: "minmax(76px,.8fr)", g: keep, sv: (t) => t.books[0].cost, cell: (t) => f.usd0(t.books[0].cost), sub: (x: KfoPlayer) => f.fv(x.seasons[0]?.cost), total: f.usd0(lg.cost) });
  }
  if (shape.values) {
    cols.push(shape.cost === "none"
      ? { k: "val", label: "Proj $ Kept", w: "minmax(96px,.9fr)", g: keep, sv: (t) => t.books[0].value, cell: (t) => <V b sub={t.books[0].rank.value != null ? `${ordinal(t.books[0].rank.value)} most` : undefined} className={grey(t)}>{f.usd0(t.books[0].value)}</V>, sub: (x: KfoPlayer) => <V b>{f.fv(x.seasons[0]?.value)}</V>, total: <span className={lgCls}>{f.usd0(lg.value)}</span> }
      : { k: "val", label: "Proj $", w: "minmax(64px,.7fr)", g: keep, sv: (t) => t.books[0].value, cell: (t) => f.usd0(t.books[0].value), sub: (x: KfoPlayer) => f.fv(x.seasons[0]?.value), total: f.usd0(lg.value) });
    if (shape.cost !== "none") cols.push({ k: "net", label: "Surplus", w: "minmax(64px,.7fr)", g: keep, sv: (t) => t.books[0].net, cell: (t) => <span className={cn("font-semibold", toneCls(t.books[0].net))}>{f.signed0(t.books[0].net)}</span>, sub: (x: KfoPlayer) => <span className={toneCls(x.seasons[0]?.surplus)}>{f.sur(x.seasons[0]?.surplus)}</span>, total: f.signed0(lg.net) });
  }
  if (shape.cost === "salary") {
    const g = `${n} ${page.draftWord}`;
    if (shape.cap || shape.draft === "auction") cols.push({ k: "room", label: copy.roomHead, w: "minmax(64px,.7fr)", g, sv: (t) => t.books[0].room, cell: (t) => <V b>{f.usd0(t.books[0].room)}</V>, total: f.usd0(lg.room) });
    cols.push({ k: "spots", label: "Spots to Fill", w: "minmax(70px,.7fr)", g, sv: (t) => t.books[0].spots, cell: (t) => t.books[0].spots, total: lg.spots });
    if (shape.cap || shape.draft === "auction") cols.push({ k: "per2", label: "Per Spot", w: "minmax(60px,.7fr)", g, sv: (t) => t.books[0].perSpot, cell: (t) => f.usd(t.books[0].perSpot) });
  } else if (shape.cost === "pick") {
    const g = `${n} Draft`;
    cols.push({ k: "first", label: "First Pick", w: "minmax(64px,.7fr)", g, sv: (t) => (t.books[0].first == null ? null : -t.books[0].first), cell: (t) => <V b>{t.books[0].first == null ? "-" : `Rd ${t.books[0].first}`}</V> });
    cols.push({ k: "left", label: "Picks Left", w: "minmax(64px,.7fr)", g, sv: (t) => t.books[0].picksLeft, cell: (t) => t.books[0].picksLeft ?? "-" });
  } else if (shape.values) {
    const g = "Where the Line Falls";
    cols.push({ k: "best", label: "Best Keeper", w: "minmax(142px,1.2fr)", g, sv: (t) => t.best?.value, cell: (t) => who(t.best, t) });
    cols.push({ k: "last", label: "Last Keeper In", w: "minmax(142px,1.2fr)", g, sv: (t) => t.last?.value, cell: (t) => who(t.last, t) });
    cols.push({ k: "back", label: "Best Thrown Back", w: "minmax(142px,1.2fr)", g, sv: (t) => t.back?.value, cell: (t) => who(t.back, t) });
  }
  // The seasons after next, if the same keepers stay.
  if (shape.cost !== "none" || shape.values) {
    const g = shape.cost === "salary" ? "Salary if Kept Again" : shape.cost === "pick" ? (shape.values ? "Round Value if Kept Again" : "Keepers if Kept Again") : "Their Proj $ Later";
    later.forEach((season, i) => {
      const k = i + 1;
      const priced = shape.cost === "salary" || (shape.cost === "pick" && shape.values);
      // The synced look draws no column of dashes: a later season with no figure for any team is left out.
      if (bare && page.teams.every((t) => (priced ? t.books[k]?.cost : shape.cost === "pick" ? t.books[k]?.n : t.books[k]?.value) == null)) return;
      cols.push({
        k: `y${k}`, label: String(season), w: shape.cost === "none" ? "minmax(64px,.6fr)" : "minmax(74px,.8fr)", g,
        sv: (t) => (priced ? t.books[k].cost : shape.cost === "pick" ? t.books[k].n : t.books[k].value),
        cell: (t) => (priced ? <V sub={shape.values ? `Projected ${f.usd0(t.books[k].value)}` : undefined} className={grey(t)}>{f.usd0(t.books[k].cost)}</V> : <span className={grey(t)}>{shape.cost === "pick" ? t.books[k].n : f.usd0(t.books[k].value)}</span>),
        sub: (x: KfoPlayer) => (!x.kept ? null : shape.cost === "none" ? f.fv(x.seasons[k]?.value) : <V sub={shape.values && x.seasons[k]?.value != null ? `Projected ${f.fv(x.seasons[k].value)}` : undefined}>{x.seasons[k]?.label}</V>),
        total: <span className={lgCls}>{priced ? f.usd0(league[k].cost) : shape.cost === "pick" ? league[k].n : f.usd0(league[k].value)}</span>,
      });
    });
  }
  return withGroupRules(cols);
}

export function LeagueKeepers({ fo }: { fo: KfoProps }) {
  const { page } = fo;
  const { shape } = page;
  const { bare } = useFoEndpoints();
  // Every team starts closed, the reader's own too; a team opens to its roster when pressed.
  const [open, setOpen] = useState<string | null>(null);
  const [sort, setSort] = useState<SortState<string>>({ key: shape.values ? (shape.cost === "none" ? "val" : "net") : "n", dir: -1 });
  const cols = teamColumns(fo, open, setOpen, bare);
  return (
    <div data-testid="fo-keepers">
      {!bare && <PanelNote>{page.copy.leagueNote}</PanelNote>}
      <Scroll minWidth={Math.max(980, cols.length * 86)}>
        <GridTable cols={cols} rows={page.teams} rowKey={(t) => t.franchiseId} sort={sort} onSort={(k) => setSort(nextSort(sort, k))} groups={groupsOf(cols)} total
          tone={(t, i) => rowTone(i, t.mine)} rowTestId={(t) => `fo-keepers-team-${t.franchiseId}`}
          after={(t) => (open === t.franchiseId ? <SubRows cols={cols} rows={rosterOf(page.players, t)} rowKey={(x: KfoPlayer) => x.playerId} /> : null)} />
      </Scroll>
      {!bare && <PanelFoot>{[page.copy.leagueFoot, shape.values ? page.copy.values : null].filter(Boolean).join(" ")}</PanelFoot>}
      {page.isCommissioner && !bare && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border/70 px-5 py-2.5 text-[12px] text-muted-foreground" data-testid="fo-keepers-commish">
          <span className="font-semibold text-foreground">Commissioner</span>
          <span>A player's keeper round, seasons kept or price came over wrong? Correct it under Settings.</span>
          <TryButton onClick={() => goWithin(settingsHref("offseason", "keeperFix"))}>Fix Keeper Records</TryButton>
        </div>
      )}
    </div>
  );
}

// ── Phone ────────────────────────────────────────────────────────────────────

/** The most players a team's roster lists on the phone before it says how many more. */
const PHONE_ROSTER = 16;

export function LeagueKeepersPhone({ fo }: { fo: KfoProps }) {
  const { page, f } = fo;
  const { shape } = page;
  const { bare, phoneCard } = useFoEndpoints();
  // Every team starts closed, the reader's own too; a team opens to its roster when pressed.
  const [open, setOpen] = useState<string | null>(null);
  const [sort, setSort] = useState<SortState<string>>({ key: shape.values ? (shape.cost === "none" ? "val" : "net") : "n", dir: -1 });
  const priced = shape.cost === "salary" || (shape.cost === "pick" && shape.values);
  const cols: GCol<KfoTeam>[] = [
    {
      k: "name", label: "Team", w: "minmax(0,1fr)", l: true, sv: (t) => t.name,
      cell: (t) => <button type="button" aria-expanded={open === t.franchiseId} onClick={() => setOpen(open === t.franchiseId ? null : t.franchiseId)} className={cn("block min-h-[38px] w-full border-0 bg-transparent p-0 text-left", HIT_ROW)} data-testid={`fo-open-${t.franchiseId}`}><span className={cn("[overflow-wrap:anywhere]", t.mine ? cn("font-bold", NAME_GREEN) : "font-normal")}>{t.name}</span><TeamManager id={t.franchiseId} /><Sub>{t.setLine}</Sub></button>,
      sub: (x: KfoPlayer) => <><KPn id={x.playerId} name={x.name} off={!x.kept} phone marks={kfoMarks(x)} /><Sub team={x.mlbTeam}>{playerLineFor(fo, x)}</Sub></>,
    },
    { k: "n", label: "Keeping", w: "76px", sv: (t) => (t.unsaved ? -1 : t.books[0].n), cell: (t) => <KeepingCell t={t} count={shape.count} />, sub: (x: KfoPlayer) => (x.kept ? <V b>{shape.cost === "none" ? (x.status === "Suggested" ? "Suggested" : "Kept") : x.seasons[0]?.label}</V> : null) },
    ...(priced ? [{ k: "cost", label: shape.cost === "salary" ? "Salary" : "Rd Value", w: "56px", sv: (t: KfoTeam) => t.books[0].cost, cell: (t: KfoTeam) => f.usd0(t.books[0].cost) }] : []),
    ...(shape.values ? [{ k: "val", label: "Proj $", w: "54px", sv: (t: KfoTeam) => t.books[0].value, cell: (t: KfoTeam) => <span className={grey(t)}>{f.usd0(t.books[0].value)}</span>, sub: (x: KfoPlayer) => f.fv(x.seasons[0]?.value) }] : []),
    ...(shape.values && shape.cost !== "none" ? [{ k: "net", label: "Surplus", w: "64px", sv: (t: KfoTeam) => t.books[0].net, cell: (t: KfoTeam) => <span className={cn("font-semibold", toneCls(t.books[0].net))}>{f.signed0(t.books[0].net)}</span>, sub: (x: KfoPlayer) => <span className={toneCls(x.seasons[0]?.surplus)}>{f.sur(x.seasons[0]?.surplus)}</span> }] : []),
  ];
  return (
    <div data-testid="fo-keepers">
      <Tiles tiles={page.tiles} phone />
      <PhoneHead>League Keepers</PhoneHead>
      {!bare && <PhoneNote top>{page.shape.locked ? "Every player on a roster is kept." : "Saved keepers, or the Suggested Keepers in grey where a team has not saved."} Tap a team for its roster.</PhoneNote>}
      <PhoneTableCard on={phoneCard}>
      <GridTable cols={cols} rows={page.teams} rowKey={(t) => t.franchiseId} sort={sort} onSort={(k) => setSort(nextSort(sort, k))} phone tone={(t, i) => rowTone(i, t.mine)} rowTestId={(t) => `fo-keepers-team-${t.franchiseId}`}
        after={(t) => {
          if (open !== t.franchiseId) return null;
          const list = rosterOf(page.players, t);
          return (<>
            <SubRows cols={cols} rows={list.slice(0, PHONE_ROSTER)} rowKey={(x: KfoPlayer) => x.playerId} phone />
            {list.length > PHONE_ROSTER && <NoteRow phone>{bare ? `${list.length - PHONE_ROSTER} More in the Team View` : `And ${list.length - PHONE_ROSTER} more thrown back. The Team View lists every one.`}</NoteRow>}
          </>);
        }} />
      </PhoneTableCard>
    </div>
  );
}
