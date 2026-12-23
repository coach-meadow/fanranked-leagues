/**
 * The live room's turn alert controls (draft room overhaul #4): the Alerts bell beside the sound button, which opens this
 * device's settings (vibrate on a phone, the hidden-tab chime, desktop notifications on a computer), and the one-time
 * line in the room that offers desktop notifications. Both read and write the device store in useTurnAlerts.ts.
 */
import { useEffect, useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { APP_BAR_BUTTON } from "./RoomAppBar";
import { OFFER_DONE, showNotifyOffer, type TurnAlertSettings } from "./turnAlerts";
import { markNotifyOffered, notifyPermission, setTurnAlert, turnOnNotify, useTurnAlertPrefs } from "./useTurnAlerts";

const INK = "text-[#1A2233] dark:text-foreground";
const NAVY = "text-[#16264A] dark:text-foreground";
const MUTED = "text-[#5B6475] dark:text-muted-foreground";

/** Where the bell sits: the room's 24px reveal bar beside the sound button, the season app bar's 36px row, or the phone's
 *  44px app bar row. */
export type AlertsButtonSize = "bar" | "app" | "phone";

const TRIGGER: Record<AlertsButtonSize, { on: string; off: string; icon: string }> = {
  bar: {
    on: "inline-flex h-6 w-6 items-center justify-center rounded-md border border-input bg-primary/10 text-primary",
    off: "inline-flex h-6 w-6 items-center justify-center rounded-md border border-input text-muted-foreground hover:text-foreground",
    icon: "h-3.5 w-3.5",
  },
  app: { on: `${APP_BAR_BUTTON} w-[34px]`, off: `${APP_BAR_BUTTON} w-[34px]`, icon: "h-4 w-4" },
  phone: {
    on: "flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-[#1A2233] dark:text-foreground",
    off: "flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-[#5B6475] dark:text-muted-foreground",
    icon: "h-5 w-5",
  },
};

/** The bell and its settings. `phone` shows the vibrate row in place of desktop notifications. */
export function TurnAlertsButton({ size, phone }: { size: AlertsButtonSize; phone: boolean }) {
  const prefs = useTurnAlertPrefs();
  const [open, setOpen] = useState(false);
  const anyOn = prefs.hiddenChime || (phone ? prefs.vibrate : prefs.notify && notifyPermission() === "granted");
  const look = TRIGGER[size];
  const Icon = anyOn ? Bell : BellOff;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={anyOn ? look.on : look.off} aria-label="Turn alerts" title="Turn alerts: how the room tells you it's your pick"
          data-testid="button-turn-alerts" data-alerts={anyOn ? "on" : "off"}>
          <Icon className={look.icon} aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8}
        className={`flex w-[300px] flex-col gap-3 rounded-xl border-[#E3E7EE] bg-white p-4 shadow-[0_10px_30px_rgba(13,20,36,.18)] dark:border-border dark:bg-card ${INK}`}
        data-testid="turn-alerts-menu">
        <TurnAlertsPanel phone={phone} />
      </PopoverContent>
    </Popover>
  );
}

/** The menu's body: the heading and one switch per alert this device can do. Exported for the render test. */
export function TurnAlertsPanel({ phone }: { phone: boolean }) {
  const prefs = useTurnAlertPrefs();
  // Read each time the menu opens: the browser's answer can change in its own site settings.
  const permission = notifyPermission();
  const notifyOn = prefs.notify && permission === "granted";
  const row = (which: keyof TurnAlertSettings, label: string, note: string, opts: { checked?: boolean; disabled?: boolean; onChange?: (on: boolean) => void } = {}) => (
    <label className={`flex items-start gap-2.5${phone ? " min-h-11" : ""}${opts.disabled ? " cursor-not-allowed opacity-70" : " cursor-pointer"}`}>
      <input type="checkbox" checked={opts.checked ?? prefs[which]} disabled={opts.disabled}
        onChange={(e) => (opts.onChange ? opts.onChange(e.target.checked) : setTurnAlert(which, e.target.checked))}
        className="mt-0.5 h-4 w-4 flex-none accent-[#2D7A22] dark:accent-primary" data-testid={`turn-alert-${which}`} />
      <span className="min-w-0">
        <span className={`block text-[13.5px] font-semibold leading-snug ${INK}`}>{label}</span>
        <span className={`block text-[12.5px] leading-snug ${MUTED}`}>{note}</span>
      </span>
    </label>
  );
  const notifyNote = permission === "denied"
    ? "Blocked for this site. Allow notifications in your browser's site settings to use it."
    : permission === "default"
      ? "Shows while this tab is hidden; click it to come back. Your browser asks first."
      : "Shows while this tab is hidden; click it to come back.";

  return (
    <>
      <div>
        <h2 className={`m-0 text-[15px] font-bold ${NAVY}`}>Turn Alerts</h2>
        <p className={`m-0 mt-0.5 text-[12.5px] leading-snug ${MUTED}`}>Saved on this device. The sound button still sets the click while you're watching.</p>
      </div>
      {phone && row("vibrate", "Vibrate When I'm Up", "A buzz when you're on the clock, and a light tap when you're next.")}
      {row("hiddenChime", "Chime When This Tab Is Hidden", "Plays when you're up and the room is in another tab.")}
      {!phone && permission !== "unsupported" && row("notify", "Desktop Notification When I'm Up", notifyNote, {
        checked: notifyOn,
        disabled: permission === "denied",
        onChange: (on) => { if (on && permission !== "granted") void turnOnNotify(); else setTurnAlert("notify", on); },
      })}
    </>
  );
}

/**
 * The one-time offer (desktop, a manager with picks, waiting for a pick): a line in the room, and the browser's own
 * prompt only from its Turn On. It belongs to the first draft it shows in; an answer either way ends it on this device.
 */
export function TurnAlertsOffer({ draftId, phone, hasPicks, status, complete, onClock, strip = false }: {
  draftId: string | null; phone: boolean; hasPicks: boolean; status?: string; complete: boolean; onClock: boolean;
  /** The three panels: a flat one-line strip under the band, edge to edge, in place of the card. */
  strip?: boolean;
}) {
  const prefs = useTurnAlertPrefs();
  const show = showNotifyOffer({ phone, hasPicks, status, complete, onClock, permission: notifyPermission(), notify: prefs.notify, offeredIn: prefs.offeredIn, draftId });
  const claim = show && prefs.offeredIn == null && draftId ? draftId : null;
  useEffect(() => { if (claim) markNotifyOffered(claim); }, [claim]);
  if (!show) return null;
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 border-[#D5DBE5] bg-white dark:border-border dark:bg-card ${strip ? "border-b px-4 py-1.5" : "mb-3 rounded-lg border px-3 py-2"}`} role="region" aria-label="Turn alerts" data-testid="turn-alerts-offer">
      <Bell className="h-4 w-4 flex-none text-[#2D7A22] dark:text-primary" aria-hidden />
      <span className={`min-w-0 flex-1 text-[13px] leading-snug ${INK}`}>
        <span className="font-semibold">Get a desktop notification when you're on the clock?</span>{" "}
        <span className={MUTED}>It shows only while this tab is hidden.</span>
      </span>
      <span className="flex gap-2">
        <button type="button" onClick={() => { void turnOnNotify(); }}
          className={`inline-flex ${strip ? "h-7" : "h-8"} items-center rounded-md bg-[#2D7A22] px-3 text-[13px] font-semibold text-white hover:bg-[#1F5C17] dark:bg-primary dark:text-primary-foreground`} data-testid="turn-alerts-offer-on">
          Turn On
        </button>
        <button type="button" onClick={() => markNotifyOffered(OFFER_DONE)}
          className={`inline-flex ${strip ? "h-7" : "h-8"} items-center rounded-md border border-[#D5DBE5] bg-white px-3 text-[13px] font-semibold text-[#1A2233] hover:bg-[#F4F6F9] dark:border-border dark:bg-background dark:text-foreground dark:hover:bg-muted`} data-testid="turn-alerts-offer-no">
          No Thanks
        </button>
      </span>
    </div>
  );
}
