/**
 * The way back to Commissioner Tools: a row that opens
 * another page marks the history entry it opens, so that page shows the commissioner bar (CommishBar.tsx) while the
 * commissioner is on it, and Back to Commissioner Tools returns to the row, at the same scroll, marked You Were Here.
 *
 * The mark lives in the entry's history state (COMMISH_FROM_KEY), never in the link: it survives a reload of the tab
 * and leaves with the page (a tab, a step or a screen the commissioner moves to is a new entry without it), and a link
 * someone shares opens the page plainly. Back to Commissioner Tools steps back through history to the list's own entry
 * (settingsPlace.ts puts the list back where it was), so the browser's Back and Forward are what they were; with no
 * such entry behind it, it opens Commissioner Tools as a link does.
 *
 * Set a Team's Lineup keeps the team in the link (`setTeam`), so a reload stays on the picked team.
 */
import { useEffect, useReducer, useRef, useState } from "react";
import { SETTINGS_HUB } from "@shared/hosted/pageLinks";
import type { HubRow, HubTarget } from "@shared/hosted/commishHub";
import { YOU_WERE_HERE_MS, lineupOpeningTeam, type PickerTeam } from "@shared/hosted/commishBar";
import { COMMISH_FROM_KEY, PLACE_EVENT, entryIdOf } from "./settingsPlace";
import { goWithin, paramFromUrl, urlWithParam } from "./tabParam";
import { useShown } from "./KeepShown";

/** The page a row opened: a tab, and on the League tab its screen. */
export type CommishPlace = { tab: "team" } | { tab: "league"; view: string } | { tab: "settings" };
/** What a row's mark says: the list's entry it was opened from, the row, its name, and the page it opened. */
export interface CommishFrom { hub: string; row: string; label: string; at: CommishPlace }

/** Said on the window when an entry is marked, so the bar reads the history state again. */
export const FROM_EVENT = "fr:commish-from";
/** The link param that names the team Set a Team's Lineup is on. */
export const SET_TEAM_PARAM = "setTeam";
const LEG_KEY = "fr:commish-leg";
/** Any list entry: the way back opened Commissioner Tools as a link does, so the list has a new entry. */
const ANY_HUB = "*";

/** The page a row's target opens. Pure. */
export function placeOfTarget(target: HubTarget): CommishPlace {
  if (target.kind === "section") return { tab: "settings" };
  if (target.kind === "screen") return { tab: "league", view: target.view };
  return target.jump === "lineup" ? { tab: "team" } : { tab: "league", view: "trades" };
}

/** The mark a history state carries, or null (a state written by anything else reads as none). Pure. */
export function commishFromOf(state: unknown): CommishFrom | null {
  const v = state && typeof state === "object" ? (state as Record<string, unknown>)[COMMISH_FROM_KEY] : null;
  if (!v || typeof v !== "object") return null;
  const f = v as Record<string, unknown>;
  const at = f.at && typeof f.at === "object" ? (f.at as Record<string, unknown>) : null;
  if (typeof f.hub !== "string" || typeof f.row !== "string" || typeof f.label !== "string" || !at) return null;
  const place: CommishPlace | null = at.tab === "team" ? { tab: "team" } : at.tab === "settings" ? { tab: "settings" } : at.tab === "league" && typeof at.view === "string" ? { tab: "league", view: at.view } : null;
  return place ? { hub: f.hub, row: f.row, label: f.label, at: place } : null;
}

/** Whether the page shows the place the row opened (the bar shows only there). Pure. */
export function onPlace(from: CommishFrom | null, here: { tab: string; view: string | null }): boolean {
  if (!from || from.at.tab !== here.tab) return false;
  return from.at.tab !== "league" || from.at.view === here.view;
}

/** What the next history entry is when Back to Commissioner Tools steps back onto it: the list's own entry (done), a
 *  later entry of the same page (step again), or anything else (open the list as a link does). Pure. */
export function backStep(walkingTo: string, state: unknown): "done" | "again" | "open" {
  if (entryIdOf(state) === walkingTo) return "done";
  return commishFromOf(state)?.hub === walkingTo ? "again" : "open";
}

/** The row to mark You Were Here when the list shows `entryId`, from the leg kept when the row was opened. Pure. */
export function legRowAt(leg: unknown, entryId: string | null): string | null {
  if (!leg || typeof leg !== "object") return null;
  const l = leg as Record<string, unknown>;
  if (typeof l.row !== "string" || typeof l.hub !== "string") return null;
  return l.hub === ANY_HUB || (entryId != null && l.hub === entryId) ? l.row : null;
}

const win = (): Window | null => (typeof window === "undefined" ? null : window);
const say = (name: string) => { try { win()?.dispatchEvent(new Event(name)); } catch { /* no events */ } };

function keepLeg(hub: string, row: string): void {
  try { win()?.sessionStorage.setItem(LEG_KEY, JSON.stringify({ hub, row })); } catch { /* no storage: no mark */ }
}

/** The row to mark on the list entry on screen, taken so it is marked once. */
export function takeLegAt(entryId: string | null): string | null {
  try {
    const store = win()?.sessionStorage;
    const raw = store?.getItem(LEG_KEY);
    const row = legRowAt(raw ? JSON.parse(raw) : null, entryId);
    if (row) store?.removeItem(LEG_KEY);
    return row;
  } catch { return null; }
}

/**
 * Open a row's page (`go`, the list's own way of opening it) and mark the entry it lands on. A `go` that leaves the
 * list where it is marks nothing.
 */
export function openFromHub(row: Pick<HubRow, "key" | "label" | "target">, go: () => void): void {
  const w = win();
  const hub = w ? entryIdOf(w.history.state) : null;
  go();
  if (!w || !hub) return;
  try {
    const state = w.history.state && typeof w.history.state === "object" ? (w.history.state as Record<string, unknown>) : {};
    if (entryIdOf(state) === hub) return;
    const from: CommishFrom = { hub, row: row.key, label: row.label, at: placeOfTarget(row.target) };
    w.history.replaceState({ ...state, [COMMISH_FROM_KEY]: from }, "");
    keepLeg(hub, row.key);
    say(FROM_EVENT);
  } catch { /* no history */ }
}

const HUB_LINK = `?tab=settings&settings=league&group=${SETTINGS_HUB.key}`;
/** How long a step back may take before the way back stops listening (a Back that went nowhere). */
const WALK_MS = 5000;
let walking: { hub: string; row: string; until: number } | null = null;

function openHub(row: string): void {
  keepLeg(ANY_HUB, row);
  goWithin(HUB_LINK);
}

// Listening from the moment this module loads, so each step back is read before the page draws it.
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("popstate", () => {
    const w = walking;
    if (!w) return;
    if (Date.now() > w.until) { walking = null; return; }
    const step = backStep(w.hub, window.history.state);
    if (step === "again") { window.history.back(); return; }
    walking = null;
    if (step === "open") openHub(w.row);
  });
}

/** Back to Commissioner Tools: back through this page's entries to the list's, or the list opened as a link does. */
export function backToTools(from: CommishFrom | null): void {
  const w = win();
  if (!w) return;
  if (!from) { openHub(""); return; }
  walking = { hub: from.hub, row: from.row, until: Date.now() + WALK_MS };
  w.history.back();
}

/** The mark on the entry on screen, read again whenever history moves. */
export function useCommishFrom(): CommishFrom | null {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const names = ["popstate", FROM_EVENT, PLACE_EVENT];
    for (const n of names) window.addEventListener(n, redraw);
    return () => { for (const n of names) window.removeEventListener(n, redraw); };
  }, []);
  try { return commishFromOf(win()?.history.state); } catch { return null; }
}

/** The row Commissioner Tools marks You Were Here: the one the commissioner came back to, for three seconds. */
export function useYouWereHere(): string | null {
  const shown = useShown();
  const [here, setHere] = useState<string | null>(null);
  useEffect(() => {
    if (!shown) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const row = takeLegAt(entryIdOf(window.history.state));
      if (!row) return;
      setHere(row);
      clearTimeout(timer);
      timer = setTimeout(() => setHere(null), YOU_WERE_HERE_MS);
    };
    look();
    window.addEventListener("popstate", look);
    return () => { window.removeEventListener("popstate", look); clearTimeout(timer); };
  }, [shown]);
  return here;
}

function writeTeam(id: string | null): void {
  try { const url = urlWithParam(SET_TEAM_PARAM, id); if (url != null) window.history.replaceState(window.history.state, "", url); } catch { /* no history */ }
}

/**
 * Set a Team's Lineup's team in the link: on arrival the team it names, else the top of the picker; then whichever team
 * is picked, rewritten in place (no history entry, so Back is what it was). Off the page the param leaves the link.
 * `ready`: the picker's order is in (the standings have loaded).
 */
export function useLineupTeamLink(active: boolean, ready: boolean, teams: readonly PickerTeam[], viewFid: string, setViewFid: (id: string) => void): void {
  const synced = useRef(false);
  useEffect(() => {
    if (!active) {
      synced.current = false;
      if (paramFromUrl(SET_TEAM_PARAM)) writeTeam(null);
      return;
    }
    if (!ready) return;
    if (!synced.current) {
      synced.current = true;
      const want = lineupOpeningTeam(teams, paramFromUrl(SET_TEAM_PARAM));
      if (want && want !== viewFid) setViewFid(want);
      writeTeam(want);
      return;
    }
    writeTeam(viewFid || null);
  }, [active, ready, viewFid]); // eslint-disable-line react-hooks/exhaustive-deps
}
