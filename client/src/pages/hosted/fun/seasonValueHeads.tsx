/**
 * Offseason Mode's three value columns (Rank, Overall, $): what each head says, the Earned or Projected label over them
 * and the Gross, Rate or Net picker beside it. Both desktop roster tables read it (DayTable, RosterTable).
 */
import type { ReactNode } from "react";
import { VALUE_VIEW_COPY, type ValueView } from "@shared/baseball/valueViews";
import { SeasonValuePicker } from "./SeasonValuePicker";

export interface SeasonValueHeads { read: ValueView; label: string; picker: ReactNode; cols: { label: string; title: string }[] }

export function seasonValueHeads({ pitcher, seasonValue, valueView, onValueView }: { pitcher: boolean; seasonValue: { kind: "earned" | "projected"; season: number | null } | null; valueView: ValueView; onValueView?: (v: ValueView) => void }): SeasonValueHeads {
  const side = pitcher ? "pitchers" : "hitters";
  const valueYear = seasonValue?.season ?? null;
  // The period's label over the stats already names the year, so this one says Earned or Projected,
  // with the Gross, Rate or Net picker beside it on the same line.
  const valueLabel = !seasonValue ? "" : seasonValue.kind === "projected" ? "Projected" : "Earned";
  // An earned season reads Gross, Rate or Net as picked; a projected one is Gross only.
  const read: ValueView = seasonValue?.kind === "earned" ? valueView : "gross";
  const picker = seasonValue?.kind === "earned" && seasonValue.season != null && onValueView ? <SeasonValuePicker view={read} onChange={onValueView} className="h-[18px] pt-0 leading-[18px]" /> : null;
  const readWord = read === "gross" ? "" : ` (${VALUE_VIEW_COPY[read].label}: ${VALUE_VIEW_COPY[read].note.toLowerCase()})`;
  const rankTitle = seasonValue?.kind === "projected" ? `Rank among ${side} by Frank's ${valueYear ?? "next season"} projection, priced in this league's dollars` : `Rank among ${side} by ${valueYear ?? "last season's"} dollars earned in this league${readWord}`;
  const overallTitle = seasonValue?.kind === "projected" ? `Rank among hitters and pitchers together by Frank's ${valueYear ?? "next season"} projection` : `Rank among hitters and pitchers together by ${valueYear ?? "last season's"} dollars earned${readWord}`;
  const dollarTitle = seasonValue?.kind === "projected" ? `Frank's ${valueYear ?? "next season"} dollars in this league` : `Dollars earned in this league in ${valueYear ?? "last season"}${readWord}`;
  return { read, label: valueLabel, picker, cols: [{ label: "Rank", title: rankTitle }, { label: "Overall", title: overallTitle }, { label: "$", title: dollarTitle }] };
}
