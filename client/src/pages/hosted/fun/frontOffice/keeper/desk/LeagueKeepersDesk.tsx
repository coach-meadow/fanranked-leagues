/**
 * League Keepers where keeping is free. Five Named Keepers: every team's keepers by name, the best first, a navy rule and the best player it
 * throws back; no dollars under a name, and the team's manager under the team. Where the Line Falls: each roster as dots
 * on one dollar line, kept filled and thrown back open. A team opens to its roster in both.
 */
import { useState } from "react";
import { cn } from "@/lib/utils";
import type { KfoPlayer, KfoTeam, KfoWho } from "@shared/hosted/foKeeperTypes";
import { posList } from "@shared/hosted/playerPositions";
import { ordinal } from "@shared/hosted/ordinal";
import { over0, v0 } from "@shared/hosted/foKeeperCharts";
import { settingsHref } from "@shared/hosted/whatsNew";
import { KeyMark, MY_ROW, Segmented } from "../../../leagueFrame";
import { goWithin } from "../../../SetupChecklist";
import { AMBER, Sub, TryButton, nextSort, sortRows, type SortState } from "../../foParts";
import { KPn, V, share } from "../../kdParts";
import { kfoMarks, type GCol } from "../kfoProps";
import { plotName, roundTicks } from "../../plotLabels";
import { NAMED_KEEPERS, backOf, keptOf, rosterFor } from "./deskModel";
import { DeskBar, DeskFoot, DeskGrid, KeptWord, PlayerCell, TeamCell, type DeskProps } from "./deskParts";

type View = "names" | "line";

/** A player by last name, his club and positions under it: no dollars. */
const Named = ({ p, off }: { p: KfoPlayer; off?: boolean }) => (
  <><KPn id={p.playerId} name={plotName(p.name)} off={off} marks={kfoMarks(p)} /><Sub team={p.mlbTeam}>{posList(p.positions).join(", ")}</Sub></>
);

/** Kept dollars over the team's place; a team that has not saved says so, and its suggested figure is grey. */
function KeptCell({ fo, t }: { fo: DeskProps; t: KfoTeam }) {
  const b = t.books[0], { shape } = fo.page;
  if (!shape.values) return <span className={t.unsaved ? AMBER : undefined}>{t.unsaved ? "Not Saved" : `${b.n} of ${shape.count}`}</span>;
  return <><span className={t.unsaved ? "text-muted-foreground" : "font-semibold"}>{fo.f.usd0(b.value)}</span>{t.unsaved ? <Sub className={cn("font-semibold", AMBER)}>Not Saved</Sub> : b.rank.value != null && <Sub>{ordinal(b.rank.value)}</Sub>}</>;
}

/** A team's whole roster, opened under its row. */
function Roster({ fo, t }: { fo: DeskProps; t: KfoTeam }) {
  const { page, f } = fo;
  const cols: GCol<KfoPlayer>[] = [
    { k: "name", label: `${t.name} Roster`, w: "", l: true, cell: (p) => <PlayerCell fo={fo} p={p} off={!p.kept} /> },
    { k: "status", label: "Status", w: "", l: true, cell: (p) => <KeptWord p={p} /> },
    ...(page.shape.earned ? [{ k: "earned", label: `${page.baseSeason} Earned`, w: "", cell: (p: KfoPlayer) => f.fv(p.earned) }] : []),
    ...(page.shape.values ? page.seasons.map((s, k) => ({ k: `v${k}`, label: `Proj $ ${s}`, w: "", cell: (p: KfoPlayer) => <V b={k === 0}>{f.fv(p.seasons[k]?.value)}</V> })) : []),
  ];
  return <div className="border-y border-border bg-background font-normal" data-testid={`fo-roster-of-${t.franchiseId}`}><DeskGrid cols={cols} rows={rosterFor(page.players, t.franchiseId)} rowKey={(p) => p.playerId} mine={(p) => p.kept} /></div>;
}

function Names({ fo, open, toggle }: { fo: DeskProps; open: string | null; toggle: (id: string) => void }) {
  const { page, f } = fo;
  const { shape } = page;
  const [sort, setSort] = useState<SortState<string>>({ key: shape.values ? "val" : "n", dir: -1 });
  const kept = new Map(page.teams.map((t) => [t.franchiseId, keptOf(page.players, t.franchiseId)] as const));
  const back = new Map(page.teams.map((t) => [t.franchiseId, backOf(page.players, t.franchiseId)[0] ?? null] as const));
  const most = Math.max(0, ...Array.from(kept.values(), (k) => k.length));
  const shown = Math.max(1, Math.min(NAMED_KEEPERS, most));
  const cols: GCol<KfoTeam>[] = [
    { k: "name", label: "Team", w: "", l: true, sv: (t) => t.name, cell: (t) => <TeamCell fo={fo} id={t.franchiseId} name={t.name} sub={t.manager} open={open === t.franchiseId} onClick={() => toggle(t.franchiseId)} testId={`fo-open-${t.franchiseId}`} /> },
    ...Array.from({ length: shown }, (_, i): GCol<KfoTeam> => ({
      k: `k${i}`, label: `Keeper ${i + 1}`, w: "", l: true, ...(shape.values ? { sv: (t: KfoTeam) => { const p = kept.get(t.franchiseId)![i]; return p ? v0(p) : null; } } : {}),
      cell: (t) => { const p = kept.get(t.franchiseId)![i]; return p ? <Named p={p} off={t.unsaved} /> : <span className="text-muted-foreground">-</span>; },
    })),
    ...(most > shown ? [{ k: "more", label: "More", w: "", cell: (t: KfoTeam) => { const n = kept.get(t.franchiseId)!.length - shown; return n > 0 ? `+${n}` : ""; } }] : []),
    { k: shape.values ? "val" : "n", label: "Kept", w: "", sv: (t) => (shape.values ? t.books[0].value : t.unsaved ? -1 : t.books[0].n), cell: (t) => <KeptCell fo={fo} t={t} /> },
    { k: "back", label: shape.values ? "Best Thrown Back" : "Thrown Back", w: "", l: true, sep: true, ...(shape.values ? { sv: (t: KfoTeam) => t.back?.value } : {}), cell: (t) => { const p = back.get(t.franchiseId); return p ? <Named p={p} off /> : <span className="text-muted-foreground">-</span>; } },
    ...(shape.earned ? [{ k: "earned", label: "Earned", w: "", sv: (t: KfoTeam) => t.earned, cell: (t: KfoTeam) => f.usd0(t.earned) }] : []),
    ...(page.teams.some((t) => t.slot != null) ? [{ k: "slot", label: "Slot", w: "", sv: (t: KfoTeam) => (t.slot == null ? null : -t.slot), cell: (t: KfoTeam) => (t.slot == null ? "-" : ordinal(t.slot)) }] : []),
  ];
  // The rule before Best Thrown Back is the line itself: who fell on the wrong side of the count.
  return (
    <DeskGrid cols={cols} rows={page.teams} rowKey={(t) => t.franchiseId} sort={sort} onSort={(k) => setSort(nextSort(sort, k))} mine={(t) => t.mine} tight
      after={(t) => (open === t.franchiseId ? <Roster fo={fo} t={t} /> : null)}
      className="[&_.border-l]:border-l-2 [&_.border-l]:border-l-secondary dark:[&_.border-l]:border-l-muted-foreground" />
  );
}

const LINE_GRID = "grid-cols-[200px_minmax(0,1fr)_150px_150px_62px_62px]";

function Line({ fo, open, toggle }: { fo: DeskProps; open: string | null; toggle: (id: string) => void }) {
  const { page, f } = fo;
  const max = Math.max(1, ...page.players.map((p) => over0(v0(p))));
  const end = max * 1.03;
  const ticks = roundTicks(max, 5);
  const rows = sortRows(page.teams, (t) => t.books[0].value, -1);
  const who = (w: KfoWho | null, t: KfoTeam, off = false) => (w ? <><KPn id={w.playerId} name={w.name} off={off || t.unsaved} /><Sub>{f.fv(w.value)}</Sub></> : "-");
  const at = (p: KfoPlayer) => ({ left: `${share(over0(v0(p)), end)}%` });
  return (
    <div className="overflow-x-auto"><div className="min-w-[980px]">
      <div className={`grid items-center gap-x-3 border-b border-border bg-muted/60 px-5 py-2 text-[12px] font-bold text-muted-foreground ${LINE_GRID}`}>
        <span>Team</span>
        <span className="flex flex-wrap gap-x-4 font-semibold"><KeyMark className="h-[11px] w-[11px] rounded-full bg-secondary dark:bg-[#8FA3C4]">Kept</KeyMark><KeyMark className="h-[11px] w-[11px] rounded-full border-2 border-[#8793A5]">Thrown Back</KeyMark><span>{page.season} Proj $, {f.usd0(0)} to {f.usd0(max)}</span></span>
        <span>Last Keeper In</span><span>Best Thrown Back</span><span className="text-right">Kept</span><span className="text-right">{page.shape.earned && "Earned"}</span>
      </div>
      {rows.map((t) => {
        const kept = keptOf(page.players, t.franchiseId), back = backOf(page.players, t.franchiseId);
        return (
          <div key={t.franchiseId} data-testid={`fo-line-${t.franchiseId}`}>
            <div className={cn("grid items-center gap-x-3 border-b border-border/70 px-5 py-1.5 tabular-nums", LINE_GRID, t.mine && MY_ROW)}>
              <TeamCell fo={fo} id={t.franchiseId} name={t.name} sub={[t.manager, t.slot != null && `${ordinal(t.slot)} slot`].filter(Boolean).join(" · ")} open={open === t.franchiseId} onClick={() => toggle(t.franchiseId)} />
              <span className="relative block h-10">
                {ticks.map((n) => <i key={n} aria-hidden className="absolute inset-y-0 w-px bg-border" style={{ left: `${share(n, end)}%` }} />)}
                <i aria-hidden className="absolute inset-x-0 top-[17px] h-0.5 bg-[#D5DBE5] dark:bg-border" />
                {back.map((p) => <i key={p.playerId} title={`${p.name} ${f.fv(v0(p))}, thrown back`} className="absolute top-3 -ml-1.5 h-3 w-3 rounded-full border-2 border-[#8793A5] bg-background" style={at(p)} />)}
                {kept.map((p) => <i key={p.playerId} title={`${p.name} ${f.fv(v0(p))}, ${t.unsaved ? "suggested" : "kept"}`} className={cn("absolute top-[11px] -ml-[7px] h-3.5 w-3.5 rounded-full border-2 border-background", t.unsaved ? "bg-[#A9B5C6]" : t.mine ? "bg-[color:var(--brand-ink)] dark:bg-primary" : "bg-secondary dark:bg-[#8FA3C4]")} style={at(p)} />)}
                {kept[0] && <span className="absolute top-[25px] -translate-x-full whitespace-nowrap pr-2 text-[11px] font-normal leading-[14px] text-muted-foreground" style={at(kept[0])}>{plotName(kept[0].name)}</span>}
              </span>
              <span>{who(t.last, t)}</span><span>{who(t.back, t, true)}</span>
              <span className="text-right"><KeptCell fo={fo} t={t} /></span><span className="text-right">{page.shape.earned && f.usd0(t.earned)}</span>
            </div>
            {open === t.franchiseId && <Roster fo={fo} t={t} />}
          </div>
        );
      })}
    </div></div>
  );
}

export function LeagueKeepersDesk({ fo }: { fo: DeskProps }) {
  const { page, f } = fo;
  const [view, setView] = useState<View>("names");
  // Every team starts closed, the reader's own too; a team opens to its roster when pressed.
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (id: string) => setOpen(open === id ? null : id);
  const lg = page.league[0];
  const words = page.shape.count === NAMED_KEEPERS ? "Five Named Keepers" : "Named Keepers";
  return (
    <div data-testid="fo-keepers">
      {page.shape.values && <DeskBar title={`${page.season} Keepers`}><Segmented items={[{ key: "names", label: words }, { key: "line", label: "Where the Line Falls" }]} active={view} onChange={(v: View) => setView(v)} /></DeskBar>}
      {view === "line" ? <Line fo={fo} open={open} toggle={toggle} /> : <Names fo={fo} open={open} toggle={toggle} />}
      <DeskFoot>
        <b className="font-semibold text-secondary dark:text-foreground">League</b>
        <span className="tabular-nums" data-testid="fo-league-line">{[`${lg.saved ?? lg.n} of ${lg.of} ${page.shape.locked ? "kept" : "declared"}`, page.shape.values && `${f.usd0(lg.value)} kept`, ...(page.shape.values ? page.league.slice(1).map((l) => `${l.season} ${f.usd0(l.value)}`) : [])].filter(Boolean).join(" · ")}</span>
      </DeskFoot>
      {page.isCommissioner && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border/70 px-5 py-2.5 text-[12px] text-muted-foreground" data-testid="fo-keepers-commish">
          <span className="font-semibold text-foreground">Commissioner</span>
          <span>A player's keeper round, seasons kept or price came over wrong? Correct it under Settings.</span>
          <TryButton onClick={() => goWithin(settingsHref("offseason", "keeperFix"))}>Fix Keeper Records</TryButton>
        </div>
      )}
    </div>
  );
}
