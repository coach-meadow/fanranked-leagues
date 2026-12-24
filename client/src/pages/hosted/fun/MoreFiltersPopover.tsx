/**
 * More Filters: a 600px popover under its button, two columns, with Reset, Cancel and
 * "Show N players" at the foot. The choices are a draft until Show; the count on the button is live, a
 * countOnly request to the server for the draft, a quarter second after the last change.
 * Esc or Cancel closes it and focus goes back to the button.
 */
import { useEffect, useLayoutEffect, useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useDebounced } from "./useDebounced";
import { SlidersHorizontal } from "lucide-react";
import { usePopover } from "./usePopover";
import { FOCUS } from "./AppShell";
import { CardHead } from "./DesktopShell";
import { useLeagueFrame } from "./leagueFrame";
import { ButtonGroup, FRAMED_BTN, SET_CLS } from "./PlayersToolbar";
import { SHOW_ITEMS, hiddenCount, statLabel, type Filters, type Show, type StatCond, type Op } from "./playersFilters";
import { AGE_CHOICES, GAMES_CHOICES, STARTS_CHOICE, ageLabel, conditionStats } from "@shared/hosted/playersFilters";
import { useLeagueScoring } from "./leagueScoring";

const SEC = "text-[12px] font-bold text-foreground";
const row = "flex min-h-7 items-center gap-2 text-[13px] text-foreground";
/** The league pages' frame: navy heads, green boxes, 720px. */
const FRAMED_SEC = "text-[12.5px] font-semibold text-secondary dark:text-foreground";
const inp = "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none h-8 rounded-lg border border-border bg-background px-2.5 text-[13px] font-semibold tabular-nums outline-none focus:border-secondary";

export function MoreFiltersPopover({ filters, onApply, countUrl, caps, windowLabel, statKeys, dynasty, shows }: {
  filters: Filters; onApply: (f: Filters) => void; /** The countOnly URL for a draft; its `total` is the button's count. */ countUrl: (f: Filters) => string; caps: Set<string>;
  windowLabel: string | null; statKeys: string[]; dynasty: boolean;
  /** The Availability choices a board offers when not every hosted one (a synced league's board keeps no waivers). */
  shows?: Show[];
}) {
  const pop = usePopover();
  const framed = useLeagueFrame() === "navy";
  const width = framed ? 720 : 600, sec = framed ? FRAMED_SEC : SEC, tick = framed ? "h-4 w-4 shrink-0 accent-primary" : "accent-secondary";
  // A stat condition's choices name the league's own categories and the catalog's short names (K%, BAA), never a key.
  const sctx = useLeagueScoring();
  const [draft, setDraft] = useState<Filters>(filters);
  const [alignRight, setAlignRight] = useState(false);
  useEffect(() => { if (pop.open) setDraft(filters); }, [pop.open]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!pop.open) return;
    const r = pop.triggerRef.current?.getBoundingClientRect();
    // The framed board names its own edge, so the panel stays inside the card.
    const edge = pop.triggerRef.current?.closest("[data-board]")?.getBoundingClientRect().right ?? window.innerWidth;
    if (r) setAlignRight(r.left + width > edge - 16);
  }, [pop.open]); // eslint-disable-line react-hooks/exhaustive-deps
  const n = hiddenCount(filters);
  const set = (patch: Partial<Filters>) => setDraft((d) => ({ ...d, ...patch }));
  const hasG7 = caps.has("g7");
  const draftUrl = useDebounced(countUrl(draft), 250);
  const counted = useQuery<any>({ queryKey: [draftUrl], enabled: pop.open, placeholderData: keepPreviousData, staleTime: 60_000 });
  const count: number | null = pop.open && counted.data && !counted.isPlaceholderData && typeof counted.data.total === "number" ? counted.data.total : null;
  const pitcher = draft.slot === "P";
  const condStats = conditionStats(draft.slot, statKeys);
  const setCond = (i: number, patch: Partial<StatCond>) => set({ conds: draft.conds.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const reset = () => setDraft((d) => ({ ...d, show: "avail", hideIl: false, hideDtd: false, ageMax: null, gamesMin: 0, startsMin: 0, playingToday: false, rosMin: null, rosMax: null, conds: [] }));
  const pct = (v: string): number | null => { if (v.trim() === "") return null; const x = Math.round(Number(v)); return Number.isFinite(x) ? Math.max(0, Math.min(100, x)) : null; };
  return (
    <div className="relative">
      <button ref={pop.triggerRef} type="button" aria-haspopup="dialog" aria-expanded={pop.open} onClick={pop.toggle}
        className={`${framed ? `${FRAMED_BTN} font-semibold` : `inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border bg-background px-3 text-[13px] font-semibold ${FOCUS}`} ${n ? SET_CLS : "border-border"}`}>
        {!framed && <SlidersHorizontal className="h-4 w-4" aria-hidden />}More Filters
        {n > 0 && framed ? <span className="tabular-nums text-primary" aria-label={`${n} set`}>{n}</span> : n > 0 && <span className="rounded-full bg-secondary px-[7px] py-px text-[11px] tabular-nums text-secondary-foreground" aria-label={`${n} set`}>{n}</span>}
      </button>
      {pop.open && (
        <div ref={pop.panelRef} role="dialog" aria-label="More Filters" tabIndex={-1} className={`outline-none absolute top-full z-40 mt-2 flex ${framed ? "w-[720px] overflow-hidden" : "w-[600px]"} flex-col rounded-xl border border-border bg-background shadow-[0_12px_32px_rgba(15,23,42,0.16)] ${alignRight ? "right-0" : "left-0"}`}>
          {framed && <CardHead title="More Filters" />}
          <div className={framed ? "grid grid-cols-2 px-5 py-4" : "grid grid-cols-2 gap-[22px] p-[18px]"}>
            <div className={`flex flex-col gap-4${framed ? " pr-5" : ""}`}>
              <fieldset className="flex flex-col gap-1">
                <legend className={`${sec} mb-1.5`}>Availability</legend>
                {SHOW_ITEMS.filter((s) => s.key !== "watch" && (!shows || shows.includes(s.key))).map((s) => (
                  <label key={s.key} className={row}><input type="radio" name="players-avail" checked={draft.show === s.key} onChange={() => set({ show: s.key as Show })} className={tick} />{s.radio}</label>
                ))}
              </fieldset>
              <fieldset className="flex flex-col gap-1">
                <legend className={`${sec} mb-1.5`}>Health</legend>
                <label className={row}><input type="checkbox" checked={draft.hideIl} onChange={(e) => set({ hideIl: e.target.checked })} className={tick} />Hide players on the injured list</label>
                <label className={row}><input type="checkbox" checked={draft.hideDtd} onChange={(e) => set({ hideDtd: e.target.checked })} className={tick} />Hide day-to-day players</label>
              </fieldset>
              <div className="flex flex-col gap-2">
                <span className={sec} id="mf-age">Age</span>
                <div aria-labelledby="mf-age" className="self-start">
                  <ButtonGroup small label="Age" value={draft.ageMax == null ? "any" : String(draft.ageMax)} onChange={(k) => set({ ageMax: k === "any" ? null : Number(k) })}
                    items={[{ key: "any", label: "Any" }, ...AGE_CHOICES.map((a) => ({ key: String(a), label: ageLabel(a) }))]} />
                </div>
                {!dynasty && <span className="text-[11px] text-muted-foreground">Ages show on dynasty boards.</span>}
              </div>
            </div>
            <div className={`flex flex-col gap-4${framed ? " border-l border-border pl-5" : ""}`}>
              <div className="flex flex-col gap-2">
                <span className={sec}>Games {windowLabel ?? "Next 7 Days"}</span>
                <div className="flex items-center gap-2">
                  <ButtonGroup small label="Games in the Next Seven Days" value={String(draft.gamesMin)} onChange={(k) => set({ gamesMin: Number(k) })}
                    items={[{ key: "0", label: "Any" }, ...GAMES_CHOICES.map((g) => ({ key: String(g), label: `${g}+`, disabled: !hasG7 }))]} />
                  {!hasG7 && <span className="text-[11px] text-muted-foreground">Coming Soon</span>}
                </div>
                <label className={row}><input type="checkbox" checked={draft.playingToday} onChange={(e) => set({ playingToday: e.target.checked })} className={tick} />Playing today only</label>
                {pitcher && (
                  // Probable Pitchers: the two-start quick toggle.
                  <label className={`${row} ${caps.has("probables") ? "" : "text-muted-foreground"}`}>
                    <input type="checkbox" disabled={!caps.has("probables")} checked={draft.startsMin >= STARTS_CHOICE} onChange={(e) => set({ startsMin: e.target.checked ? STARTS_CHOICE : 0 })} className={tick} />{STARTS_CHOICE}+ probable starts
                    {!caps.has("probables") && <span className="text-[11px]">Coming Soon</span>}
                  </label>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <span className={sec}>Rostered in Leagues</span>
                <div className="flex items-center gap-2 text-[13px]">
                  <label className="sr-only" htmlFor="mf-ros-min">Rostered at Least, Percent</label>
                  <span className="relative"><input id="mf-ros-min" type="number" inputMode="numeric" min={0} max={100} value={draft.rosMin ?? ""} placeholder="0" onChange={(e) => set({ rosMin: pct(e.target.value) })} className={`${inp} w-[80px] pr-7`} /><span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground">%</span></span>
                  to
                  <label className="sr-only" htmlFor="mf-ros-max">Rostered at Most, Percent</label>
                  <span className="relative"><input id="mf-ros-max" type="number" inputMode="numeric" min={0} max={100} value={draft.rosMax ?? ""} placeholder="100" onChange={(e) => set({ rosMax: pct(e.target.value) })} className={`${inp} w-[80px] pr-7`} /><span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground">%</span></span>
                </div>
              </div>
              <div className="flex flex-col gap-2">
                <span className={sec}>Stat Conditions</span>
                {draft.conds.map((c, i) => (
                  <div key={i} className="flex items-center gap-1.5">
                    <select aria-label={`Condition ${i + 1} stat`} value={c.stat} onChange={(e) => setCond(i, { stat: e.target.value })} className={inp}>
                      {Array.from(new Set([c.stat, ...condStats])).map((k) => <option key={k} value={k}>{statLabel(k, sctx)}</option>)}
                    </select>
                    <select aria-label={`Condition ${i + 1} comparison`} value={c.op} onChange={(e) => setCond(i, { op: e.target.value as Op })} className={inp}>
                      <option value="gte">at least</option><option value="lte">at most</option>
                    </select>
                    <input aria-label={`Condition ${i + 1} value`} type="number" step="any" value={Number.isFinite(c.value) ? c.value : ""} onChange={(e) => setCond(i, { value: e.target.value === "" ? 0 : Number(e.target.value) })} className={`${inp} w-[64px]`} />
                    <button type="button" onClick={() => set({ conds: draft.conds.filter((_, j) => j !== i) })} aria-label={`Remove condition ${i + 1}`} className={`h-8 rounded-lg px-1.5 text-[12px] font-semibold text-muted-foreground hover:text-foreground ${FOCUS}`}>Remove</button>
                  </div>
                ))}
                {condStats.length > 0 && (
                  <button type="button" onClick={() => set({ conds: [...draft.conds, { stat: condStats[0], op: "gte", value: 0 }] })} className={`self-start text-[12.5px] font-semibold text-primary ${FOCUS}`}>{framed ? "Add a Condition" : "+ Add a Condition"}</button>
                )}
              </div>
            </div>
          </div>
          <div className={`flex items-center border-t border-border/70 ${framed ? "gap-2 px-5 py-3.5" : "gap-2.5 px-[18px] py-3"}`}>
            <button type="button" onClick={reset} className={framed ? `${FRAMED_BTN} border-border font-semibold` : `text-[13px] font-semibold text-muted-foreground hover:text-foreground ${FOCUS}`}>Reset</button>
            <span className="flex-1" />
            <button type="button" onClick={() => pop.close()} className={framed ? `${FRAMED_BTN} border-border font-semibold` : `h-[38px] rounded-lg border border-border bg-background px-4 text-[13px] font-semibold ${FOCUS}`}>Cancel</button>
            <button type="button" onClick={() => { onApply(draft); pop.close(); }} className={framed ? `h-8 whitespace-nowrap rounded-[7px] bg-secondary px-3 text-[12.5px] font-semibold tabular-nums text-secondary-foreground ${FOCUS}` : `h-[38px] rounded-lg bg-secondary px-[18px] text-[13px] font-bold tabular-nums text-secondary-foreground ${FOCUS}`}>{count == null ? "Show Players" : `Show ${count.toLocaleString()} ${count === 1 ? "player" : "players"}`}</button>
          </div>
        </div>
      )}
    </div>
  );
}
