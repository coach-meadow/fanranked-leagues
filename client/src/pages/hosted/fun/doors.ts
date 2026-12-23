/**
 * The ways to start a league on the door page at /leagues/new (on-ramp PRD, Sep 24 2026), rendered by DoorList. The
 * Start a New League card also lists every league type from LEAGUE_TYPES (W066, Oct 13 2026), so no type or year is
 * typed here.
 */
import { isLeagueTypeChoice, type LeagueTypeChoice } from "@shared/hosted/setup";
import { isFunKind } from "@shared/hosted/funRules";
import { GAME_START } from "@/lib/gamePages";
import { IMPORT_DOORS } from "@/lib/siteImportParts";

export type Door = "fresh" | "yahoo" | "fantrax" | "host" | "copy" | "october";
type DoorCard = { key: Door; title: string; tag: string; desc: string };
/** Leaves out the doors for hosts this site does not bring leagues over from. */
const here = (doors: DoorCard[]) => doors.filter((d) => (d.key !== "yahoo" && d.key !== "fantrax" && d.key !== "host") || IMPORT_DOORS.includes(d.key));
export const DOORS: DoorCard[] = here([
  { key: "fresh", title: "Start a New League", tag: "Free to Host", desc: "Pick the league type, then take the standard on every step or shape every rule." },
  { key: "yahoo", title: "Bring a League From Yahoo", tag: "One Click", desc: "Settings, teams and rosters come over now; every past season follows in the background." },
  { key: "fantrax", title: "Bring a League From Fantrax", tag: "Blocked by Fantrax", desc: "Fantrax's new terms block moving a Fantrax league to another site." },
  { key: "host", title: "Bring a League From Another Host", tag: "ESPN, CBS, RTSports, NFBC", desc: "A league you connected on the Connections page comes over with its teams, rosters and the rules the host shares." },
  { key: "copy", title: "Copy a League I Run", tag: "Same Rules", desc: "A new league with every setting of one you already run, with or without its teams. Empty rosters, ready to draft." },
  ...(GAME_START ? [{ key: "october" as const, ...GAME_START.door }] : []),
]);
/** The phone door page's line under its title. */
export const DOOR_COUNT_LINE = `${["No", "One", "Two", "Three", "Four", "Five", "Six"][DOORS.length]} Ways In`;
/**
 * The door page on a phone: the doors as rows in two
 * groups, each with a short title, its tag and one line. Desktop and today's phone page keep DOORS' cards.
 */
export const DOOR_PHONE_GROUPS: { title: string; doors: DoorCard[] }[] = [
  { title: "Start Fresh", doors: here([
    { key: "fresh", title: "Start a New League", tag: "Free", desc: "Pick the type, then take the standard on every step or shape every rule." },
    ...(GAME_START ? [{ key: "october" as const, ...GAME_START.phoneDoor }] : []),
  ]) },
  { title: "Bring a League", doors: here([
    { key: "yahoo", title: "From Yahoo", tag: "One Click", desc: "Settings, teams and rosters now; past seasons follow." },
    { key: "fantrax", title: "From Fantrax", tag: "Blocked by Fantrax", desc: "Fantrax's new terms block moving a league." },
    // The spec's tag, which fits beside the title at 360px; RTSports, a host the import also takes, is named under it.
    { key: "host", title: "From Another Host", tag: "ESPN, CBS, NFBC", desc: "A league you connected on the Connections page. RTSports works too." },
    { key: "copy", title: "Copy a League I Run", tag: "Same Rules", desc: "Every setting of one you run, with or without its teams." },
  ]) },
];
/** A door's title, the one name its page goes by (W091): the phone title bar, the desktop page header and the wizard's heading. */
export const doorTitle = (d: Door) => DOORS.find((x) => x.key === d)!.title;

/** Where /leagues/new opens: a door, its kind (an October format, or the connection for ?start=host), and a league type for the wizard. */
export type DoorState = { door: Door | null; kind: string | null; leagueType: LeagueTypeChoice | null };

/**
 * The door a /leagues/new URL opens: ?start=<door> (with ?connection= for ?start=host); ?kind=dynasty opens the wizard;
 * ?kind=keeper|redraft|guillotine|best_ball|contract opens it on that league type (CRE-17, Nov 1 2026: the landing's
 * season-long cards link here, shared/hosted/hosting.ts createPathFor); ?kind=<a fun format> opens the October form on it.
 */
export function doorFromQuery(search: string): DoorState {
  const q = new URLSearchParams(search);
  const start = q.get("start");
  const kind = q.get("kind");
  const door = DOORS.find((d) => d.key === start)?.key;
  if (door) return { door, kind: door === "host" ? q.get("connection") : kind, leagueType: null };
  if (kind === "dynasty") return { door: "fresh", kind: null, leagueType: null };
  if (isLeagueTypeChoice(kind)) return { door: "fresh", kind: null, leagueType: kind };
  if (GAME_START && kind && isFunKind(kind)) return { door: "october", kind, leagueType: null };
  return { door: null, kind: null, leagueType: null };
}

/** The history job a Yahoo or Fantrax import returns (hostedFun.routes.ts): failed, with the error, when it threw. */
export type ImportJob = { status?: string | null; error?: string | null } | null | undefined;

/**
 * The import toast's last sentence about what follows in the background (CRE-16, Nov 1 2026): `what` ("Past seasons")
 * are importing, or, when the job failed, did not start, with why and where to start them again.
 */
export function importJobLine(job: ImportJob, what: string): { line: string; failed: boolean } {
  if (job?.status !== "failed") return { line: `${what} are importing in the background.`, failed: false };
  const why = (job.error ?? "").trim().replace(/\.+$/, "");
  return { line: `${what} did not start importing${why ? ` (${why})` : ""}. Start them from Import Past Seasons.`, failed: true };
}
