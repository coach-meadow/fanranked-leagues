/**
 * The account copy of an unfinished league setup: GET/PUT/DELETE
 * /api/hosted/setup-draft, so a setup started on a phone is there on a computer.
 * Network only; which copy to offer is newerDraft in wizardState.ts. Nothing here
 * ever blocks the wizard: a failure is a console warning and localStorage carries on.
 */
import { apiRequest } from "@/lib/queryClient";
import type { WizardState } from "./wizardState";

const PATH = "/api/hosted/setup-draft";
/** How long after the last change the setup is saved to the account. */
export const SERVER_SAVE_DELAY_MS = 1500;
/** How long the resume screen waits for the account copy before going with this browser's. */
export const SERVER_FETCH_TIMEOUT_MS = 2000;

/** The last save or clear sent, so a clear never lands before a save sent ahead of it. */
let last: Promise<void> = Promise.resolve();
const queue = (run: () => Promise<unknown>, what: string) => {
  last = last.then(run).then(() => undefined, (e) => { console.warn(`[setup-draft] ${what} failed`, e); });
  return last;
};

/** The GET body (`{ state, savedAt }`, `{ clearedAt }` or null), or null when it fails or takes longer than `timeoutMs`. */
export async function fetchServerDraft(timeoutMs: number = SERVER_FETCH_TIMEOUT_MS): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
  const read = apiRequest("GET", PATH).then((r) => r.json()).catch((e) => { console.warn("[setup-draft] read failed", e); return null; });
  try { return await Promise.race([read, timeout]); } finally { clearTimeout(timer); }
}

export const saveServerDraft = (state: WizardState, savedAt: number) => queue(() => apiRequest("PUT", PATH, { state, savedAt }), "save");
/**
 * Clears the account's setup and leaves a marker stamped `clearedAt` (W126), so another device stops offering its older
 * copy. The time is this device's own clock (the default), the one its later saves carry, so its own next edits are
 * never refused.
 */
export const clearServerDraft = (clearedAt: number = Date.now()) => queue(() => apiRequest("DELETE", PATH, { clearedAt }), "clear");
