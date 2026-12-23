import { VALUE_VIEW_COPY, VALUE_VIEWS, type ValueView } from "@shared/baseball/valueViews";
import { CardInfo } from "./cardControls";

/**
 * The (i) beside a Gross, Net or Rate figure: hover or tap for what the three reads of a season's
 * dollars mean, in the words of shared/baseball/valueViews.ts. `views` narrows it to the reads the spot shows.
 */
export function ValueViewInfo({ views = VALUE_VIEWS, testId = "info-value-views", className }: { views?: readonly ValueView[]; testId?: string; className?: string }) {
  const label = views.length === 1 ? `What ${VALUE_VIEW_COPY[views[0]].label} Means` : `What ${views.map((v) => VALUE_VIEW_COPY[v].label).join(", ").replace(/, ([^,]*)$/, " and $1")} Mean`;
  return (
    <CardInfo label={label} testId={testId} className={className}>
      <dl className="flex flex-col gap-2">
        {views.map((v) => (
          <div key={v}>
            <dt className="font-semibold">{VALUE_VIEW_COPY[v].label}</dt>
            <dd className="text-muted-foreground">{VALUE_VIEW_COPY[v].note}</dd>
          </div>
        ))}
      </dl>
    </CardInfo>
  );
}
