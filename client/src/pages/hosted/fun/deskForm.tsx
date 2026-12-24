/**
 * The desktop form pieces My Team Settings and the Welcome sheet share: a labeled field, the team
 * image row and the team color swatches.
 */
import { useId, useRef, type ReactNode, type RefObject } from "react";
import { TEAM_COLOR_PICKER_DEFAULT, TEAM_COLOR_SWATCHES, normalizeTeamColor, teamColorTokens } from "@shared/hosted/teamColor";
import { FOCUS, SmallButton } from "./AppShell";
import { teamColorName } from "./teamSheet";
import { IMAGE_NOTE, NO_COLOR_SWATCH_BG } from "./teamSettingsState";

export const DESK_INPUT = "h-9 w-full rounded-[7px] border border-border bg-background px-2.5 text-[13px] placeholder:text-muted-foreground";
export const DESK_LINK = `text-[12px] font-semibold text-primary hover:underline disabled:opacity-50 ${FOCUS}`;

/** A small label over its control, with a count or a word at the label's right. */
export function DeskField({ label, right, children, className = "" }: { label: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return <label className={`block min-w-0 ${className}`}><span className="mb-1.5 flex justify-between gap-2 text-[12px] font-semibold text-muted-foreground"><span>{label}</span>{right && <span className="font-normal tabular-nums">{right}</span>}</span>{children}</label>;
}

/** The team's circle in its own color. */
export function TeamCircle({ initials, logo, color, size }: { initials: string; logo: string | null; color: string | null; size: number }) {
  const t = color ? teamColorTokens(color) : null;
  return <span aria-hidden className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-secondary font-bold text-secondary-foreground" style={{ width: size, height: size, fontSize: Math.round(size * 0.34), ...(t ? { background: t.bg, color: t.fg } : {}) }}>{logo ? <img src={logo} alt="" className="h-full w-full object-cover" /> : initials}</span>;
}

/** The image, the button that changes it, and what a file may be. */
export function ImageRow({ circle, has, busy, onPick, onClear }: { circle: ReactNode; has: boolean; busy: boolean; onPick: (f: File) => void; onClear?: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="flex items-center gap-3.5">
      {circle}
      <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" aria-label="Team image file" onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f); e.target.value = ""; }} />
      <div>
        <div className="flex items-center gap-3"><SmallButton variant="outline" disabled={busy} onClick={() => ref.current?.click()}>{has ? "Change Image" : "Upload Image"}</SmallButton>{has && onClear && <button type="button" data-no-touch-target className={DESK_LINK} disabled={busy} onClick={onClear}>Remove</button>}</div>
        <div className="mt-1 text-[12px] text-muted-foreground">{IMAGE_NOTE}</div>
      </div>
    </div>
  );
}

/** The swatches, then any color and No Color. `pick` holds the color input for a page that saves when it closes. */
export function ColorPicks({ shown, onPick, onMove, pick }: { shown: string | null; onPick: (hex: string | null) => void; /** The color input moving. */ onMove: (hex: string | null) => void; pick?: RefObject<HTMLInputElement> }) {
  const id = useId();
  return (
    <div>
      <div role="group" aria-label="Team color" className="grid grid-cols-[repeat(9,28px)] gap-[7px]">
        {TEAM_COLOR_SWATCHES.map((s) => <button key={s.name} type="button" data-no-touch-target aria-pressed={s.hex === shown} aria-label={s.name} title={s.name} onClick={() => onPick(s.hex)} className={`h-7 w-7 rounded-[7px] border border-border ${FOCUS} ${s.hex === shown ? "outline outline-2 outline-offset-2 outline-primary" : ""}`} style={{ background: s.hex ?? NO_COLOR_SWATCH_BG }} />)}
      </div>
      <div className="mt-2.5 flex items-center gap-2 text-[12px]">
        <label htmlFor={id} className="text-muted-foreground">Any Color</label>
        <span className="relative h-6 w-9 overflow-hidden rounded-[5px] border border-border" style={{ background: shown ?? "#fff" }}><input ref={pick} id={id} type="color" value={(shown ?? TEAM_COLOR_PICKER_DEFAULT).toLowerCase()} onChange={(e) => onMove(normalizeTeamColor(e.target.value))} className="absolute -inset-1.5 h-[calc(100%+12px)] w-[calc(100%+12px)] cursor-pointer opacity-0" /></span>
        <b className="font-semibold">{teamColorName(shown)}</b>
        <button type="button" data-no-touch-target className={`ml-auto ${DESK_LINK}`} onClick={() => onPick(null)}>No Color</button>
      </div>
    </div>
  );
}
