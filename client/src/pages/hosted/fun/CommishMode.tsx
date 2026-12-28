/**
 * Commissioner Mode's switch and red bar, and the state the pages under it read: whether it is
 * on, which teams are the commissioner's own, and the draft pick changes not saved yet. The words and where it shows are
 * shared/hosted/commishMode.ts. Off by default; nothing is remembered between visits.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { COMMISH_MODE, commishModeLine, commishModeShown, type CommishModePlace, type CommishModeTeam } from "@shared/hosted/commishMode";
import type { PickOwnerChange } from "@shared/hosted/pickOwners";

export interface CommishModeState {
  /** The viewer runs this league. */
  commish: boolean;
  on: boolean;
  setOn: (on: boolean) => void;
  /** A team the viewer manages: its lineup is theirs to set with the switch off. */
  mine: (franchiseId: string | null | undefined) => boolean;
  /** The draft pick owners changed and not saved, kept while the commissioner looks at another tab. */
  picks: readonly PickOwnerChange[];
  setPicks: (c: PickOwnerChange[]) => void;
}

const OFF: CommishModeState = { commish: false, on: false, setOn: () => {}, mine: () => true, picks: [], setPicks: () => {} };
const Ctx = createContext<CommishModeState>(OFF);
export const useCommishMode = () => useContext(Ctx);
export const CommishModeProvider = ({ value, children }: { value: CommishModeState; children: ReactNode }) => <Ctx.Provider value={value}>{children}</Ctx.Provider>;

/** `held`: Set a Team's Lineup is open from Commissioner Tools, which is the mode on with a bar of its own. */
export function useCommishModeState(meta: { isCommissioner?: boolean; myFranchiseId?: string | null; myFranchiseIds?: string[] }, held: boolean): CommishModeState {
  const commish = !!meta.isCommissioner;
  const [toggled, setToggled] = useState(false);
  const [picks, setPicks] = useState<PickOwnerChange[]>([]);
  const ids = [meta.myFranchiseId, ...(meta.myFranchiseIds ?? [])].filter(Boolean).join(",");
  return useMemo(() => {
    const own = new Set(ids.split(","));
    return {
      commish, on: commish && (toggled || held),
      // Turning it off drops the pick changes that were not saved.
      setOn: (on: boolean) => { setToggled(on); if (!on) setPicks([]); },
      mine: (id: string | null | undefined) => !id || own.has(id),
      picks, setPicks,
    };
  }, [commish, toggled, held, ids, picks]);
}

/** The strip: white with the switch off, red across the page and held at the top with it on. */
export function CommishModeStrip({ mode, place, team, compact }: { mode: CommishModeState; place: CommishModePlace; team: CommishModeTeam | null; compact: boolean }) {
  const { on } = mode;
  const bar = useRef<HTMLDivElement>(null);
  const line = commishModeLine(on, place, team);
  const shown = mode.commish && commishModeShown(on, place);
  // The phone roster's own sticky heads stop under the bar (PhoneRoster.tsx).
  useEffect(() => {
    if (!compact || !on || !shown || !bar.current) return;
    const root = document.documentElement;
    root.style.setProperty("--fr-commish-bar-h", `${bar.current.offsetHeight}px`);
    return () => { root.style.removeProperty("--fr-commish-bar-h"); };
  }, [compact, on, shown, line]);
  if (!shown) return null;
  return (
    <div ref={bar} data-testid="commish-mode" data-on={on ? "" : undefined}
      className={`border-b ${on ? `sticky z-30 border-destructive bg-destructive text-destructive-foreground ${compact ? "top-0" : "top-0 lg:top-[65px]"}` : "border-border bg-background"}`}>
      <div className={`flex min-h-[52px] items-center gap-3 ${compact ? "px-4" : "mx-auto max-w-[1240px] px-8"}`}>
        <div className={`min-w-0 flex-1 py-[7px] leading-[1.3] ${compact ? "" : "flex flex-wrap items-baseline gap-x-3"}`}>
          <b className="block text-[14px] font-bold">{COMMISH_MODE}</b>
          {line && <span className={`block text-[12.5px] ${on ? "" : "text-muted-foreground"}`}>{line}</span>}
        </div>
        <button type="button" role="switch" aria-checked={on} aria-label={COMMISH_MODE} data-no-touch-target="" onClick={() => mode.setOn(!on)}
          className={`relative h-7 w-12 shrink-0 rounded-full transition-colors before:absolute before:-inset-x-1.5 before:-inset-y-[9px] before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${on ? "bg-[#69A34C] ring-1 ring-white focus-visible:ring-white focus-visible:ring-offset-destructive" : "bg-[#B9C1CC] focus-visible:ring-primary focus-visible:ring-offset-background dark:bg-muted-foreground/50"}`}>
          <span aria-hidden className={`absolute top-[3px] h-[22px] w-[22px] rounded-full bg-white shadow transition-[left] ${on ? "left-[23px]" : "left-[3px]"}`} />
        </button>
      </div>
    </div>
  );
}
