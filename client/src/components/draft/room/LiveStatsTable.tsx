/**
 * The live room's player table with stats, in the site's board style: the /projections board's thin navy
 * outline, navy header band and Bebas green rank numerals, with the league Players list's two-line player cell
 * (PlayerLine: green name over team badge, positions, age and tags), its controls and its row actions. Every part
 * comes from the site's table kit (components/leagues/look/kit.tsx) and the Players list toolbar, so the table
 * follows them and dark mode reads the theme.
 *
 * Desktop: Rk, the player, the league's stat columns (each header sorts the list, the sorted column tinted navy),
 * then the queue star and Draft or Queue. In a room with the player card, the name opens his card
 * (room/RoomPlayerCard.tsx). All shows a Hitters table over a Pitchers table (each under its own section title and
 * header), or with One List every player in one table under two-line headers.
 *
 * Phone: one row a player, the name hard left, the star beside Draft. With Show
 * Stats on the list is one side at a time, his line sits under him across the row, and the labels live in
 * one navy bar that stays on screen instead of repeating on every player; a tap on a label sorts by it. Display only:
 * every value comes worked out (statsTable.ts).
 */
import { Fragment, type CSSProperties, type ReactNode, type RefObject } from "react";
import { Link } from "wouter";
import { ArrowDown, Check, Settings, SlidersHorizontal, Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { getPlayerUrl } from "@/lib/player-utils";
import { TeamBadge } from "@/components/ui/team-badge";
import { BoardPagination } from "@/components/rankings/BoardPagination";
import {
  PanelSub, PlayerLine, PlayerTd, ROW_HL_BAR, ROW_HOVER, Seg, Tag, Td, Tr,
} from "@/components/leagues/look/kit";
import { AppliedLine, ButtonGroup, FilterMenu, FindPlayer, SET_CLS, btnBase, btnBaseTall } from "@/pages/hosted/fun/PlayersToolbar";
import { usePopover } from "@/pages/hosted/fun/usePopover";
import { FOCUS } from "@/pages/hosted/fun/AppShell";
import { dynastyMeta } from "@/lib/mockDraft/dynastyView";
import { positionsOf, type PoolPlayer } from "@shared/mockDraft/types";
import {
  ADP_SORT, columnHeaders, DOLLAR_SORT, fmtAdp, fmtDollars, isRankOrder, rowCells, tableSort, type AllLayout, type ColumnHead, type LedgerBook, type PlayerKind, type RoomStatColumns, type StatSort,
} from "@shared/mockDraft/statsTable";
import type { StatSource, StatSourceOption } from "./useRoomStats";
import type { RoomRankBy } from "./rankBy";
import { DRAFT_GRAY_CLS } from "./draftButtonCls";
import { PlayerNameButton } from "./PlayerNameButton";
import { SeasonValuePicker } from "@/pages/hosted/fun/SeasonValuePicker";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { VALUE_VIEW_COPY, type ValueView } from "@shared/baseball/valueViews";
import { LIGHT_INK, LIGHT_SORT_BTN, LIGHT_SORTED_BG, LIGHT_SORTED_INK, LightArrow, LightGroupTh, LightTh } from "./lightHead";

/** A list row as the room hands it over: a pool player, his tier, and whether he is already drafted (Show Drafted). */
export type StatsRow = PoolPlayer & { tier?: number | null; taken?: boolean };

const KINDS: readonly { key: PlayerKind; label: string; testId: string }[] = [
  { key: "all", label: "All", testId: "kind-all" }, { key: "hitters", label: "Hitters", testId: "kind-hitters" }, { key: "pitchers", label: "Pitchers", testId: "kind-pitchers" },
];
const LAYOUTS: readonly { key: AllLayout; label: string; testId: string }[] = [
  { key: "split", label: "Split", testId: "all-layout-split" }, { key: "one", label: "One List", testId: "all-layout-one" },
];

/** The room's Show Drafted toggle: the three panels draw it as the Players list's Show menu (Available | All Players). */
export const SHOW_DRAFTED_KEY = "drafted";

/** A filter the room already has (Show Drafted, Hide IL, the age chips...), drawn as one more toolbar button.
 *  `defaultOn`: the toggle starts on (absent: off); a filter counts as set only while it differs from its default. */
export interface FilterToggle {
  key: string; label: string; on: boolean; onToggle: () => void; title?: string; testId: string; defaultOn?: boolean;
  /** One of a set where at most one is on (the age chips): the phone's Settings sheet draws the set as one row named
   *  this, opening a list with `groupNone` (Any Age) for none. */
  group?: string;
  groupNone?: string;
}

/** How many of the room's filters are set: those moved off their default. */
const isSet = (t: FilterToggle) => t.on !== (t.defaultOn ?? false);
function filtersSet(toggles: readonly FilterToggle[]): number {
  return toggles.filter(isSet).length;
}

/**
 * The controls, as the league Players list lays them out: All / Hitters / Pitchers (with All's Split | One List) as
 * the site's view toggle, the positions as its button group, the search as its Find box; then the Stats source as
 * its labeled menu and the room's other filters as its toolbar buttons (navy outline when on); then the count line.
 * The three panels (`panels`) use the Players list's own parts throughout: both groups as its connected button
 * groups, Show Drafted as its Show menu, and the rest of the filters behind its More Filters button.
 * A phone keeps the search, the gear and the position pills (44px targets); its Stats menu, Rank By, Sort By and the
 * filters live in the room's Settings sheet (room/RoomMenuSheet.tsx), which the gear opens.
 */
export function StatsToolbar({ phone, panels = false, search, onSearch, searchRef, kind, onKind, layout, onLayout, chips, pos, onPos, toggles, options, source, onSource, loading, count, rank = null, onMore, sides = false }: {
  phone: boolean;
  /** The three panels (Option B): one row of controls, the filters in a menu, then the position chips across. The
   *  search sits in the room's tab row there (RoomSearch), so the controls keep to one row at laptop widths. */
  panels?: boolean;
  search: string;
  onSearch: (v: string) => void;
  searchRef: RefObject<HTMLInputElement>;
  kind: PlayerKind;
  onKind: (k: PlayerKind) => void;
  layout: AllLayout;
  onLayout: (l: AllLayout) => void;
  /** The view's position chips, "ALL" left out (All leads the group; a second tap on a position clears it too). */
  chips: readonly string[];
  pos: string;
  onPos: (p: string) => void;
  toggles: readonly FilterToggle[];
  options: readonly StatSourceOption[];
  source: StatSource;
  onSource: (s: StatSource) => void;
  loading: boolean;
  /** Players in the list as filtered (drafted ones too with Show Drafted). */
  count: number;
  /** The manager's Rank By; null in a room without it. A phone's lives in the room's menu. */
  rank?: RoomRankBy | null;
  /** A phone's gear: opens the room's Settings sheet. */
  onMore?: () => void;
  /** A phone with Show Stats on: Hitters | Pitchers lead the position pills, and All is gone. */
  sides?: boolean;
}) {
  if (phone) {
    // The iPhone app's row: a filled search box, then the gear, which opens the room's Settings sheet (room/RoomMenuSheet.tsx) and counts what is set: each
    // filter moved off its default, and Rank By when it is not the league's. Then the positions as plain pills; with
    // Show Stats on, Hitters | Pitchers lead them and only that side's positions follow (no All: a stat line is one side's).
    const set = filtersSet(toggles) + (rank && rank.value !== "league" ? 1 : 0);
    return (
      <div data-testid="stats-toolbar">
        <div className="flex items-center gap-2 px-2.5 pb-2 pt-2.5">
          <FindPlayer value={search} onChange={onSearch} inputRef={searchRef} placeholder="Find a Player" testId="input-draft-search"
            className="h-11 min-w-0 flex-1 !border-transparent !bg-[#E9EDF3] dark:!bg-muted" />
          {onMore && (
            <button type="button" onClick={onMore} aria-label={set ? `Settings, ${set} set` : "Settings"}
              className={`relative inline-flex h-11 w-11 flex-none items-center justify-center rounded-lg border-[1.5px] border-[#16264A] bg-background text-[#16264A] dark:border-foreground dark:text-foreground ${FOCUS}`} data-testid="phone-settings">
              <Settings className="h-[22px] w-[22px]" strokeWidth={1.8} aria-hidden />
              {set > 0 && <span className="absolute -right-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold tabular-nums text-primary-foreground" data-testid="phone-settings-count">{set}</span>}
            </button>
          )}
        </div>
        <PositionChips chips={chips} pos={pos} onPos={onPos} sides={sides ? { kind, onKind } : null} />
      </div>
    );
  }
  const find = <FindPlayer value={search} onChange={onSearch} inputRef={searchRef} placeholder="Find a Player" testId="input-draft-search" className="w-[250px]" />;
  const kinds = <ViewToggle label="Player Type" items={KINDS} active={kind} onChange={onKind} />;
  const layouts = kind === "all" && <ViewToggle label="All Players Layout" items={LAYOUTS} active={layout} onChange={onLayout} testId="all-layout" />;
  const positions = chips.length > 0 && (
    <ButtonGroup label="Position" value={pos} onChange={(k) => onPos(k !== "ALL" && k === pos ? "ALL" : k)}
      items={[{ key: "ALL", label: "All" }, ...chips.map((c) => ({ key: c, label: c }))]} />
  );
  const stats = <StatsSourceMenu options={options} source={source} onSource={onSource} loading={loading} />;
  const buttons = <RoomFilterButtons toggles={toggles} />;
  const ranking = rank && <RankByMenu rank={rank} compact={panels} />;
  if (panels) {
    // The league Players list's toolbar: All | Hitters | Pitchers and the positions as its connected button groups, then its labeled
    // menus (Stats, Rank By, Show) and its More Filters button. All's Split | One List is its small group on the right.
    const drafted = toggles.find((t) => t.key === SHOW_DRAFTED_KEY) ?? null;
    return (
      <div className="flex-none" data-testid="stats-toolbar">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-2 px-3 pb-2">
          <ButtonGroup label="Player Type" value={kind} onChange={onKind} items={KINDS.map((k) => ({ key: k.key, label: k.label, testId: k.testId }))} />
          <ButtonGroup label="Position" testId="position-chips" value={pos} onChange={(k) => onPos(k !== "ALL" && k === pos ? "ALL" : k)}
            items={[{ key: "ALL", label: "All", testId: "chip-ALL" }, ...chips.map((c) => ({ key: c, label: c, testId: `chip-${c}` }))]} />
          {/* Split | One List and All | Hitters | Pitchers are one choice seen two ways: One List is every player in one table, which is what All shows; Split is a side at a time, Hitters
              first. So All always reads One List, and picking Split opens Hitters.
              */}
          <span className="ml-auto"><ButtonGroup small label="All Players Layout" testId="all-layout" value={kind === "all" ? "one" : "split"}
            onChange={(l) => { if (l === "one") onKind("all"); else if (kind === "all") onKind("hitters"); }}
            items={LAYOUTS.map((l) => ({ key: l.key, label: l.label, testId: l.testId }))} /></span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 px-3 pb-2">
          {stats}{ranking}
          {drafted && (
            <div data-testid={drafted.testId}>
              <FilterMenu<"avail" | "all"> label="Show" value={drafted.on ? "all" : "avail"} isSet={drafted.on} onChange={(k) => { if ((k === "all") !== drafted.on) drafted.onToggle(); }}
                options={[{ key: "avail", label: "Available" }, { key: "all", label: "All Players" }]} />
            </div>
          )}
          <FiltersMenu toggles={toggles.filter((t) => t.key !== SHOW_DRAFTED_KEY)} />
        </div>
      </div>
    );
  }
  const noun = `${count.toLocaleString()} ${count === 1 ? "player" : "players"}`;
  return (
    <div data-testid="stats-toolbar">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-3 px-[18px] pt-3.5">
        {kinds}{layouts}{positions}
        <div className="ml-auto">{find}</div>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-3 px-[18px] pb-3.5 pt-3">{stats}{ranking}{buttons}</div>
      <div data-testid="stats-count"><AppliedLine count={noun} pills={[]} onRemove={() => {}} onClearAll={() => {}} /></div>
    </div>
  );
}

/** The three panels' search, in the room's tab row beside the views: it takes the row's slack and never wraps it. */
export function RoomSearch({ search, onSearch, searchRef }: { search: string; onSearch: (v: string) => void; searchRef: RefObject<HTMLInputElement> }) {
  return <FindPlayer value={search} onChange={onSearch} inputRef={searchRef} placeholder="Find a Player" testId="input-draft-search" className="h-[34px] w-[240px] min-w-[130px] !shrink" />;
}

/** The Stats menu: where the table's numbers come from. `tall` is the phone's 44px target. */
export function StatsSourceMenu({ options, source, onSource, loading, tall = false }: { options: readonly StatSourceOption[]; source: StatSource; onSource: (s: StatSource) => void; loading: boolean; tall?: boolean }) {
  return (
    <div aria-busy={loading || undefined} data-testid="select-stat-source">
      <FilterMenu<StatSource> label="Stats" value={source} isSet={source !== options[0]?.key} onChange={onSource} tall={tall}
        options={options.map((o) => ({ key: o.key, label: o.label }))} />
    </div>
  );
}

/** Rank By (room/rankBy.ts): which ranking this manager's Rk column and list read. `compact`: the short name on the button. */
export function RankByMenu({ rank, compact = false, tall = false }: { rank: RoomRankBy; compact?: boolean; tall?: boolean }) {
  return (
    <div aria-busy={rank.loading || undefined} data-testid="select-rank-by">
      <FilterMenu label="Rank By" value={rank.value} isSet={rank.value !== "league"} onChange={rank.onChange} tall={tall}
        valueLabel={compact ? rank.options.find((o) => o.key === rank.value)?.short : undefined}
        options={rank.options.map((o) => ({ key: o.key, label: o.label }))} />
    </div>
  );
}

/** The room's other filters as toolbar buttons (navy outline when on). */
export function RoomFilterButtons({ toggles, tall = false }: { toggles: readonly FilterToggle[]; tall?: boolean }) {
  return (
    <>
      {toggles.map((t) => (
        <button key={t.key} type="button" aria-pressed={t.on} onClick={t.onToggle} title={t.title}
          className={`${tall ? btnBaseTall : btnBase} font-semibold ${t.on ? `${SET_CLS} text-foreground` : "border-border text-muted-foreground hover:text-foreground"}`}
          data-testid={t.testId}>{t.label}</button>
      ))}
    </>
  );
}

/** The three panels' More Filters: the Players list's button (the sliders mark, a count of the ones set, which is those
 *  moved off their default, so a filter that starts on does not count) over the room's other filters as a checklist.
 *  Nothing to show when the room has none. */
function FiltersMenu({ toggles }: { toggles: readonly FilterToggle[] }) {
  const pop = usePopover();
  const on = filtersSet(toggles);
  if (toggles.length === 0) return null;
  return (
    <div className="relative flex-none">
      <button ref={pop.triggerRef} type="button" aria-haspopup="menu" aria-expanded={pop.open} onClick={pop.toggle}
        className={`${btnBase} font-semibold ${on ? `${SET_CLS} text-foreground` : "border-border text-foreground"}`} data-testid="filters-button">
        <SlidersHorizontal className="h-4 w-4" aria-hidden />More Filters
        {on > 0 && <span className="rounded-full bg-secondary px-[7px] py-px text-[11px] tabular-nums text-secondary-foreground" aria-label={`${on} set`}>{on}</span>}
      </button>
      {pop.open && (
        <div ref={pop.panelRef} role="menu" aria-label="More Filters" tabIndex={-1} className="absolute left-0 top-full z-40 mt-1.5 min-w-[200px] rounded-xl border border-border bg-background p-1 shadow-[0_12px_32px_rgba(15,23,42,0.16)] outline-none" data-testid="filters-menu">
          {toggles.map((t) => (
            <button key={t.key} type="button" role="menuitemcheckbox" aria-checked={t.on} aria-pressed={t.on} onClick={t.onToggle} title={t.title}
              className={`flex h-9 w-full items-center gap-2 whitespace-nowrap rounded-lg px-2.5 text-left text-[13px] text-foreground hover:bg-muted ${FOCUS} ${t.on ? "font-semibold" : ""}`} data-testid={t.testId}>
              <span className="flex w-4 shrink-0 justify-center">{t.on && <Check className="h-3.5 w-3.5 text-secondary dark:text-foreground" aria-hidden />}</span>
              <span className="flex-1">{t.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The phone's positions, as the iPhone app draws them: plain pills that swipe sideways, the chosen one navy. A desktop
 *  draws the positions as the site's button group (StatsToolbar). With `sides` (Show Stats on) Hitters and Pitchers
 *  lead in place of All, a thin rule after them; a second tap on a position goes back to the whole side. */
const PILL = "h-11 min-w-[46px] flex-none rounded-lg px-3 text-[13.5px] font-bold leading-[1.1]";
const pillCls = (on: boolean) => `${PILL} ${FOCUS} ${on ? "bg-secondary text-secondary-foreground" : "bg-[#E9EDF3] text-[#16264A] dark:bg-muted dark:text-foreground"}`;
function PositionChips({ chips, pos, onPos, sides = null }: { chips: readonly string[]; pos: string; onPos: (p: string) => void; sides?: { kind: PlayerKind; onKind: (k: PlayerKind) => void } | null }) {
  const side = sides ? (sides.kind === "pitchers" ? "pitchers" : "hitters") : null;
  return (
    <div role="group" aria-label="Position" className="flex gap-[7px] overflow-x-auto px-2.5 pb-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-testid="position-chips">
      {sides && (
        <>
          {(["hitters", "pitchers"] as const).map((k) => {
            const on = side === k;
            return (
              <button key={k} type="button" aria-pressed={on} onClick={() => { if (!on) sides.onKind(k); onPos("ALL"); }}
                className={pillCls(on)} data-testid={`kind-${k}`}>{k === "hitters" ? "Hitters" : "Pitchers"}</button>
            );
          })}
          <span aria-hidden className="my-2 w-px flex-none bg-[#D5DCE5] dark:bg-border" />
        </>
      )}
      {(sides ? chips : ["ALL", ...chips]).map((c) => {
        const on = c === pos;
        return (
          <button key={c} type="button" aria-pressed={on} onClick={() => onPos(c !== "ALL" && on ? "ALL" : c)}
            className={pillCls(on)} data-testid={`chip-${c}`}>
            {c === "ALL" ? "All" : c}
          </button>
        );
      })}
    </div>
  );
}

/** The kit's view toggle, held to its width in a wrapping toolbar (the group keeps a test id). */
function ViewToggle<T extends string>({ label, items, active, onChange, testId }: { label: string; items: readonly { key: T; label: string; testId: string }[]; active: T; onChange: (k: T) => void; testId?: string }) {
  return (
    <span className="inline-flex shrink-0" data-testid={testId}>
      <Seg label={label} items={items} active={active} onChange={onChange} />
    </span>
  );
}

const isAsset = (id: string) => id.startsWith("pick:") || id.startsWith("ffc:");
const posText = (p: StatsRow) => `${positionsOf(p).join("/")}${p.posOverride ? ", Override" : ""}`;

/** All, split: a section's title in the kit's sub-head ("Hitters", the players left in it beside). */
export function StatsSectionHead({ kind, left }: { kind: "hitters" | "pitchers"; left: number }) {
  return (
    <PanelSub
      title={
        <span className="flex items-baseline gap-2 whitespace-nowrap" data-testid={`section-title-${kind}`}>
          <span>{kind === "hitters" ? "Hitters" : "Pitchers"}</span>
          <span className="font-sans text-[12px] font-medium text-muted-foreground">{left.toLocaleString()} Left</span>
        </span>
      }
    />
  );
}

/** A player's tags on his PlayerLine: IL and Prospect. No "Last T4 SS" flag.
 */
function PlayerTags({ p, phone }: { p: StatsRow; phone: boolean }) {
  return (
    <>
      {p.onIl && <Tag tone="il" title="On the injured list" aria-label="On the injured list" data-testid="tag-il">IL</Tag>}
      {p.prospect && <Tag tone="prospect" title="Prospect, not on an active MLB roster" aria-label="Prospect" data-testid="tag-prospect">{phone ? "P" : "Prospect"}</Tag>}
    </>
  );
}

/** The player cell's line under the name: positions and the dynasty details. */
function subLine(p: StatsRow): string {
  return [posText(p) || null, dynastyMeta(p) || null].filter(Boolean).join(" · ");
}

/** The name in the player cell: the button that opens his card (room/RoomPlayerCard.tsx) when the room has one, else
 *  the link out to his page. */
function playerName(p: StatsRow, onOpen?: () => void, wrap = false): ReactNode {
  if (isAsset(p.id)) return p.name;
  if (onOpen) return <PlayerNameButton name={p.name} onOpen={onOpen} testId={`name-${p.id}`} wrap={wrap} />;
  if (!HAS_PLAYER_PAGES) return p.name;
  return <Link href={getPlayerUrl({ id: p.id, name: p.name, sport: "baseball" })} onClick={(e) => e.stopPropagation()} className="hover:underline">{p.name}</Link>;
}

/** The value picker in the table's group row: the size and face of the group title beside it ("Value"),
 *  green so it reads as the one thing in the row you can change.
 */
const VALUE_PICKER_CLS = "gap-0.5 px-0 pt-0 font-sans text-[11.5px] font-semibold leading-[inherit] tracking-normal";

/** Columns a room lays over the table after Value: one labeled group,
 *  each row's cells in the heads' order.
 */
export interface ToolColumns {
  group: string;
  heads: readonly { label: string; title?: string; testId: string }[];
  cells: (p: StatsRow) => ReactNode[];
}

/** The Value columns: the $ column's header ("2027 $", "2026 $") and the dollars by player; with `ranks`, each player's
 *  place by those dollars in a Rank column before it; with `view`, the season's read in the group's label (the Players
 *  list's Gross / Rate / Net picker), which `onView` changes. */
export interface StatDollars { label: string; byId: ReadonlyMap<string, number>; ranks?: ReadonlyMap<string, number> | null; view?: ValueView | null; onView?: (v: ValueView) => void }

interface TableProps {
  /** The rows on this page, in list order. */
  rows: readonly StatsRow[];
  /** The manager's Rank By in place of the room's rank (room/rankBy.ts); absent: the room's own. */
  rankOf?: (p: StatsRow) => number | null;
  /** The table's side, or "all" for All's one list. */
  kind: PlayerKind;
  /** The position chip (in All's one list it decides which side a row reads). */
  pos?: string;
  /** Where these rows start in the room's list (All split: the Pitchers table follows the Hitters page), so the
   *  keyboard highlight and the row ids run through both tables in order. */
  first?: number;
  cols: RoomStatColumns;
  book: LedgerBook;
  /** The header sort and a header click (statsTable.ts nextStatSort). */
  sort: StatSort;
  onSort: (key: string) => void;
  /** Players left in each tier (the whole list, not the page). */
  leftByTier: ReadonlyMap<number, number>;
  /** The room shows tiers (its own order is the board's); the dividers also need the table in Rk order. */
  showTiers: boolean;
  /** The market's ADP by player (statsTable.ts marketAdpBook): the ADP column, first after the player; absent or null
   *  for no column (a draft whose pool carries none). */
  adp?: ReadonlyMap<string, number> | null;
  /** A tap on a player's name opens his card (room/RoomPlayerCard.tsx); absent, the name links out (desktop) or is
   *  plain text (phone) as before. */
  onOpen?: (p: StatsRow) => void;
}

/** A tier's divider, in the rankings board's tier look: Bebas green "Tier 2" with its players left and a green rule. */
function TierRow({ tier, left, colSpan }: { tier: number; left: number; colSpan: number }) {
  const label = (
    <span className="inline-flex items-baseline gap-2 whitespace-nowrap">
      <span className="font-display text-[17px] leading-none text-primary">Tier {tier}</span>
      <span className="text-[11.5px] text-muted-foreground">{left.toLocaleString()} Left</span>
    </span>
  );
  return (
    <tbody>
      <tr data-testid={`tier-band-${tier}`}>
        <td colSpan={colSpan} className="border-b border-border/70 bg-background px-4 pb-1.5 pt-3 md:px-5">
          <div className="flex items-center gap-2.5">{label}<span aria-hidden className="h-0.5 flex-1 rounded-full bg-primary/25" /></div>
        </td>
      </tr>
    </tbody>
  );
}

/** The rows in tier runs (a divider before each new tier, when the dividers show), each run its own <tbody> so the
 *  kit's zebra starts over under every divider. */
function tierRuns(rows: readonly StatsRow[], show: boolean): { tier: number | null; rows: { p: StatsRow; i: number }[] }[] {
  const out: { tier: number | null; rows: { p: StatsRow; i: number }[] }[] = [];
  rows.forEach((p, i) => {
    const starts = show && p.tier != null && (i === 0 || rows[i - 1].tier !== p.tier);
    if (starts || out.length === 0) out.push({ tier: starts ? p.tier! : null, rows: [] });
    out[out.length - 1].rows.push({ p, i });
  });
  return out;
}

const dirOf = (s: StatSort): "asc" | "desc" => (s.dir === 1 ? "asc" : "desc");

/** A stat header: one category that sorts, or in All's one list the hitter category over the pitcher one, each its
 *  own sort. */
function StatHead({ h, i, sort, onSort, className }: { h: ColumnHead; i: number; sort: StatSort; onSort: (key: string) => void; className?: string }) {
  const on = (k: string | null) => k != null && k === sort.key;
  const sortedHere = on(h.key) || on(h.underKey);
  if (h.under == null) {
    return <LightTh sorted={on(h.key) && dirOf(sort)} onSort={h.key ? () => onSort(h.key!) : undefined} className={className} data-testid={`stat-head-${i}`}>{h.label}</LightTh>;
  }
  // One List: the hitter category over the pitcher one, each its own sort; the one that is the sort reads navy.
  const line = (label: string, key: string | null) => (
    <span className={cn("block leading-[15px]", on(key) ? LIGHT_SORTED_INK : LIGHT_INK)}>
      {key ? <button type="button" onClick={() => onSort(key)} className={LIGHT_SORT_BTN}>{label}<LightArrow dir={on(key) && dirOf(sort)} /></button> : label || " "}
    </span>
  );
  return (
    <LightTh className={cn(sortedHere && LIGHT_SORTED_BG, className)} aria-sort={sortedHere ? (sort.dir === 1 ? "ascending" : "descending") : undefined} data-testid={`stat-head-${i}`}>
      <span className="block">{line(h.label, h.key)}{line(h.under, h.underKey)}</span>
    </LightTh>
  );
}

/** Which column the sort tints (-1 for none). */
const sortedColumn = (heads: readonly ColumnHead[], sort: StatSort) => heads.findIndex((h) => (h.key != null && h.key === sort.key) || (h.underKey != null && h.underKey === sort.key));

// Desktop frozen columns (BoardTable's pattern): Rk, then the player with a 1px edge, pinned at Rk's width (one
// number for both, so the player never slides over the rank).
const RK_COL_PX = 52;
const RK_COL: CSSProperties = { width: RK_COL_PX };
const AFTER_RK: CSSProperties = { left: RK_COL_PX };
const STICKY_RANK = "sticky left-0 z-[1] bg-inherit";
const STICKY_NAME = "sticky z-[1] bg-inherit shadow-[1px_0_0_hsl(var(--border))]";
// In a panel the queue star and the Draft button are frozen at the right edge too, so a narrow window scrolls the
// stats under them and Draft stays in reach (the mock with Draft Tools on is wider than a 1440 screen's middle).
const PICK_COL_PX = 80;
const STAR_COL_PX = 32;
const STICKY_PICK = "sticky right-0 z-[1] bg-inherit";
const STICKY_STAR = "sticky z-[1] bg-inherit shadow-[-1px_0_0_hsl(var(--border))]";
const STAR_RIGHT: CSSProperties = { right: PICK_COL_PX, width: STAR_COL_PX, minWidth: STAR_COL_PX };
const PICK_W: CSSProperties = { width: PICK_COL_PX, minWidth: PICK_COL_PX };

/** Bebas Neue's figures are each 0.4em wide (read from the font file). */
const BEBAS_FIGURE_EM = 0.4;
/**
 * A rank's numeral: its usual size, or smaller when the rank is too long for its column (a four- or five-digit rank on a
 * search or a deep page: the pool runs past 14,000), so the column keeps its width and the table never scrolls
 * sideways. `roomPx` is the column's width inside its padding. Desktop, 28px: three figures at 22px, four at 17.5px,
 * five at 14px. Phone, 34px: three at 23px, four at 21px, five at 17px.
 */
function rankNumeral(rank: string, basePx: number, roomPx: number): CSSProperties | undefined {
  const px = Math.floor((roomPx / (rank.length * BEBAS_FIGURE_EM)) * 2) / 2;
  return px < basePx ? { fontSize: px } : undefined;
}
const rankText = (p: StatsRow, rankOf?: (p: StatsRow) => number | null) => String((rankOf ? rankOf(p) : p.adp) ?? "-");

export { DRAFT_GRAY_CLS };

/** The row's Draft button classes (the room's draftButtonFor draws it): solid green on your turn, gray while you wait, at
 *  one fixed width so the column holds still. A commissioner's pick for another team keeps the outlined
 *  look over these.
 */
export const ROW_DRAFT_CLS = `h-8 min-h-8 w-[68px] rounded-lg border border-primary px-3 text-[13px] font-bold shadow-none ${DRAFT_GRAY_CLS}`;

/** The desktop table (boards Main and YourTurn). */
export function StatsTableDesktop({ rows, rankOf, kind, pos, first = 0, cols, book, sort, onSort, leftByTier, showTiers, adp = null, onOpen, highlight, onRow, queued, onToggleQueue, action, done, dollars = null, lines, panel = false, statsLabel = null, tools = null }: TableProps & {
  /** The keyboard highlight (the room's Up / Down / Enter). */
  highlight: number;
  onRow: (index: number) => void;
  queued: ReadonlySet<string>;
  onToggleQueue: (id: string) => void;
  /** The row's button: Draft on your turn (or a commissioner's pick), Queue while you wait; null for none. */
  action: (p: StatsRow) => ReactNode;
  /** A finished draft: no queue star, no Draft or Queue column. */
  done: boolean;
  /** Frank's dollars for the $ column and its header (the three panels); null for no column. */
  dollars?: StatDollars | null;
  /** "Your Pick 2.09" lines by row index (statsTable.ts yourPickLines). */
  lines?: ReadonlyMap<number, string>;
  /** The panel's own scroller holds the table: the head sticks to it, and the table adds no scroller of its own. */
  panel?: boolean;
  /** Where the stat columns' numbers come from ("2027 Projections"), the label over them; absent, no label. */
  statsLabel?: string | null;
  /** The room's own columns after Value (ToolColumns); null for none. */
  tools?: ToolColumns | null;
}) {
  const heads = columnHeaders(cols, kind);
  const ts = tableSort(cols, kind, sort);
  const sortedJ = sortedColumn(heads, ts);
  const valueCols = dollars ? (dollars.ranks ? 2 : 1) : 0;
  const toolCols = tools?.heads.length ?? 0;
  const span = 2 + (adp ? 1 : 0) + heads.length + valueCols + toolCols + (done ? 0 : 2);
  // The panel is narrow at laptop widths, so its columns start tight; from 1400px they widen and breathe, and the
  // groups (the stats, Value) stand apart.
  // Each step spends the room the wider panel has and no more, so the table never scrolls sideways: the widths below
  // add up to the panel at 1400, 1600 and 1800px with the longest name and its tags in the Player column.
  // The Draft Tools columns make the list wider, so with them the narrowest widths hold to 1500px (a 1440 screen fits
  // every column, the Draft button included).
  const padCls = !panel ? undefined : tools ? "px-1 min-[1500px]:px-1.5 min-[1600px]:px-2.5 min-[1800px]:px-3" : "px-1 min-[1400px]:px-1.5 min-[1600px]:px-2.5 min-[1800px]:px-3";
  const statCls = !panel ? "min-w-[54px]" : tools ? `min-w-[42px] min-[1500px]:min-w-[48px] min-[1600px]:min-w-[60px] min-[1800px]:min-w-[72px] ${padCls}` : `min-w-[42px] min-[1400px]:min-w-[48px] min-[1600px]:min-w-[60px] min-[1800px]:min-w-[72px] ${padCls}`;
  const wideCls = !panel ? "min-w-[64px]" : tools ? `min-w-[52px] min-[1500px]:min-w-[58px] min-[1600px]:min-w-[70px] min-[1800px]:min-w-[84px] ${padCls}` : `min-w-[52px] min-[1400px]:min-w-[58px] min-[1600px]:min-w-[70px] min-[1800px]:min-w-[84px] ${padCls}`;
  /** The space before a group's first column. */
  const gapCls = !panel ? "" : tools ? "pl-2 min-[1500px]:pl-4 min-[1600px]:pl-8 min-[1800px]:pl-12" : "pl-2 min-[1400px]:pl-4 min-[1600px]:pl-8 min-[1800px]:pl-12";
  const runs = tierRuns(rows, showTiers && isRankOrder(ts));
  return (
    <div className={panel ? undefined : "overflow-x-auto"}>
      <table className="w-full border-collapse text-[13px] tabular-nums" data-testid="stats-table" data-kind={kind}>
        <thead className={panel ? "sticky top-0 z-[3]" : undefined}>
          {/* The league Players list's header (room/lightHead.tsx): each group's name over its rule, then the labels. */}
          <tr data-testid="stats-groups">
            <LightGroupTh colSpan={2} className="sticky left-0 z-[2]" />
            {adp && <LightGroupTh colSpan={1} />}
            <LightGroupTh colSpan={heads.length}>{statsLabel}</LightGroupTh>
            {dollars && (
              <LightGroupTh colSpan={valueCols} className={gapCls}>
                <span className="inline-flex items-center gap-1" data-testid="value-group">{/* Over the dollars alone (a panel under 1400px) the read's name stands for the group, so the column keeps its width. */}{(dollars.ranks || !dollars.view) && "Value"}{dollars.view && dollars.onView && <SeasonValuePicker view={dollars.view} onChange={dollars.onView} className={VALUE_PICKER_CLS} />}</span>
              </LightGroupTh>
            )}
            {tools && <LightGroupTh colSpan={toolCols} className={gapCls}><span data-testid="tools-group">{tools.group}</span></LightGroupTh>}
            {!done && <LightGroupTh colSpan={2} className={panel ? "sticky right-0 z-[2]" : undefined} />}
          </tr>
          {/* The player column takes the slack; a name is never cut (the table scrolls first, Rk and the player
              frozen). One List stacks two categories in each stat header. */}
          <tr>
            <LightTh align="l" tint={false} sorted={ts.key === "rank" && dirOf(ts)} onSort={() => onSort("rank")} className="sticky left-0 z-[2] px-3" style={RK_COL}>Rk</LightTh>
            <LightTh align="l" className="sticky z-[2] w-full" style={AFTER_RK}>
              Player
            </LightTh>
            {/* ADP first, beside the projections. */}
            {adp && <LightTh sorted={ts.key === ADP_SORT && dirOf(ts)} onSort={() => onSort(ADP_SORT)} title="Average draft position in the market's drafts" className={wideCls} data-testid="adp-head">ADP</LightTh>}
            {heads.map((h, i) => <StatHead key={i} h={h} i={i} sort={ts} onSort={onSort} className={statCls} />)}
            {/* Rank is the dollars' order, so it is a plain label: the dollars header beside it is the sort, and wears the
                arrow and the tint. */}
            {dollars?.ranks && <LightTh tint={false} title={dollars.view ? `Rank by ${VALUE_VIEW_COPY[dollars.view].label} dollars` : "Rank by projected dollars"} className={`${statCls} ${gapCls}`} data-testid="dollar-rank-head">Rank</LightTh>}
            {dollars && <LightTh sorted={ts.key === DOLLAR_SORT && dirOf(ts)} onSort={() => onSort(DOLLAR_SORT)} title={dollars.view ? VALUE_VIEW_COPY[dollars.view].note : undefined} className={dollars.ranks ? wideCls : `${wideCls} ${gapCls}`} data-testid="dollar-head">{dollars.label}</LightTh>}
            {tools?.heads.map((h, i) => <LightTh key={h.testId} tint={false} title={h.title} className={i === 0 ? `${wideCls} ${gapCls}` : wideCls} data-testid={h.testId}>{h.label}</LightTh>)}
            {!done && <><LightTh className={panel ? "sticky z-[2] px-0" : "w-[44px]"} style={panel ? STAR_RIGHT : undefined}><span className="sr-only">Queue</span></LightTh><LightTh className={panel ? "sticky right-0 z-[2] px-0" : "w-[92px] last:pr-4 md:last:pr-5"} style={panel ? PICK_W : undefined}><span className="sr-only">Pick</span></LightTh></>}
          </tr>
        </thead>
        {runs.map((run, r) => (
          <Fragment key={run.rows[0]?.p.id ?? r}>
            {run.tier != null && <TierRow tier={run.tier} left={leftByTier.get(run.tier) ?? 0} colSpan={span} />}
            <tbody>
              {run.rows.map(({ p, i }) => {
                const at = first + i;
                const hl = at === highlight;
                const isQ = queued.has(p.id);
                const cells = rowCells(cols, book, p, kind, pos);
                const line = lines?.get(i);
                const rk = rankText(p, rankOf);
                return (
                  <Fragment key={p.id}>
                  {line && <tr><td colSpan={span} className="h-[26px] border-y border-[#BFE0B3] bg-[#EEF6EA] px-3 text-[11.5px] font-bold text-[#1F5C17] dark:border-primary/40 dark:bg-primary/10 dark:text-primary" data-testid={`your-pick-${at}`}>{line}</td></tr>}
                  <Tr mine={hl} dim={p.taken} onClick={() => onRow(at)} className={hl ? undefined : ROW_HOVER}
                    data-taken={p.taken ? "true" : undefined} aria-selected={hl || undefined} data-testid={`row-available-${at + 1}`}>
                    <td className={cn("whitespace-nowrap px-3 py-1 align-middle", STICKY_RANK, hl && ROW_HL_BAR)} style={RK_COL}>
                      <span className="font-display text-[22px] leading-none text-primary" style={rankNumeral(rk, 22, RK_COL_PX - 24)} data-testid={`rk-${p.id}`}>{rk}</span>
                    </td>
                    <PlayerTd className={cn("pr-3", STICKY_NAME)} style={AFTER_RK}>
                      <PlayerLine name={playerName(p, onOpen && (() => onOpen(p)))} team={p.team || null} club={p.club} sub={<span data-testid={`meta-${p.id}`}>{subLine(p)}</span>}
                        tags={<PlayerTags p={p} phone={false} />} />
                    </PlayerTd>
                    {adp && <Td sorted={ts.key === ADP_SORT} className={padCls} data-testid={`adp-${p.id}`}>{fmtAdp(adp.get(p.id))}</Td>}
                    {cells.map((c, j) => (
                      <Td key={j} sorted={j === sortedJ} className={padCls} data-testid={`stat-${p.id}-${j}`}>{c.text}</Td>
                    ))}
                    {dollars?.ranks && <Td className={cn(padCls, gapCls)} data-testid={`dollar-rank-${p.id}`}>{dollars.ranks.get(p.id) ?? "-"}</Td>}
                    {dollars && <Td sorted={ts.key === DOLLAR_SORT} bold className={dollars.ranks ? padCls : cn(padCls, gapCls)} data-testid={`dollars-${p.id}`}>{fmtDollars(dollars.byId.get(p.id))}</Td>}
                    {tools && ((cells) => tools.heads.map((h, j) => <Td key={h.testId} className={j === 0 ? cn(padCls, gapCls) : padCls} data-testid={`${h.testId}-${p.id}`}>{cells[j] ?? null}</Td>))(tools.cells(p))}
                    {!done && (
                      <>
                        <td className={panel ? `${STICKY_STAR} px-0 text-center` : "px-1.5 text-center"} style={panel ? STAR_RIGHT : undefined}>
                          {!p.taken && (
                            <button type="button" onClick={(e) => { e.stopPropagation(); onToggleQueue(p.id); }} aria-pressed={isQ}
                              aria-label={isQ ? `Remove ${p.name} from queue` : `Add ${p.name} to queue`} title={isQ ? "Remove from queue" : "Add to queue"}
                              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${FOCUS} ${isQ ? "text-amber-500" : "text-muted-foreground/50 hover:text-amber-500"}`}
                              data-testid={`button-queue-${p.id}`}>
                              <Star className="h-[18px] w-[18px]" fill={isQ ? "currentColor" : "none"} />
                            </button>
                          )}
                        </td>
                        <td className={`whitespace-nowrap text-right ${panel ? `${STICKY_PICK} pl-1 pr-3` : "pl-1.5 pr-4 md:pr-5"}`} style={panel ? PICK_W : undefined} onClick={(e) => e.stopPropagation()}>
                          {p.taken ? <span className="text-[12px] font-semibold text-muted-foreground" data-testid={`taken-${p.id}`}>{p.takenLabel ?? "Drafted"}</span> : action(p)}
                        </td>
                      </>
                    )}
                  </Tr>
                  </Fragment>
                );
              })}
            </tbody>
          </Fragment>
        ))}
      </table>
    </div>
  );
}

/** A table's pager (each of All split's sections has its own): where the page sits in the list, then the site
 *  board's page chips, compact ("‹ 1 2 … 15 ›") so a long list never lays out a chip per page. Hidden when one page
 *  holds it all. `win` is the room's page window (0-based page). */
export function StatsPager({ total, win, onPage, testId = "draft-pager" }: {
  total: number;
  win: { page: number; pages: number; from: number; to: number };
  onPage: (page: number) => void;
  testId?: string;
}) {
  if (win.pages <= 1) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-border/70 pl-4 md:pl-5" data-testid={testId}>
      <span className="text-[12px] tabular-nums text-muted-foreground">{win.from + 1}–{win.to} of {total.toLocaleString()}</span>
      <BoardPagination compact page={win.page + 1} pageCount={win.pages} label={() => ""} onPage={(n) => onPage(n - 1)} />
    </div>
  );
}

/** A row's Draft button on a phone (the room's draftButtonFor draws it): a 44px target, gray while you wait, never moving. */
export const PHONE_DRAFT_CLS = `h-11 min-h-11 w-[66px] rounded-lg border border-primary px-0 text-[13px] font-bold shadow-none ${DRAFT_GRAY_CLS}`;
/** The phone row's right-hand slot (StatsRowsPhone): Draft (PHONE_DRAFT_CLS's width), the 44px star, the 4px between,
 *  and the least room "Drafted" (11px semibold, about 42px) takes. */
const PHONE_DRAFT_PX = 66;
const PHONE_STAR_PX = 44;
const PHONE_GAP_PX = 4;
const PHONE_DRAFTED_PX = 56;

/** The phone's stat line, header and rows alike: one grid from under the rank to the right edge, a column a category. */
const phoneGrid = (n: number): CSSProperties => ({ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` });
const PHONE_SORTED_CELL = "bg-[#E3F0DD] text-[#1F5C17] dark:bg-primary/15 dark:text-primary";

/**
 * The phone's stats head, held under the room's band while the list scrolls: a gray
 * line naming the numbers and the order ("Stats: 2027 Projections", "Sorted by HR"), then the navy labels row. Each
 * label is a button: the first tap sorts by it best first (green, with its arrow), a second goes back to the room's
 * order (statsTable.ts nextPhoneSort).
 */
export function PhoneStatsHead({ source, sortedBy, heads, sort, onSort }: {
  source: string;
  sortedBy: string;
  heads: readonly ColumnHead[];
  sort: StatSort;
  onSort: (key: string) => void;
}) {
  return (
    <div className="sticky top-[var(--rail-head,0px)] z-[5]" data-testid="phone-stats-head">
      <div className="flex items-center justify-between gap-3 border-y border-[#E3E7EE] bg-[#F4F6F9] px-3 py-1.5 text-[12px] dark:border-border dark:bg-muted">
        <span className="text-muted-foreground">Stats: <span className="font-semibold text-[#16264A] dark:text-foreground" data-testid="phone-stats-source">{source}</span></span>
        <span className="text-right font-semibold text-[#16264A] dark:text-foreground" data-testid="phone-stats-sorted">{sortedBy}</span>
      </div>
      <div className="grid bg-[#16264A] py-0.5 pl-3 pr-2" style={phoneGrid(heads.length)} role="group" aria-label="Sort by" data-testid="phone-stat-labels">
        {heads.map((h) => {
          const on = h.key != null && h.key === sort.key;
          return (
            <button key={h.key ?? h.label} type="button" disabled={!h.key} aria-pressed={on} onClick={() => h.key && onSort(h.key)}
              className={cn("flex h-9 min-w-0 items-center justify-end rounded text-[12px] font-bold tabular-nums text-white", FOCUS)}
              data-no-touch-target data-testid={`phone-sort-${h.key}`}>
              {/* The sorted label is a pill around its own text, not the whole cell. */}
              <span className={cn("inline-flex items-center gap-px whitespace-nowrap rounded-full py-0.5", on ? "bg-primary pl-1 pr-1.5 text-primary-foreground" : "px-1.5")}>
                {on && <ArrowDown className="h-3 w-3 flex-none" aria-hidden />}{h.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The phone's list, as the iPhone app draws it:
 * one row a player. The rank in navy Bebas, the name in green over his club's tag and positions, his ADP on the right
 * over its label (where the draft's pool carries ADP), then the queue star and Draft: gray while you wait, green on your turn, always in the same place. With Show Stats on
 * (`stats`), his numbers sit under that line across the whole row, right-aligned under the labels, the sorted column
 * shaded green. A tap on the row opens his card.
 */
export function StatsRowsPhone({ rows, first = 0, sort, onOpen, queued, onToggleQueue, action, done, adp = null, lines, rankOf, stats = null }: Pick<TableProps, "rows" | "first" | "sort" | "onOpen" | "rankOf" | "adp"> & {
  /** Show Stats: each row's line under it, in the labels' columns (PhoneStatsHead); null for none. */
  stats?: { cols: RoomStatColumns; book: LedgerBook; kind: PlayerKind; pos: string } | null;
  queued: ReadonlySet<string>;
  onToggleQueue: (id: string) => void;
  /** The row's Draft button; null for none (a spectator). */
  action: (p: StatsRow) => ReactNode;
  /** A finished draft: no queue star. */
  done: boolean;
  /** "Your Pick 2.09" lines by row index (statsTable.ts yourPickLines). */
  lines: ReadonlyMap<number, string>;
}) {
  // The right-hand slot is one width on every row of the list, so the ADP beside it never jumps from row to row: room
  // for the star (a running draft) and Draft (when any row has one), and at least room for "Drafted" when a row is.
  const acts = rows.map((p) => (!done && !p.taken ? action(p) : null));
  const star = !done;
  const draft = acts.some((a) => a != null && a !== false);
  const slotPx = Math.max((star ? PHONE_STAR_PX : 0) + (draft ? PHONE_DRAFT_PX + (star ? PHONE_GAP_PX : 0) : 0), rows.some((p) => p.taken) ? PHONE_DRAFTED_PX : 0);
  return (
    <div data-testid="stats-table-phone" data-sort={sort.key}>
      {rows.map((p, i) => {
        const line = lines.get(i);
        const isQ = queued.has(p.id);
        const open = onOpen && !isAsset(p.id) ? () => onOpen(p) : undefined;
        const act = acts[i];
        const rk = rankText(p, rankOf);
        const cells = stats ? rowCells(stats.cols, stats.book, p, stats.kind, stats.pos) : [];
        return (
          <Fragment key={p.id}>
            {line && <div className="flex h-[26px] items-center border-y border-[#BFE0B3] bg-[#EEF6EA] px-3 text-[11.5px] font-bold text-[#1F5C17] dark:border-primary/40 dark:bg-primary/10 dark:text-primary" data-testid={`your-pick-${i}`}>{line}</div>}
            <div className={cn(stats ? "flex min-h-[58px] items-center gap-1 pl-3 pr-2" : "flex min-h-[58px] items-center gap-1 border-b border-[#E6EAEF] pl-3 pr-2 dark:border-border", p.taken && "opacity-60")}
              onClick={open} data-taken={p.taken ? "true" : undefined} data-testid={`row-available-${first + i + 1}`}>
              <span className="w-[34px] flex-none font-display text-[23px] leading-none text-[#16264A] dark:text-foreground" style={rankNumeral(rk, 23, 34)} data-testid={`rk-${p.id}`}>{rk}</span>
              <div className="min-w-0 flex-1 py-1.5">
                <div className="text-[16px] font-bold leading-[1.2] text-primary">{playerName(p, open, true)}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] leading-4 text-muted-foreground" data-testid={`meta-${p.id}`}>
                  {p.team && <TeamBadge team={p.team} club={p.club} />}
                  <span className="whitespace-nowrap">{posText(p)}</span>
                  <PlayerTags p={p} phone />
                </div>
              </div>
              {/* The app's value: his ADP over its label. */}
              {adp && (
                <div className="flex-none text-right leading-none">
                  <div className="text-[15px] font-bold tabular-nums text-[#16264A] dark:text-foreground" data-testid={`adp-${p.id}`}>{fmtAdp(adp.get(p.id))}</div>
                  <div className="mt-1 text-[10.5px] text-muted-foreground">ADP</div>
                </div>
              )}
              {slotPx > 0 && (
                <div className="flex flex-none items-center justify-end gap-1" style={{ width: slotPx }} data-testid={`row-slot-${p.id}`}>
                  {p.taken ? <span className="w-full text-center text-[11px] font-semibold text-muted-foreground" data-testid={`taken-${p.id}`}>{p.takenLabel ?? "Drafted"}</span> : (
                    <>
                      {star && (
                        <button type="button" onClick={(e) => { e.stopPropagation(); onToggleQueue(p.id); }} aria-pressed={isQ} aria-label={isQ ? `Remove ${p.name} from queue` : `Add ${p.name} to queue`}
                          className={`inline-flex h-11 w-11 flex-none items-center justify-center rounded-md ${FOCUS} ${isQ ? "text-amber-500" : "text-[#55657F] dark:text-muted-foreground"}`} data-testid={`button-queue-${p.id}`}>
                          <Star className="h-[22px] w-[22px]" strokeWidth={1.6} fill={isQ ? "currentColor" : "none"} />
                        </button>
                      )}
                      {/* Draft holds its place on every row; a tap on it never opens the card under it. */}
                      {draft && <span className="flex flex-none justify-end" style={{ width: PHONE_DRAFT_PX }} onClick={(e) => e.stopPropagation()}>{act}</span>}
                    </>
                  )}
                </div>
              )}
            </div>
            {stats && (
              <div className={cn("-mt-1.5 grid border-b border-[#E6EAEF] pb-2 pl-3 pr-2 dark:border-border", p.taken && "opacity-60")} style={phoneGrid(cells.length)} onClick={open} data-testid={`stat-line-${p.id}`}>
                {cells.map((c, ci) => (
                  <span key={ci} className="min-w-0 py-0.5 text-right text-[12.5px] tabular-nums text-[#16264A] dark:text-foreground">
                    <span className={cn("inline-block rounded-full px-1.5", c.sortKey != null && c.sortKey === sort.key && PHONE_SORTED_CELL)}>{c.text}</span>
                  </span>
                ))}
              </div>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
