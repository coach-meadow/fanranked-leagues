/**
 * The Columns menu: the stat mode, then which context columns show. The league's own
 * categories are locked on ("Scored"). The choice is kept per league in this browser.
 */
import { VALUE_VIEW_COPY } from "@shared/baseball/valueViews";
import { ValueViewInfo } from "@/components/player/ValueViewInfo";
import { Columns3 } from "lucide-react";
import { usePopover } from "./usePopover";
import { FOCUS } from "./AppShell";
import { CardHead } from "./DesktopShell";
import { useLeagueFrame } from "./leagueFrame";
import { ButtonGroup, FRAMED_BTN } from "./PlayersToolbar";
import { defaultColumns, type ColumnPrefs, type StatMode } from "./playersFilters";
import { STAT_MODES } from "@shared/hosted/playersFilters";

const SEC = "text-[12px] font-bold text-foreground";
/** The league pages' frame. */
const FRAMED_SEC = "text-[12.5px] font-semibold text-secondary dark:text-foreground";

export function ColumnsMenu({ prefs, onChange, catLabels, caps, per600, pointsLeague = false, over, hide }: { prefs: ColumnPrefs; onChange: (p: ColumnPrefs) => void; catLabels: string[]; caps: Set<string>; per600: boolean; /** offers Fantasy Points (on by default there) */ pointsLeague?: boolean;
  /** A source's board: its defaults over the hosted ones, and the boxes it leaves out. */ over?: Partial<ColumnPrefs>; hide?: (keyof ColumnPrefs)[] }) {
  const pop = usePopover();
  const framed = useLeagueFrame() === "navy";
  const sec = framed ? FRAMED_SEC : SEC, tick = framed ? "h-4 w-4 shrink-0 accent-primary" : "accent-secondary";
  const restore = <button type="button" onClick={() => onChange({ ...defaultColumns(pointsLeague), ...over })} className={framed ? `text-[12px] font-semibold text-primary hover:underline ${FOCUS}` : `text-[12.5px] font-semibold text-muted-foreground hover:text-foreground ${FOCUS}`}>Restore Defaults</button>;
  const box = (key: keyof ColumnPrefs, label: string, disabled = false, note?: string) => hide?.includes(key) ? null : (
    <label className={`flex min-h-7 w-full items-center gap-2 text-[13px] ${disabled ? "text-muted-foreground" : "text-foreground"}`}>
      <input type="checkbox" checked={!!prefs[key] && !disabled} disabled={disabled} onChange={(e) => onChange({ ...prefs, [key]: e.target.checked })} className={tick} />
      {label}
      {note && <span className="ml-auto text-[11px] text-muted-foreground">{note}</span>}
    </label>
  );
  return (
    <div className="relative">
      <button ref={pop.triggerRef} type="button" aria-haspopup="dialog" aria-expanded={pop.open} onClick={pop.toggle}
        className={framed ? `${FRAMED_BTN} border-border font-semibold` : `inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-background px-3 text-[13px] font-semibold ${FOCUS}`}>
        {!framed && <Columns3 className="h-4 w-4" aria-hidden />}Columns
      </button>
      {pop.open && (
        <div ref={pop.panelRef} role="dialog" aria-label="Columns" tabIndex={-1} className={`outline-none absolute right-0 top-full z-40 mt-2 flex ${framed ? "w-[560px] overflow-hidden" : "w-[520px]"} flex-col rounded-xl border border-border bg-background shadow-[0_12px_32px_rgba(15,23,42,0.16)]`}>
          {framed ? <CardHead title="Columns" right={restore} /> : (
            <div className="flex items-center border-b border-border/70 px-[18px] py-3.5">
              <span className="flex-1 font-display text-[20px] leading-none text-secondary dark:text-foreground">Columns</span>
              {restore}
            </div>
          )}
          <div className={`flex flex-col ${framed ? "gap-1.5 px-5" : "gap-2.5 px-[18px]"} py-3.5`}>
            <span className={sec}>Stat Mode</span>
            <div className={framed ? "flex items-center gap-3" : "self-start"}>
              <ButtonGroup small label="Stat Mode" value={prefs.mode} onChange={(k) => onChange({ ...prefs, mode: k as StatMode })}
                items={STAT_MODES.filter((m) => !framed || per600 || m.key !== "per600").map((m) => (m.key === "per600" ? { ...m, disabled: !per600, note: "Needs PA" } : m))} />
              {framed && !per600 && <span className="text-[12px] text-muted-foreground">Per 600 PA needs PA</span>}
            </div>
          </div>
          <div className={framed ? "grid grid-cols-2 px-5 pb-4" : "grid grid-cols-2 gap-[18px] px-[18px] pb-[18px] pt-1"}>
            <div className={`flex flex-col gap-0.5${framed ? " pr-5" : ""}`}>
              <span className={`${sec} mb-1`}>Opportunity</span>
              {box("next", "Next Game")}
              {box("g7", "Games Next 7 Days", !caps.has("g7"), caps.has("g7") ? undefined : "Coming soon")}
              {box("gp", "Games Played")}
              <span className={`${sec} mb-1 mt-2.5 flex items-center gap-1`}>Value<ValueViewInfo testId="info-columns-value" /></span>
              {box("rank", "League Rank")}
              {box("overall", "Overall Rank")}
              {pointsLeague && box("points", "Fantasy Points")}
              {box("dollars", VALUE_VIEW_COPY.gross.head)}
              {box("rate", VALUE_VIEW_COPY.rate.head)}
              {box("net", VALUE_VIEW_COPY.net.head)}
              <span className={`${sec} mb-1 mt-2.5`}>Owned</span>
              {box("rost", "Rostered %")}
              {box("addsDrops", "Adds and Drops This Week")}
              <span className={`${sec} mb-1 mt-2.5`}>Bio</span>
              {box("age", "Age")}
            </div>
            <div className={`flex flex-col gap-0.5${framed ? " border-l border-border pl-5" : ""}`}>
              <span className={`${sec} mb-1`}>Your League&apos;s Categories</span>
              {catLabels.map((c) => (
                <label key={c} className="flex min-h-7 w-full items-center gap-2 text-[13px] text-foreground">
                  <input type="checkbox" checked disabled className={tick} />{c}<span className="ml-auto text-[11px] text-muted-foreground">Scored</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
