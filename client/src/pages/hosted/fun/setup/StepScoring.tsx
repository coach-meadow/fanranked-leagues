/** The Scoring step's editors: the category picker (each category row opens it on its own side),which way each category wins, the points table and the stats the commissioner builds. */
import { ALL_CATEGORIES } from "@shared/hosted/setup";
import { DEFAULT_POINTS_WEIGHTS, isPointsFormat, type CustomCat } from "@shared/hosted/scoringFormats";
import { afterCustomCatsEdit, categoriesFull } from "@shared/hosted/statPicker";
import { CategoryDirections, CategoryPicker, WeightsEditor, type CategorySide } from "../ScoringCategoriesEditor";
import { YourStats } from "../StatBuilder";
import { pointsBaseFor, type WizardState } from "./wizardState";
import type { StepPart } from "./stepParts";

const NO_CUSTOM: CustomCat[] = [];
const cats = (s: WizardState) => s.scoring.categories ?? [];
const built = (s: WizardState) => s.scoring.customCats ?? NO_CUSTOM;
/** The side a category row opens: its key (setupRows.ts catsHit, catsPit). Any other row opens both sides. */
export const sideOfRow = (key: string): CategorySide | undefined => (key === "catsHit" ? "hitting" : key === "catsPit" ? "pitching" : undefined);

export const scoringStep: StepPart<"scoring"> = {
  editors: {
    // Hitting Categories opens the hitting side only, Pitching Categories the pitching side.
    categories: ({ s, set, row }) => (
      <CategoryPicker standard={ALL_CATEGORIES} season={s.seasonYear} cats={cats(s)} customCats={built(s)} lowerOverride={s.scoring.lowerIsBetter ?? null} help="categories" side={sideOfRow(row.key)}
        setCats={(categories, lowerIsBetter) => set({ scoring: { ...s.scoring, categories, ...(lowerIsBetter ? { lowerIsBetter } : {}) } })} />
    ),
    directions: ({ s, set }) => (
      <CategoryDirections cats={cats(s)} customCats={built(s)} lowerOverride={s.scoring.lowerIsBetter ?? null}
        setLowerOverride={(v) => { const { lowerIsBetter: _drop, ...rest } = s.scoring; set({ scoring: v ? { ...rest, lowerIsBetter: v } : rest }); }} />
    ),
    points: ({ s, set }) => <WeightsEditor base={pointsBaseFor(s)} season={s.seasonYear} weights={s.scoring.weights ?? DEFAULT_POINTS_WEIGHTS} setWeights={(w) => set({ scoring: { ...s.scoring, weights: w } })} customCats={built(s)} />,
    builtStats: ({ s, set }) => {
      const points = isPointsFormat(s.scoring.format);
      // A removed built stat leaves the categories and the points too; a new one is picked (or scores a point) right away.
      // One patch for both, so an add never reads a stale scoring section.
      const setCustomCats = (next: CustomCat[]) => set({ scoring: { ...s.scoring, customCats: next, ...afterCustomCatsEdit(points, built(s), next, cats(s), s.scoring.weights ?? DEFAULT_POINTS_WEIGHTS) } });
      return <YourStats customCats={built(s)} season={s.seasonYear} setCustomCats={setCustomCats} full={!points && categoriesFull(cats(s))} points={points} heading={false} />;
    },
  },
};
