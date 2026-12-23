/**
 * League Settings' places in the browser's history.
 *
 * A place is a step of the page (Commissioner Tools, Basics, ...), named in the link's `group` as settingsHref writes
 * it. Moving to another step pushes a history entry; landing on a section of the step on screen rewrites the entry
 * (so typing, toggling or opening a row never adds one). Each entry the page shows carries an id in its history state,
 * and the window's scroll is kept per entry and step, so Back or Forward to it (the phone's back gesture too) puts
 * the page where it was, once the step has drawn.
 *
 * The browser's own scroll restoration stays on: it puts an entry back where it was when the page is already drawn,
 * and the page puts it there again once the step has drawn, when it was not yet tall enough.
 */

/** The history state key that names a League Settings entry. */
export const ENTRY_KEY = "settingsEntry";
/** The history state key that says a Commissioner Tools row opened this entry (commishReturn.ts). It belongs to that one
 *  entry: a new place never carries it, so the commissioner bar leaves with the page the row opened. */
export const COMMISH_FROM_KEY = "commishFrom";
/** Said on the window when the page moves to a new place, so what reads the history state reads it again. */
export const PLACE_EVENT = "fr:settings-place";
const GROUP_PARAM = "group";
const SECTION_PARAM = "section";
const STORE_KEY = "fr:settings-scroll";
/** How many entries' scroll is kept: plenty for a session's Back and Forward. */
export const KEPT_PLACES = 60;
/** How long a restore waits for the step to draw tall enough, in ms. */
export const RESTORE_WAIT_MS = 2500;

type Win = Pick<Window, "location" | "history"> & { sessionStorage?: Storage };
const win = (): Win | null => (typeof window === "undefined" ? null : window);

let seq = 0;
/** A fresh entry id: unique in the tab's session. */
export const newEntryId = (): string => `${Date.now().toString(36)}.${(seq++).toString(36)}`;

/** The entry id a history state carries, or null. */
export function entryIdOf(state: unknown): string | null {
  const v = state && typeof state === "object" ? (state as Record<string, unknown>)[ENTRY_KEY] : null;
  return typeof v === "string" && v ? v : null;
}

/** A history state without the entry id, for an entry that is a new place (the id must never be copied into it, nor
 *  the mark of the Commissioner Tools row that opened the entry it came from). */
export function withoutEntry(state: unknown): Record<string, unknown> {
  if (!state || typeof state !== "object") return {};
  const { [ENTRY_KEY]: _drop, [COMMISH_FROM_KEY]: _from, ...rest } = state as Record<string, unknown>;
  return rest;
}

/** The key an entry's scroll is kept under: the entry and the step it shows. Null for an entry the page has not marked
 *  or a link that names no step. */
export function placeKey(state: unknown, search: string): string | null {
  const id = entryIdOf(state);
  const group = new URLSearchParams(search).get(GROUP_PARAM);
  return id && group ? `${id}:${group}` : null;
}

/** `href` with the step and section written in (null drops the section). */
export function hrefWithPlace(href: string, group: string, section: string | null): string {
  const url = new URL(href);
  url.searchParams.set(GROUP_PARAM, group);
  if (section) url.searchParams.set(SECTION_PARAM, section); else url.searchParams.delete(SECTION_PARAM);
  return url.toString();
}

/** A new history entry for a step (and a section on it), marked as the page's own. Returns its key. */
export function pushPlace(group: string, section: string | null): string | null {
  const w = win();
  if (!w) return null;
  try {
    const id = newEntryId();
    w.history.pushState({ ...withoutEntry(w.history.state), [ENTRY_KEY]: id }, "", hrefWithPlace(w.location.href, group, section));
    try { (w as Partial<Window>).dispatchEvent?.(new Event(PLACE_EVENT)); } catch { /* no events */ }
    return placeKey(w.history.state, w.location.search);
  } catch { return null; }
}

/** This entry's step and section rewritten in place (a section landed on the step on screen). */
export function replacePlace(group: string, section: string | null): void {
  const w = win();
  if (!w) return;
  try { w.history.replaceState(w.history.state, "", hrefWithPlace(w.location.href, group, section)); } catch { /* no history */ }
}

/** Mark this entry as the page's own (an id in its state, kept by every later rewrite) and return its key. An entry
 *  another part of the page pushed (a tab, a link) gets its id the first time the page shows on it. */
export function markEntry(): string | null {
  const w = win();
  if (!w) return null;
  try {
    // The same entry, so whatever else its state says (the Commissioner Tools mark) stays.
    const state = w.history.state && typeof w.history.state === "object" ? (w.history.state as Record<string, unknown>) : {};
    if (!entryIdOf(state)) w.history.replaceState({ ...state, [ENTRY_KEY]: newEntryId() }, "", w.location.href);
    return placeKey(w.history.state, w.location.search);
  } catch { return null; }
}

/** The key of the entry on screen now, or null. */
export function currentPlaceKey(): string | null {
  const w = win();
  if (!w) return null;
  try { return placeKey(w.history.state, w.location.search); } catch { return null; }
}

/** The step the link names, or null. */
export function groupInUrl(): string | null {
  const w = win();
  if (!w) return null;
  try { return new URLSearchParams(w.location.search).get(GROUP_PARAM); } catch { return null; }
}

/** `kept` with `key` at `y`, moved to the end, and only the last `cap` places kept. Pure. */
export function keepPosition(kept: Readonly<Record<string, number>>, key: string, y: number, cap = KEPT_PLACES): Record<string, number> {
  const { [key]: _old, ...rest } = kept;
  const next: Record<string, number> = { ...rest, [key]: Math.max(0, Math.round(y)) };
  const keys = Object.keys(next);
  return keys.length <= cap ? next : Object.fromEntries(keys.slice(keys.length - cap).map((k) => [k, next[k]]));
}

/** Read the kept positions (the tab's session, so a reload keeps them too). */
let memory: Record<string, number> | null = null;
function kept(): Record<string, number> {
  if (memory) return memory;
  try {
    const raw = win()?.sessionStorage?.getItem(STORE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    memory = parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
  } catch { memory = {}; }
  return memory;
}

/** Keep where the window sits for a place. */
export function rememberScroll(key: string, y: number): void {
  memory = keepPosition(kept(), key, y);
  try { win()?.sessionStorage?.setItem(STORE_KEY, JSON.stringify(memory)); } catch { /* storage full or off: memory still has it */ }
}

/** Where the window sat when the page last showed this place, or null when it never did. */
export function savedScroll(key: string | null): number | null {
  if (!key) return null;
  const y = kept()[key];
  return typeof y === "number" && Number.isFinite(y) ? y : null;
}

/** Forget every kept position (tests). */
export function forgetScrolls(): void { memory = null; try { win()?.sessionStorage?.removeItem(STORE_KEY); } catch { /* no storage */ } }

/**
 * One frame of a restore: where to scroll, and whether the restore is done. The target is reached once the page is tall
 * enough to hold it (`maxY` is how far the window can scroll now); until then it waits for the step to draw, and after
 * `limit` ms it settles for as far as the page goes. Pure.
 */
export function restoreStep(target: number, maxY: number, elapsed: number, limit = RESTORE_WAIT_MS): { scrollTo: number | null; done: boolean } {
  if (maxY >= target - 1) return { scrollTo: target, done: true };
  if (elapsed >= limit) return { scrollTo: Math.max(0, maxY), done: true };
  return { scrollTo: null, done: false };
}

/**
 * Put the window back at `target` once the page is tall enough, frame by frame (the step may still be drawing).
 * Stops when the person scrolls, taps or types first, so it never fights them. `onDone` runs when it ends, either way,
 * and never before this returns.
 * Returns a cancel.
 */
export function restoreScroll(target: number, onDone: () => void): () => void {
  if (typeof window === "undefined") { onDone(); return () => {}; }
  const start = performance.now();
  let raf = 0;
  let over = false;
  const stopEvents = ["wheel", "touchstart", "keydown", "mousedown"] as const;
  const end = () => {
    if (over) return;
    over = true;
    cancelAnimationFrame(raf);
    for (const e of stopEvents) window.removeEventListener(e, end, true);
    onDone();
  };
  for (const e of stopEvents) window.addEventListener(e, end, { capture: true, passive: true });
  const tick = () => {
    const doc = document.documentElement;
    const step = restoreStep(target, doc.scrollHeight - window.innerHeight, performance.now() - start);
    if (step.scrollTo != null && Math.abs(window.scrollY - step.scrollTo) > 1) window.scrollTo(0, step.scrollTo);
    if (step.done) end(); else raf = requestAnimationFrame(tick);
  };
  // The first look waits a frame, so `onDone` never runs before the caller holds the cancel this returns: a caller
  // that keeps the cancel until `onDone` clears it would otherwise keep it forever when the page is already tall
  // enough, and the page would stop keeping its spot after the first Back.
  raf = requestAnimationFrame(tick);
  return end;
}
