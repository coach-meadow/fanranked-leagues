/**
 * server/hosted/demoLeagues.ts on a site with no demo leagues: no league is one, every league passes the filters, and no
 * notice is held back. What a league's stored settings say makes no difference, since nothing here runs a demo.
 */
import { sql, type SQL } from "drizzle-orm";

export const demoSettingsOf = (_league: { settings?: unknown } | null | undefined): any => null;
export const isDemoLeague = (_league: { settings?: unknown } | null | undefined): boolean => false;
/** Null is "this league runs on the real clock". */
export const demoClockMs = (_league: { settings?: unknown } | null | undefined, _nowMs?: number): number | null => null;
export const isDemoBotId = (_userId: unknown): boolean => false;

const everyRow = (): SQL => sql`true`;
export const notDemo = (): SQL => everyRow();
export const notDemoLeague = (_leagueIdColumn: unknown): SQL => everyRow();
export const notDemoSettings = (_settings: unknown): SQL => everyRow();
export const withoutDemo = <T extends { settings?: unknown }>(rows: T[]): T[] => rows;

export const demoBuildQuiet = (_settings: unknown, _scheduledAt: Date | string | number | null | undefined): boolean => false;
/** The inbox leaves out notices carrying this note. No notice here ever gets it. */
export const DEMO_BUILD_QUIET_NOTE = "demo build: not delivered";
export const DEMO_TITLE_PREFIX = "";
export const asDemoNotice = <T extends { payload?: unknown }>(n: T): T => n;
