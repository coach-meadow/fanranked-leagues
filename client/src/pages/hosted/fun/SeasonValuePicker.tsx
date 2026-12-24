import { useCallback, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { cn } from "@/lib/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { DEFAULT_VALUE_VIEW, VALUE_VIEWS, VALUE_VIEW_COPY, type ValueView } from "@shared/baseball/valueViews";

/**
 * Which read of a season the off-season Team tab's Rank and $ columns show: Gross, Rate or Net. Kept per league in this browser; a
 * blocked or empty store reads Gross.
 */
const KEY = (leagueId: string, page: "team" | "players") => `fr_${page}_value_view:${leagueId}`;

/** The read in view, kept per league and per page (the Team tab and the Players tab each remember their own). */
export function useSeasonValueView(leagueId: string, page: "team" | "players" = "team"): [ValueView, (v: ValueView) => void] {
  const [view, setView] = useState<ValueView>(() => {
    try {
      const saved = localStorage.getItem(KEY(leagueId, page));
      return (VALUE_VIEWS as readonly string[]).includes(saved ?? "") ? (saved as ValueView) : DEFAULT_VALUE_VIEW;
    } catch { return DEFAULT_VALUE_VIEW; }
  });
  const set = useCallback((v: ValueView) => {
    setView(v);
    try { localStorage.setItem(KEY(leagueId, page), v); } catch { /* the choice still holds for this visit */ }
  }, [leagueId, page]);
  return [view, set];
}

/**
 * The read's name and a small caret in green Bebas, and a white card of the three reads in navy Bebas, the picked one
 * green with a check. The
 * notes stay in the Rank and $ column tips.
 */
export function SeasonValuePicker({ view, onChange, className }: { view: ValueView; onChange: (v: ValueView) => void; className?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Value read: ${VALUE_VIEW_COPY[view].label}`}
        data-testid="season-value-view"
        className={cn(
          "inline-flex items-center gap-[3px] rounded-sm border-0 bg-transparent px-1 pt-px font-display text-[15px] font-normal leading-none tracking-[0.04em] text-primary",
          "hover:text-primary/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
          className,
        )}
      >
        {VALUE_VIEW_COPY[view].label}
        <ChevronDown aria-hidden strokeWidth={2.75} className="-mt-0.5 h-2.5 w-2.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" sideOffset={6} className="w-[132px] min-w-0 rounded-xl border-border bg-background p-1 text-secondary shadow-[0_12px_32px_rgba(15,23,42,0.16)] dark:text-foreground">
        <DropdownMenuPrimitive.RadioGroup value={view} onValueChange={(v) => onChange(v as ValueView)}>
          {VALUE_VIEWS.map((v) => (
            <DropdownMenuPrimitive.RadioItem
              key={v}
              value={v}
              className="flex h-9 cursor-pointer select-none items-center justify-between rounded-[9px] px-2.5 pt-0.5 font-display text-[20px] leading-none tracking-[0.02em] outline-none data-[highlighted]:bg-muted data-[state=checked]:bg-primary/[0.08] data-[state=checked]:text-primary"
            >
              {VALUE_VIEW_COPY[v].label}
              <DropdownMenuPrimitive.ItemIndicator><Check aria-hidden strokeWidth={2.5} className="-mt-0.5 h-3.5 w-3.5 text-primary" /></DropdownMenuPrimitive.ItemIndicator>
            </DropdownMenuPrimitive.RadioItem>
          ))}
        </DropdownMenuPrimitive.RadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The same choice as a labeled select, in the desktop Team card's head ("Earned" Gross, Rate, Net). It keeps its own light fill, so it reads on a navy head and on a plain one. */
export function ValueReadSelect({ view, onChange }: { view: ValueView; onChange: (v: ValueView) => void }) {
  return (
    <label className="inline-flex items-center gap-2 text-[12px] font-semibold">Earned
      <select value={view} onChange={(e) => onChange(e.target.value as ValueView)} data-testid="season-value-select" className="h-8 rounded-md border border-border bg-background px-2 text-[12px] font-semibold text-foreground">
        {VALUE_VIEWS.map((v) => <option key={v} value={v}>{VALUE_VIEW_COPY[v].label}</option>)}
      </select>
    </label>
  );
}
