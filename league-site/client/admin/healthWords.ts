/** How a site's health reads (SiteHealth in shared/hosted/siteHealth.ts): plain words from plain values. */
import type { SiteHealth, SiteUsage } from "@shared/hosted/siteHealth";

const MB = 1024 * 1024, GB = 1024 * MB;
const amount = (bytes: number, unit: number) => {
  const n = bytes / unit;
  return (n > 0 && n < 10 ? Math.max(0.1, Math.round(n * 10) / 10) : Math.round(n)).toLocaleString("en-US");
};
export function usageText({ used, limit }: SiteUsage): string {
  const [unit, name] = (limit ?? used) >= GB ? [GB, "GB"] : [MB, "MB"];
  return limit === null ? `${amount(used, unit)} ${name}` : `${amount(used, unit)} of ${amount(limit, unit)} ${name}`;
}

/** "Today, 1:30 AM", "Dec 20, 2026". Read in the visitor's own time zone. */
export function whenText(iso: string | null, never: string, now = new Date()): string {
  if (!iso) return never;
  const at = new Date(iso);
  if (at.toDateString() !== now.toDateString()) return at.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return `Today, ${at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}

export interface StatusRow { label: string; value: string; /** What went wrong, or what to do about it. */ note?: string | null; link?: { label: string; url: string } }

/** `values`: the source of player values and why it last failed (GET /api/admin/values). */
export function statusRows(h: SiteHealth, values: { problem: string | null } | undefined, now = new Date()): StatusRow[] {
  return [
    { label: "Database", value: "Working" },
    // Box scores are read only while the server is up, so a fresh start has read none yet.
    { label: "Stats", value: h.stats.problem ? "Not Working" : h.stats.lastGoodAt ? "Working" : "Not Read Yet", note: h.stats.problem },
    { label: "Player Values", value: !values ? "" : values.problem ? "Not Working" : "Working", note: values?.problem },
    { label: "Backups", value: h.backup.lastAt ? `Last file ${whenText(h.backup.lastAt, "", now).replace("Today", "today")}` : "None yet", note: h.backup.due && h.backup.lastAt ? "Over a week old." : null },
    { label: "Players Last Updated", value: whenText(h.players.loadedAt, "Not yet", now) },
    { label: "Wake-Up Calls", value: h.wakeUp.on ? "Working" : "Off", note: h.wakeUp.reason },
    { label: "Version", value: h.version.number, ...(h.version.newer && { link: { label: `Version ${h.version.newer.number} is out`, url: h.version.newer.url } }) },
  ];
}
