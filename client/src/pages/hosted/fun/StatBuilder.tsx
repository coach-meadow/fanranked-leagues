/**
 * Build a Stat: the one stat builder, in the setup wizard and
 * in League Settings. Four short steps (Side, Recipe, Name It, Check) write a
 * plain formula into settings.scoring.customCats, so the scoring engine never
 * changes. Every rule (recipe to formula, the built-in twin check, the sample
 * week, the short name) is in shared/hosted/statRecipe.ts; this only renders.
 *
 * YourStats is the section under the stat picker: the league's built stats with
 * Edit and Remove, and the + Build a Stat button that opens the sheet.
 */
import { useId, useMemo, useState } from "react";
import { MAX_CATEGORIES, type CustomCat } from "@shared/hosted/scoringFormats";
import {
  RECIPE_TEMPLATES, blankRecipe, builtinTwin, formulaRecipe, recipeFormula, recipeStats, recipeWords, sampleCheck, statProblem, suggestStatKey, cleanStatKey,
  type Recipe, type RecipeShape, type RecipeTerm, type TermValue,
} from "@shared/hosted/statRecipe";
import { STAT_BY_KEY } from "@shared/hosted/statCatalog";
import { Sheet, Field, Select, inputCls, smallInputCls } from "./Sheet";
import { SmallButton, Segmented } from "./AppShell";
import { PickCard } from "./PickCard";
import { PointsInput } from "./ScoringCategoriesEditor";
import { FIELD_HINT, FIELD_LABEL } from "./settingsRows";
import { SubHead } from "./SettingsGroups";

const STEPS = ["Side", "Recipe", "Name It", "Check"] as const;
/** Each step's question, the help under its head; the head is the step's name in the strip. */
const STEP_HINTS: readonly string[] = [
  "Is this a hitting stat or a pitching stat? It decides which players earn it and which column it shows in. Two-way players count on both sides, the same as built-in stats.",
  "Start from one of these, or build your own.",
  "Name it and say which way wins.",
  "Check it on a sample week: a team's week from the fixed sample line, 7 starts, 18 appearances and 60 innings for pitchers; 250 plate appearances for hitters.",
];
const SHAPES: { key: RecipeShape; label: string }[] = [{ key: "sum", label: "Add and Subtract" }, { key: "divide", label: "Divide" }, { key: "type", label: "Type It" }];
const sideName = (pitcher: boolean) => (pitcher ? "Pitching" : "Hitting");
const statName = (key: string) => STAT_BY_KEY.get(key)?.name ?? key;
const fmt = (v: number | null, precision: number) => (v == null ? "No value (a divisor is zero)" : v.toFixed(precision));

interface Draft { pitcher: boolean; recipe: Recipe; template: string | null; label: string; key: string; keyTouched: boolean; lower: boolean; precision: number }

function draftFor(editing: CustomCat | null): Draft {
  if (!editing) return { pitcher: true, recipe: blankRecipe(true), template: null, label: "", key: "", keyTouched: false, lower: false, precision: 0 };
  const pitcher = editing.pitcher === true;
  return { pitcher, recipe: formulaRecipe(editing.formula, pitcher), template: null, label: editing.label, key: editing.key, keyTouched: true, lower: editing.lowerIsBetter === true, precision: editing.precision ?? 2 };
}

export function StatBuilder({ season, customCats, editing, onSave, onClose, full = false }: {
  season: number | null | undefined; customCats: CustomCat[]; editing: CustomCat | null;
  onSave: (cat: CustomCat) => void; onClose: () => void;
  /** The league already scores the most categories it can (categoriesFull), so a new stat is saved but not picked (W009). */
  full?: boolean;
}) {
  const [d, setD] = useState<Draft>(() => draftFor(editing));
  const [step, setStep] = useState(editing ? 1 : 0);
  const headId = useId();
  const wayId = useId();
  const patch = (p: Partial<Draft>) => setD((prev) => ({ ...prev, ...p }));
  const others = useMemo(() => customCats.filter((c) => c.key !== editing?.key), [customCats, editing]);
  const stats = useMemo(() => recipeStats(d.pitcher, season), [d.pitcher, season]);
  const check = sampleCheck(d.recipe);
  const twin = builtinTwin(d.recipe);
  const key = d.keyTouched ? d.key : suggestStatKey(d.label, others.map((c) => c.key));
  const cat: CustomCat = { key, label: d.label.trim(), formula: check.formula, lowerIsBetter: d.lower, pitcher: d.pitcher, precision: d.precision };
  const problem = check.ok ? statProblem(cat, others, !!editing) : check.error;
  // How far the strip lets you jump: the recipe must check before naming, and the name before the check step.
  const reach = !check.ok ? 1 : !d.label.trim() || problem ? 2 : 3;

  const setSide = (pitcher: boolean) => { if (pitcher !== d.pitcher) patch({ pitcher, recipe: blankRecipe(pitcher), template: null }); };
  const setShape = (shape: RecipeShape) => {
    const r = d.recipe;
    if (shape === "type") { patch({ recipe: { ...r, shape, text: r.shape === "type" ? r.text : recipeFormula(r) } }); return; }
    // From Type It, a typed formula that is already this shape fills the rows.
    const parsed = r.shape === "type" && r.text.trim() ? formulaRecipe(r.text, d.pitcher) : null;
    patch({ recipe: parsed && parsed.shape === shape ? parsed : { ...r, shape } });
  };
  const applyTemplate = (label: string) => {
    const t = RECIPE_TEMPLATES.find((x) => x.label === label && x.pitcher === d.pitcher);
    if (!t) return;
    const wasTemplateName = !d.label.trim() || RECIPE_TEMPLATES.some((x) => x.name === d.label);
    patch({ recipe: { ...t.recipe, top: t.recipe.top.map((x) => ({ ...x })), bottom: t.recipe.bottom.map((x) => ({ ...x })) }, template: label, lower: t.lowerIsBetter === true, precision: t.precision, ...(wasTemplateName && !editing ? { label: t.name, keyTouched: false } : {}) });
  };
  const setTerms = (part: "top" | "bottom", terms: RecipeTerm[]) => patch({ recipe: { ...d.recipe, [part]: terms }, template: null });
  const save = () => { if (!problem) { onSave(cat); onClose(); } };

  // ── Render helpers (called as functions so nothing remounts) ──
  /** A recipe row's name for a screen reader (W132): "Stat 2", or "Top stat 1" and "Bottom stat 1" in a rate. */
  const termName = (part: "top" | "bottom", i: number) => (d.recipe.shape === "divide" ? `${part === "top" ? "Top" : "Bottom"} stat ${i + 1}` : `Stat ${i + 1}`);
  const rows = (part: "top" | "bottom") => {
    const terms = d.recipe[part];
    const set = (i: number, p: Partial<RecipeTerm>) => setTerms(part, terms.map((t, j) => (j === i ? { ...t, ...p } : t)));
    return (
      <div className="grid gap-1.5">
        {terms.map((t, i) => (
          <div key={i} className="grid grid-cols-[auto_56px_minmax(0,1fr)_auto] items-center gap-1.5">
            <div className="flex overflow-hidden rounded-md border border-border" role="group" aria-label={`Add or subtract ${termName(part, i).toLowerCase()}`}>
              {([1, -1] as const).map((sg) => <button key={sg} type="button" aria-pressed={t.sign === sg} aria-label={sg > 0 ? "Add" : "Subtract"} onClick={() => set(i, { sign: sg })} className={`h-9 w-8 text-[16px] font-bold ${t.sign === sg ? "bg-secondary text-secondary-foreground" : "text-muted-foreground"}`}>{sg > 0 ? "+" : "−"}</button>)}
            </div>
            <PointsInput value={t.coef} ariaLabel={`Multiplier for ${termName(part, i).toLowerCase()}`} onCommit={(n) => set(i, { coef: n })} className={`${smallInputCls} h-9 w-full text-right tabular-nums`} />
            <Select aria-label={termName(part, i)} value={t.key} onChange={(v) => set(i, { key: v })} className="h-9 min-w-0">
              {!stats.some((g) => g.stats.some((s) => s.key === t.key)) && <option value={t.key}>{statName(t.key)}</option>}
              {stats.map((g) => <optgroup key={g.group} label={g.group}>{g.stats.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}</optgroup>)}
            </Select>
            <button type="button" aria-label={`Remove ${termName(part, i).toLowerCase()}`} disabled={terms.length < 2} onClick={() => setTerms(part, terms.filter((_, j) => j !== i))} className="h-9 w-8 text-[18px] text-muted-foreground disabled:opacity-30">×</button>
          </div>
        ))}
        <button type="button" onClick={() => setTerms(part, [...terms, { sign: 1, coef: 1, key: stats[0]?.stats[0]?.key ?? (d.pitcher ? "W" : "R") }])} className="justify-self-start rounded-md border border-dashed border-border px-3 py-1.5 text-[12px] font-semibold text-primary">+ Add a Stat</button>
      </div>
    );
  };
  const readout = () => (
    <div className="grid gap-1 rounded-md border border-border bg-muted/40 px-3 py-2.5">
      <div className="break-words text-[14px] font-bold">{recipeWords(d.recipe)}</div>
      <div className="break-all text-[12px] text-muted-foreground">{check.formula || "No formula yet"}</div>
      {check.ok
        ? <div className="text-[12px] text-muted-foreground">Sample week: <span className="font-semibold tabular-nums text-foreground">{fmt(check.value, d.precision)}</span></div>
        : <div className="text-[12px] font-semibold text-destructive">{check.error}</div>}
    </div>
  );
  const twinNote = () => twin && (
    <div className="rounded-md bg-amber-50 px-3 py-2 text-[12px] text-foreground dark:bg-amber-950/40">
      <span className="font-bold text-amber-700 dark:text-amber-300">Already a built-in stat.</span> {twin.name} is in the {sideName(twin.pitcher)} list. You can pick it there, or keep going to make your own copy.
    </div>
  );
  const calcRow = (tv: TermValue, i: number) => (
    <div key={i} className="flex justify-between gap-3 border-b border-border py-1 text-[13px]">
      <span className="min-w-0 break-words">{tv.term.sign < 0 ? "−" : "+"} {tv.term.coef === 1 ? "" : `${tv.term.coef} × `}{statName(tv.term.key)} ({fmt(tv.stat, Number.isInteger(tv.stat) ? 0 : 1)})</span>
      <span className="shrink-0 tabular-nums">{fmt(tv.value, d.precision)}</span>
    </div>
  );

  const body = () => {
    if (step === 0) return (
      <div className="grid gap-3">
        <div role="radiogroup" aria-labelledby={headId} className="grid gap-2.5 sm:grid-cols-2">
          <PickCard on={!d.pitcher} title="Hitting" desc="Built from batting, baserunning and fielding stats." onClick={() => setSide(false)} />
          <PickCard on={d.pitcher} title="Pitching" desc="Built from pitching stats: wins, saves, strikeouts, runs allowed." onClick={() => setSide(true)} />
        </div>
      </div>
    );
    if (step === 1) return (
      <div className="grid gap-3">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2">
          {RECIPE_TEMPLATES.filter((t) => t.pitcher === d.pitcher).map((t) => (
            <button key={t.label} type="button" aria-pressed={d.template === t.label} onClick={() => applyTemplate(t.label)} className={`grid gap-0.5 rounded-md border px-2.5 py-2 text-left ${d.template === t.label ? "border-primary bg-primary/10" : "border-border"}`}>
              <span className="text-[13px] font-bold">{t.label}</span>
              <span className="break-words text-[12px] text-muted-foreground">{recipeFormula(t.recipe)}{t.lowerIsBetter ? ", lower wins" : ""}</span>
            </button>
          ))}
        </div>
        <Segmented items={SHAPES} value={d.recipe.shape} onChange={setShape} />
        {d.recipe.shape === "sum" && <><div className="text-[12px] text-muted-foreground">A running total. Use the number box to weight a stat, like 0.5 for half a hold.</div>{rows("top")}</>}
        {d.recipe.shape === "divide" && (
          <>
            <div className="text-[12px] text-muted-foreground">A rate: one total divided by another, figured from the week&apos;s summed stats.</div>
            <div className="grid gap-2 rounded-md border border-border p-2.5">
              <div className="text-[12px] font-bold text-muted-foreground">Top</div>{rows("top")}
              <div className="h-0.5 bg-foreground" />
              <div className="text-[12px] font-bold text-muted-foreground">Bottom</div>{rows("bottom")}
            </div>
          </>
        )}
        {d.recipe.shape === "type" && (
          <Field label="Formula" hint={`Stat keys with + - * / and parentheses, for example (H + BB) / PA or K_P - BB_P. Rates are computed from the week's summed stats. ${sideName(d.pitcher)} keys: ${stats.flatMap((g) => g.stats.map((s) => s.key)).join(", ")}.`}>
            <input className={inputCls} value={d.recipe.text} maxLength={200} placeholder={d.pitcher ? "(K_P - BB_P) / TBF" : "(H + BB) / PA"} onChange={(e) => patch({ recipe: { ...d.recipe, text: e.target.value }, template: null })} />
          </Field>
        )}
        {readout()}
        {twinNote()}
      </div>
    );
    if (step === 2) return (
      <div className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name"><input className={inputCls} value={d.label} maxLength={40} placeholder="Wins Plus Quality Starts" onChange={(e) => patch({ label: e.target.value })} /></Field>
          <Field label="Short Name" hint={editing ? "Set when the stat was made. Tables and settings use it." : "For table headers. Up to 4 characters. Plus signs are fine, like W+QS."}>
            <input className={inputCls} value={key} maxLength={4} disabled={!!editing} onChange={(e) => patch({ keyTouched: true, key: cleanStatKey(e.target.value) })} />
          </Field>
        </div>
        <div>
          <div id={wayId} className={`mb-1.5 ${FIELD_LABEL}`}>Which Way Wins</div>
          <div role="radiogroup" aria-labelledby={wayId} className="grid gap-2.5 sm:grid-cols-2">
            <PickCard on={!d.lower} title="Higher Wins" desc="Like home runs or saves." onClick={() => patch({ lower: false })} />
            <PickCard on={d.lower} title="Lower Wins" desc="Like ERA or walks allowed." onClick={() => patch({ lower: true })} />
          </div>
        </div>
        <Field label="Decimals" className="max-w-[220px]"><Select value={String(d.precision)} onChange={(v) => patch({ precision: Number(v) })}>{[0, 1, 2, 3, 4].map((n) => <option key={n} value={String(n)}>{n}</option>)}</Select></Field>
        {d.label.trim() && problem && <div className="text-[12px] text-destructive">{problem}</div>}
      </div>
    );
    return (
      <div className="grid gap-3">
        {check.ok && (
          <div className="grid gap-0.5">
            {d.recipe.shape === "divide" && <div className="text-[12px] font-bold text-muted-foreground">Top</div>}
            {check.top.map(calcRow)}
            {d.recipe.shape === "divide" && <>
              <div className="flex justify-between gap-3 py-1 text-[13px] font-semibold"><span>Top Total</span><span className="tabular-nums">{fmt(check.topTotal, d.precision)}</span></div>
              <div className="mt-1 text-[12px] font-bold text-muted-foreground">Bottom</div>
              {check.bottom.map(calcRow)}
              <div className="flex justify-between gap-3 py-1 text-[13px] font-semibold"><span>Bottom Total</span><span className="tabular-nums">{fmt(check.bottomTotal, d.precision)}</span></div>
            </>}
            <div className="flex justify-between gap-3 pt-1.5 text-[16px] font-extrabold"><span className="min-w-0 break-words">{d.label.trim() || "Your stat"} ({key})</span><span className="shrink-0 tabular-nums">{fmt(check.value, d.precision)}</span></div>
          </div>
        )}
        <div className="grid gap-1 rounded-md border border-border bg-muted/40 px-3 py-2.5">
          <div className="break-words text-[14px] font-bold">{recipeWords(d.recipe)}</div>
          <div className="break-all text-[12px] text-muted-foreground">{check.formula}</div>
          <div className="text-[12px] text-muted-foreground">{sideName(d.pitcher)}, {d.lower ? "lower wins" : "higher wins"}, {d.precision} decimal{d.precision === 1 ? "" : "s"}. Scores every week from here on, built from stats the league already keeps.</div>
        </div>
        {problem && <div className="text-[12px] text-destructive">{problem}</div>}
      </div>
    );
  };

  return (
    <Sheet title={editing ? "Edit a Stat" : "Build a Stat"} onClose={onClose} wide tall>
      <div className="grid gap-4">
        <ol className="flex flex-wrap gap-1.5 border-b border-border pb-3">
          {STEPS.map((label, i) => (
            <li key={label}>
              <button type="button" aria-current={i === step ? "step" : undefined} disabled={i > reach} onClick={() => setStep(i)} className={`flex items-center gap-1.5 rounded-full py-1 pl-1 pr-2.5 text-[12px] font-semibold disabled:opacity-50 ${i === step ? "bg-primary/10 text-foreground" : "text-muted-foreground"}`}>
                <span className={`flex h-5 w-5 items-center justify-center rounded-full border text-[11px] ${i < step ? "border-primary bg-primary text-primary-foreground" : i === step ? "border-primary text-primary" : "border-border"}`}>{i < step ? "✓" : i + 1}</span>{label}
              </button>
            </li>
          ))}
        </ol>
        {/* Said before any work: at the category limit, Add to league saves the stat without picking it (W009). */}
        {full && !editing && <div className={FIELD_HINT}>This league already scores {MAX_CATEGORIES} categories, the most it can. Adding saves the stat; pick it after you drop a category.</div>}
        <div className="grid gap-3">
          <SubHead id={headId} hint={STEP_HINTS[step]}>{STEPS[step]}</SubHead>
          {body()}
        </div>
        {/* The panel's pb-5 shrinks the sticky edge, so bottom-0 would pin the bar 20px up over the step's last row. */}
        <div className="sticky -bottom-5 -mx-5 -mb-5 flex flex-wrap justify-between gap-2 border-t border-border bg-background px-5 py-3">
          <SmallButton variant="outline" onClick={() => (step === 0 ? onClose() : setStep(step - 1))}>{step === 0 ? "Cancel" : "Back"}</SmallButton>
          {step < 3
            ? <SmallButton onClick={() => setStep(step + 1)} disabled={step + 1 > reach}>Next</SmallButton>
            : <SmallButton onClick={save} disabled={!!problem}>{editing ? "Save Stat" : "Add to League"}</SmallButton>}
        </div>
      </div>
    </Sheet>
  );
}

/** The Your Stats line (W071): a points league's built stats score points, a category league's are categories. */
export const yourStatsLine = (points: boolean) => points
  ? "Stats you build from the ones above. They score points like any other stat."
  : "Stats you build from the ones above. They score like any other category.";

/** The league's built stats with Edit and Remove, and the + Build a Stat button. */
export function YourStats({ customCats, setCustomCats, season, onAdded, heading = true, full = false, points = false }: {
  customCats: CustomCat[]; setCustomCats: (v: CustomCat[]) => void; season: number | null | undefined; onAdded?: (key: string) => void;
  /** False where the page's section head already says Your Stats (League Settings). */
  heading?: boolean;
  /** The league is at its category limit; Build a Stat says so (StatBuilder's `full`). */
  full?: boolean;
  /** A points league (W071): the line says built stats score points. */
  points?: boolean;
}) {
  // null: closed; "new": a fresh stat; otherwise the key being edited.
  const [open, setOpen] = useState<string | null>(null);
  const editing = open && open !== "new" ? customCats.find((c) => c.key === open) ?? null : null;
  const save = (cat: CustomCat) => {
    if (editing) setCustomCats(customCats.map((c) => (c.key === editing.key ? cat : c)));
    else { setCustomCats([...customCats, cat]); onAdded?.(cat.key); }
  };
  const build = <SmallButton onClick={() => setOpen("new")}>+ Build a Stat</SmallButton>;
  // A section under a rule, its stats divided rows (W113): no tinted box, and no box per stat.
  return (
    <section className={`grid gap-2 ${heading ? "border-t border-border pt-4" : ""}`}>
      {heading
        ? <SubHead className="min-w-0" hint={yourStatsLine(points)} help="customCategories" right={build}>Your Stats</SubHead>
        : <div className="flex justify-end">{build}</div>}
      {customCats.map((c) => (
        <div key={c.key} className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 py-2 text-[13px]">
          <div className="min-w-0"><span className="font-semibold">{c.label}</span> <span className="text-muted-foreground">({c.key}, {sideName(c.pitcher === true)}{c.lowerIsBetter ? ", lower wins" : ""})</span><div className="break-all text-[12px] text-muted-foreground">{c.formula}</div></div>
          <div className="flex gap-1.5">
            <SmallButton variant="outline" size="xs" onClick={() => setOpen(c.key)}>Edit</SmallButton>
            <SmallButton variant="ghost" size="xs" onClick={() => setCustomCats(customCats.filter((x) => x.key !== c.key))}>Remove</SmallButton>
          </div>
        </div>
      ))}
      {customCats.length === 0 && <div className="text-[12px] text-muted-foreground">None yet. Try + Build a Stat, then pick Wins + Quality Starts.</div>}
      {open && <StatBuilder key={open} season={season} customCats={customCats} editing={editing} onSave={save} onClose={() => setOpen(null)} full={full} />}
    </section>
  );
}
