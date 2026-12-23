/**
 * The commissioner's block on the app's draft read (AppDraftState.commish, appApi.ts): which commissioner tools to show
 * for the draft as it stands, from the website's own Commissioner menu rules (shared/hosted/commishMenu.ts). Kept in a
 * file of its own, with nothing but zod, so appApi.ts can hold it without an import cycle; the writes these tools call
 * are in appApiDraftCommish.ts. Part of the public contract: additive changes only, pinned in appApiDraftCommish.test.ts.
 */
import { z } from "zod";

/** One row of the website's Commissioner menu, in its order and its words, ready to print. */
export const AppDraftCommishActionSchema = z.object({
  /**
   * The tool: start, pause, resume, setClock, undo, forcePick or order today. Can grow: skip a key the app does not know.
   */
  key: z.string(),
  /** "Pause Draft", "Undo Cal Raleigh (3.03)", "Force Pick for Sunday Bombers". */
  label: z.string(),
  /** One plain line under the label: "Puts pick 3.03 back on the clock". */
  note: z.string(),
  /** Undo: ask first and show it in red. */
  danger: z.boolean(),
});
export type AppDraftCommishAction = z.infer<typeof AppDraftCommishActionSchema>;

export const AppDraftCommishSchema = z.object({
  /** The line under the menu's title: "Draft is live · Pick 3.04 · 9 of 12 in the Room". */
  statusLine: z.string(),
  /** Each tool the commissioner may use on this draft now. A false one is left off the screen. */
  can: z.object({
    /** POST /drafts/:id/start. */
    start: z.boolean(),
    /** POST /drafts/:id/pause. */
    pause: z.boolean(),
    /** POST /drafts/:id/resume. */
    resume: z.boolean(),
    /** POST /drafts/:id/clock. */
    setClock: z.boolean(),
    /** POST /drafts/:id/undo with `undo.pickNo`. */
    undo: z.boolean(),
    /** POST /drafts/:id/force-pick with `forcePick.pickNo` and a player. */
    forcePick: z.boolean(),
    /** PUT /drafts/:id/order, POST /drafts/:id/order/shuffle and /order/standings. */
    order: z.boolean(),
    /** PUT /drafts/:id/schedule (Change Time). */
    schedule: z.boolean(),
    /** POST /drafts/:id/cancel. */
    cancel: z.boolean(),
    /** PUT /leagues/:leagueId/draft-poll and POST /leagues/:leagueId/draft-poll/apply. */
    poll: z.boolean(),
    /** Added Nov 16 2026 (appApiDraftManage.ts). GET /drafts/:id/lottery and POST /drafts/:id/order/lottery: in Draft Order. Absent from older servers: read as false. */
    lottery: z.boolean().optional(),
    /** GET and PUT /drafts/:id/settings (Draft Settings): a scheduled draft before the first pick. Added Nov 16 2026. */
    settings: z.boolean().optional(),
    /** POST /drafts/:id/offline/check and /offline (Enter Results): picks made off the site, until the draft is complete. Added Nov 16 2026. */
    results: z.boolean().optional(),
    /** POST /drafts/:id/offline/pick and /offline/clear: an offline draft's picks slot by slot. Added Nov 16 2026. */
    enterPick: z.boolean().optional(),
  }),
  /** The room's Commissioner menu rows the app offers, in the website's order (the draft-state button first). */
  actions: z.array(AppDraftCommishActionSchema),
  /** The pick Undo takes back; send its pickNo. Null when there is none to undo. */
  undo: z.object({ pickNo: z.number().int().positive(), label: z.string() }).nullable(),
  /** The pick Force Pick makes, and the team it is made for. Null when Force Pick is not offered. */
  forcePick: z.object({ pickNo: z.number().int().positive(), franchiseId: z.string() }).nullable(),
});
export type AppDraftCommish = z.infer<typeof AppDraftCommishSchema>;
