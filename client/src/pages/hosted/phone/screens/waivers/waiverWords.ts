/**
 * The Waivers screen's words (spec block `waivers`, tools/s2.mjs wBody): the next run as its tile reads it ("Sat 3 AM",
 * the label says ET), the claims head's note. Formatting only;
 * when a run happens and how a claim is decided are the server's (the waivers read).
 */
import { ET_ZONE } from "@shared/hosted/etTime";

/** The next run on the Eastern clock for its tile: "Sat 3 AM", "Tue 11:30 PM"; "None" without one. */
export function runTile(at: string | number | Date | null | undefined): string {
  if (at == null || at === "") return "None";
  const d = new Date(at);
  if (!Number.isFinite(d.getTime())) return "None";
  const parts = new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: ET_ZONE }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const minute = get("minute");
  return `${get("weekday")} ${get("hour")}${minute && minute !== "00" ? `:${minute}` : ""} ${get("dayPeriod")}`.trim();
}

/** The Your Claims head's note: claims run in the order shown, each night where the league runs most days. */
export function claimsHeadNote(runDays: readonly number[] | null | undefined): string {
  return (runDays?.length ?? 0) >= 5 ? "Run in Order Each Night" : "Run in Order";
}
