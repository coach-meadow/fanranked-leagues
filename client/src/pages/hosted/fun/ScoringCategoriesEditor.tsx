/**
 * Custom and specialized scoring categories (Fantrax Premium parity, Sep 26
 * 2026). The pieces the league settings Scoring section and the setup
 * wizard's Scoring step share:
 *
 *  - StatBrowser: every stat the league's season can score, split Hitting |
 *    Pitching, with a search over all of them and a Show All Stats toggle
 *. The list itself comes from pickerSides (shared);
 *  - CategoryPicker: the browser as checkable chips, plus the Your Categories
 *    summary, which lists the picks and removes them;
 *  - CategoryDirections: which side wins each picked category (writes
 *    settings.scoring.lowerIsBetter), rendered in the wizard's Scoring
 *    Advanced fold and in League Settings' Which Way Wins;
 *  - WeightsEditor: the browser with a points box per stat.
 *
 * Building a stat of the league's own is StatBuilder.tsx (Your Stats).
 *
 * State lives with the caller (DynastySettings, SetupWizard); these only
 * render and report changes.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { scoringContext, statShort, weightsFull, weightsStatusLine, type CustomCat } from "@shared/hosted/scoringFormats";
import { afterCategoryAdd, categoriesFull, categorySummary, lowerAfterSet, pickerSides, type CategorySummary, type PickerGroup, type PickerStat, type SummaryRow } from "@shared/hosted/statPicker";
import { inputCls, smallInputCls, ToggleChip } from "./Sheet";
import { ChangedDot, FIELD_HINT, FIELD_LABEL } from "./settingsRows";
import { ColumnHead, SubHead } from "./SettingsGroups";
import type { SettingsHelpKey } from "@shared/hosted/settingsHelp";
import { parsePoints, isPartialPoints } from "./pointsText";

/** The chip label: the custom category's label, or the catalog short name. */
function useCtx(customCats: CustomCat[], lowerOverride: string[] | null) {
  return useMemo(() => scoringContext({ customCats, lowerIsBetter: lowerOverride ?? undefined }), [customCats, lowerOverride]);
}

const subHead = `mb-1 ${FIELD_LABEL}`;
/** One side of the categories: the wizard opens Hitting Categories and Pitching Categories each on its own side. */
export type CategorySide = "hitting" | "pitching";
const SIDE_TITLE: Record<CategorySide, string> = { hitting: "Hitting", pitching: "Pitching" };
const SIDE_SEARCH: Record<CategorySide, string> = { hitting: "Find a stat: walks, OBP, doubles", pitching: "Find a stat: saves, holds, quality starts" };

/** The stat tiles' grids (W095): wide enough for a whole word per line, a chip's name or a name beside a points box. */
const CHIP_GRID = "grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-1.5";
const POINTS_GRID = "grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-1.5";

/** A stat's two lines: the short key in bold, the Title Case name under it (once, when they are the same). */
function StatName({ stat }: { stat: PickerStat }) {
  return (
    <span className="min-w-0 break-words">
      <span className="font-bold text-foreground">{stat.short}</span>
      {stat.name !== stat.short && <span className="block text-[11px] font-normal text-muted-foreground">{stat.name}</span>}
    </span>
  );
}

/**
 * Search, the Show All Stats toggle and the two columns. `cell` draws one stat (a chip or a points box) and `grid`
 * lays them out (CHIP_GRID or POINTS_GRID); the list logic is pickerSides.
 */
function StatBrowser({ season, standard, picked, customCats, components = false, status, cell, grid, side }: {
  season: number | null | undefined; standard: readonly string[]; picked: readonly string[]; customCats: CustomCat[];
  components?: boolean; status: ReactNode; cell: (stat: PickerStat) => ReactNode; grid: string;
  /** One side only (the wizard's Hitting Categories or Pitching Categories row): its column alone, no second column. */
  side?: CategorySide;
}) {
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const sides = useMemo(() => pickerSides({ season, showAll, query, standard, picked, customCats, components }), [season, showAll, query, standard, picked, customCats, components]);
  const column = (title: string, groups: PickerGroup[]) => (
    <div className="grid min-w-0 content-start gap-2.5">
      <ColumnHead>{title}</ColumnHead>
      {groups.map((g) => (
        <div key={g.name ?? "list"}>
          {g.name && <div className={subHead}>{g.name}</div>}
          <div className={grid}>{g.stats.map(cell)}</div>
        </div>
      ))}
      {groups.length === 0 && <div className="text-[12px] text-muted-foreground">{query.trim() ? `No ${title.toLowerCase()} stat matches "${query.trim()}".` : `No ${title.toLowerCase()} stats yet.`}</div>}
    </div>
  );
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={side ? SIDE_SEARCH[side] : "Find a stat: saves, walks, OBP"} aria-label="Find a stat" className={`${inputCls} min-w-0 flex-[1_1_220px]`} />
        <button type="button" aria-pressed={showAll} onClick={() => setShowAll(!showAll)} className={`h-10 rounded-md border px-3 text-[13px] font-semibold ${showAll ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>{side ? `Show All ${SIDE_TITLE[side]} Stats` : "Show All Stats"}</button>
        <span className="text-[12px] text-muted-foreground">{status}</span>
      </div>
      {side ? column(SIDE_TITLE[side], sides[side]) : (
        <div className="grid gap-4 md:grid-cols-2">
          {column("Hitting", sides.hitting)}
          {column("Pitching", sides.pitching)}
        </div>
      )}
    </div>
  );
}

export function CategoryPicker({ standard, cats, setCats, customCats, lowerOverride, season, help, side }: {
  standard: readonly string[]; customCats: CustomCat[]; season: number | null | undefined;
  cats: string[];
  /**
   * The new category list. Adding a built-in to a league with a saved Lower Wins list also passes that list,
   * updated, in the same call, so a caller that patches one state object makes one update, not two from stale state.
   */
  setCats: (v: string[], lowerOverride?: string[]) => void;
  /** The saved Lower Wins list, read for an added category's direction and the summary's changed dots. */
  lowerOverride: string[] | null;
  /** The setup wizard's tip on the list head; League Settings puts it on the Categories block instead. */
  help?: SettingsHelpKey;
  /**
   * One side only: the wizard's Hitting Categories row opens the hitting stats on the left and the
   * league's hitting categories on the right; Show All Hitting Stats widens the left to every hitting stat. Unset, both
   * sides show (League Settings' one Categories row).
   */
  side?: CategorySide;
}) {
  const ctx = useCtx(customCats, lowerOverride);
  const full = categoriesFull(cats);
  const add = (c: string) => {
    const next = afterCategoryAdd(cats, c, lowerOverride, customCats);
    if (next) setCats(next.categories, next.lowerIsBetter);
  };
  const toggle = (c: string) => (cats.includes(c) ? setCats(cats.filter((x) => x !== c)) : add(c));
  const chip = (st: PickerStat) => {
    const on = cats.includes(st.key);
    return (
      <ToggleChip key={st.key} on={on} disabled={!on && full} onClick={() => toggle(st.key)} title={ctx.custom.get(st.key)?.def.formula} className={st.custom ? "border-dashed" : ""}>
        <StatName stat={st} />
      </ToggleChip>
    );
  };
  if (side) {
    return (
      <div className="grid gap-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <StatBrowser season={season} standard={standard} picked={cats} customCats={customCats} cell={chip} grid={CHIP_GRID} side={side}
          status={full ? `${cats.length} picked in all, the most a league can score` : null} />
        <ActiveSide side={side} cats={cats} setCats={setCats} customCats={customCats} lowerOverride={lowerOverride} help={help} />
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      <StatBrowser season={season} standard={standard} picked={cats} customCats={customCats} cell={chip} grid={CHIP_GRID}
        status={full ? `${cats.length} picked, the most a league can score` : `${cats.length} picked`} />
      <CategorySummaryBox cats={cats} setCats={setCats} customCats={customCats} lowerOverride={lowerOverride} help={help} />
    </div>
  );
}

/** One side's picked categories, each removable: the right-hand column of a one-side picker. */
function ActiveSide({ side, cats, setCats, customCats, lowerOverride, help }: {
  side: CategorySide; cats: string[]; setCats: (v: string[]) => void; customCats: CustomCat[]; lowerOverride: string[] | null; help?: SettingsHelpKey;
}) {
  const rows = useMemo(() => categorySummary(cats, customCats, lowerOverride)[side], [cats, customCats, lowerOverride, side]);
  return (
    <section className="min-w-0 border-t border-border pt-3 md:border-l md:border-t-0 md:pl-4 md:pt-0">
      <SubHead help={help}>{`Your ${SIDE_TITLE[side]} Categories (${rows.length})`}</SubHead>
      {rows.length
        ? <ul className="m-0 list-none p-0">{rows.map((r) => removableRow(r, cats, setCats))}</ul>
        : <div className={FIELD_HINT}>None picked. Pick stats on the left.</div>}
    </section>
  );
}

/** A picked category's two lines: the short key in bold (with a dot when it wins the other way from usual) and its name. */
function SummaryName({ r }: { r: SummaryRow }) {
  return (
    <span className="min-w-0 flex-1 break-words text-[13px]">
      <ChangedDot on={r.changed} /><span className="font-bold">{r.short}</span>
      {r.name !== r.short && <span className="block text-[11px] text-muted-foreground">{r.name}</span>}
    </span>
  );
}
/** A picked category's row: divided from the one above, no box (W113); the column head draws the line over the first. */
const summaryRowCls = "flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border/70 py-2 first:border-t-0";
/** A picked category with its remove button (Your Categories, and a one-side picker's right-hand column). */
const removableRow = (r: SummaryRow, cats: string[], setCats: (v: string[]) => void) => (
  <li key={r.key} className={summaryRowCls}>
    <SummaryName r={r} />
    <button type="button" aria-label={`Remove ${r.short}`} onClick={() => setCats(cats.filter((c) => c !== r.key))} className="h-7 w-7 rounded text-[18px] leading-none text-muted-foreground hover:bg-muted">×</button>
  </li>
);

/** The picked categories in two columns, each under its column head with its count ("Hitting (5)"); `row` draws one. */
function SideColumns({ sum, row }: { sum: CategorySummary; row: (r: SummaryRow) => ReactNode }) {
  const column = (title: string, rows: SummaryRow[]) => (
    <div className="min-w-0">
      <ColumnHead>{title} ({rows.length})</ColumnHead>
      {rows.length ? <ul className="m-0 list-none p-0">{rows.map(row)}</ul> : <div className="py-2 text-[12px] text-muted-foreground">None picked.</div>}
    </div>
  );
  return <div className="grid gap-4 md:grid-cols-2">{column("Hitting", sum.hitting)}{column("Pitching", sum.pitching)}</div>;
}

/**
 * Your Categories: the picked categories by side, each removable, with a dot on one set to win the
 * other way from usual. Which side wins is set by CategoryDirections (Scoring's Advanced fold in the wizard, Which Way
 * Wins in League Settings).
 */
function CategorySummaryBox({ cats, setCats, customCats, lowerOverride, help }: {
  cats: string[]; setCats: (v: string[]) => void; customCats: CustomCat[]; lowerOverride: string[] | null; help?: SettingsHelpKey;
}) {
  const sum = useMemo(() => categorySummary(cats, customCats, lowerOverride), [cats, customCats, lowerOverride]);
  const row = (r: SummaryRow) => removableRow(r, cats, setCats);
  // A section under a rule inside the Customize panel, not a box in it (W113).
  return (
    <section className="border-t border-border pt-4">
      {/* Names the picked list, so it never reads as a second copy of the picker's side heads above it. */}
      <SubHead help={help}>{cats.length === 0 ? "Your Categories" : `Your ${cats.length} ${cats.length === 1 ? "Category" : "Categories"}`}</SubHead>
      {cats.length === 0
        ? <div className={FIELD_HINT}>Pick stats above. They show here.</div>
        : <SideColumns sum={sum} row={row} />}
    </section>
  );
}

/**
 * Which side wins each picked category (W111): every built-in gets a Higher Wins / Lower Wins switch; a built stat
 * wins the way Build a Stat set it. Rendered in the wizard's Scoring Advanced fold and League Settings' Which Way Wins.
 */
export function CategoryDirections({ cats, customCats, lowerOverride, setLowerOverride }: {
  cats: string[]; customCats: CustomCat[];
  lowerOverride: string[] | null; setLowerOverride: (v: string[] | null) => void;
}) {
  const sum = useMemo(() => categorySummary(cats, customCats, lowerOverride), [cats, customCats, lowerOverride]);
  const setLower = (key: string, lower: boolean) => setLowerOverride(lowerAfterSet(cats, customCats, lowerOverride, key, lower));
  const dirBtn = (on: boolean) => `px-2.5 py-1 text-[12px] font-semibold ${on ? "bg-foreground text-background" : "text-muted-foreground"}`;
  const row = (r: SummaryRow) => (
    <li key={r.key} className={summaryRowCls}>
      <SummaryName r={r} />
      {r.custom
        ? <span className="text-[12px] text-muted-foreground">{r.lower ? "Lower wins" : "Higher wins"}, set in Build a Stat</span>
        : <span className="inline-flex overflow-hidden rounded-md border border-border" role="group" aria-label={`Which Way Wins: ${r.short}`}>
            <button type="button" aria-pressed={!r.lower} onClick={() => setLower(r.key, false)} className={dirBtn(!r.lower)}>Higher Wins</button>
            <button type="button" aria-pressed={r.lower} onClick={() => setLower(r.key, true)} className={dirBtn(r.lower)}>Lower Wins</button>
          </span>}
    </li>
  );
  return (
    <div className="grid gap-2">
      <div className={FIELD_HINT}>
        Each category goes to the team with the higher number unless it is set to Lower Wins. ERA, WHIP and losses are Lower Wins as usual.
        {lowerOverride && <> <button type="button" className="font-semibold text-primary" onClick={() => setLowerOverride(null)}>Reset to Usual</button></>}
      </div>
      {cats.length === 0
        ? <div className="text-[12px] text-muted-foreground">No categories picked.</div>
        : <SideColumns sum={sum} row={row} />}
    </div>
  );
}

/**
 * A points box that keeps the typed text while it is on its way to a number, so a
 * commissioner can type "-" first for negative points. A number that parses commits
 * as it is typed; leaving the box with anything else puts the last number back.
 */
export function PointsInput({ value, onCommit, className, ariaLabel, readOnly }: { value: number; onCommit: (n: number) => void; className?: string; ariaLabel?: string; readOnly?: boolean }) {
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  // Follow outside changes (a reset or a reload) while the box is not being typed in.
  useEffect(() => { if (!focused.current) setText(String(value)); }, [value]);
  return (
    <input type="text" inputMode="text" autoComplete="off" aria-label={ariaLabel} readOnly={readOnly} value={text} className={className}
      onFocus={() => { focused.current = true; }}
      onChange={(e) => {
        const t = e.target.value;
        if (!isPartialPoints(t)) return;
        setText(t);
        const n = parsePoints(t);
        if (n != null && n !== value) onCommit(n);
      }}
      onBlur={() => {
        focused.current = false;
        const n = parsePoints(text);
        if (n == null) setText(String(value));
        else { setText(String(n)); if (n !== value) onCommit(n); }
      }} />
  );
}

export function WeightsEditor({ base, weights, setWeights, customCats, season }: { base: readonly string[]; weights: Record<string, number>; setWeights: (v: Record<string, number>) => void; customCats: CustomCat[]; season: number | null | undefined }) {
  const ctx = useCtx(customCats, null);
  const keys = useMemo(() => Object.keys(weights), [weights]);
  // Once the list is full, a stat not on it cannot take points until one comes off (the CategoryPicker's full state).
  const full = weightsFull(weights);
  const cell = (st: PickerStat) => {
    const k = st.key;
    return (
      <label key={k} className={`flex min-h-9 items-center gap-1.5 rounded-md border border-border px-2 py-1 text-[12px] ${st.custom ? "border-dashed" : ""}`} title={ctx.custom.get(k)?.def.formula}>
        <span className="min-w-0 flex-1"><StatName stat={st} /></span>
        <PointsInput value={weights[k] ?? 0} ariaLabel={`Points for ${st.name}`} readOnly={full && !(k in weights)} onCommit={(n) => setWeights({ ...weights, [k]: n })} className={`${smallInputCls} h-7 w-14 shrink-0 text-right tabular-nums read-only:opacity-50`} />
        {k in weights && !base.includes(k) && <button type="button" aria-label={`Remove ${statShort(k, ctx)}`} className="px-1 text-muted-foreground" onClick={() => { const w = { ...weights }; delete w[k]; setWeights(w); }}>×</button>}
      </label>
    );
  };
  return <StatBrowser season={season} standard={base} picked={keys} customCats={customCats} components cell={cell} grid={POINTS_GRID} status={weightsStatusLine(weights)} />;
}
