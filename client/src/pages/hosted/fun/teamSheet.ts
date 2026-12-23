/**
 * The Team Sheet: My Team's current settings at a glance, where League
 * Settings has its League Sheet. Plain values in, the sheet's groups out; the words each value reads in come from
 * where the page already says them (the switch lists' counts, the color's swatch name, the Managers card's seats).
 */
import { TEAM_COLOR_SWATCHES } from "@shared/hosted/teamColor";

export interface TeamSheetGroup { title: string; rows: [label: string, value: string][] }

/** A team color's name: its swatch's, Custom for any other color, None for no color. */
export function teamColorName(hex: string | null | undefined): string {
  if (!hex) return "None";
  return TEAM_COLOR_SWATCHES.find((s) => s.hex === hex)?.name ?? "Custom";
}

/** "22:00" as "10:00 PM". */
function clock(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  if (!m) return hhmm;
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

/** Quiet hours in words: Not set until both ends have a time. */
export function quietHoursWords(from: string | null | undefined, to: string | null | undefined): string {
  return from && to ? `${clock(from)} to ${clock(to)}` : "Not set";
}

export function teamSheetGroups(o: {
  /** The viewer's team; none for a member with no team (a site pool). */
  team: { name: string; abbrev: string; color: string | null } | null;
  notify: { all: string; alerts: string; /** Null on a site that sends no email. */ email: string | null; push: string };
  quiet: { from: string; to: string };
  /** The Managers card's seats and the viewer's role on the team, once the card has them. */
  managers: { count: number; seats: number; role: string } | null;
}): TeamSheetGroup[] {
  const out: TeamSheetGroup[] = [];
  if (o.team) out.push({ title: "Identity", rows: [["Team Name", o.team.name], ["Abbreviation", o.team.abbrev || "None"], ["Team Color", teamColorName(o.team.color)]] });
  out.push({ title: "Notifications", rows: [["All Notifications", o.notify.all], ["In App and Push", o.notify.alerts], ...(o.notify.email === null ? [] : [["Email", o.notify.email] as [string, string]]), ["Push", o.notify.push], ["Quiet Hours", quietHoursWords(o.quiet.from, o.quiet.to)]] });
  if (o.managers) out.push({ title: "Membership", rows: [["Managers", `${o.managers.count} of ${o.managers.seats} Seats`], ["Your Role", o.managers.role]] });
  return out;
}
