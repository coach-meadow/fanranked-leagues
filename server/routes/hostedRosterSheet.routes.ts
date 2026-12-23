/** Rosters from a spreadsheet: preview the matches, then apply them. */
import express, { Router } from "express";
import { parseRosterImport } from "@shared/hosted/rosterImport";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { DraftEngineError } from "../hosted/core/errors";
import { previewRosterImport, applyRosterImport, defaultSheetMatcher } from "../hosted/rosterImport";
import { leagueAction } from "./hostedRequest";

const router = Router();

// ── Roster spreadsheet import ──────────────────────────────
// One sheet with rosters, salaries and contracts. JSON {text, columns, choices, replace}
// or the raw CSV/TSV as the body (text/csv, text/tab-separated-values, text/plain).
const sheetBody = express.text({ type: ["text/csv", "text/tab-separated-values", "text/plain"], limit: "5mb" });
function rosterSheetInput(req: any) {
  const raw = typeof req.body === "string" ? req.body : String(req.body?.text ?? "");
  const body = typeof req.body === "object" && req.body ? req.body : {};
  const columns = body.columns && typeof body.columns === "object" ? body.columns : null;
  const choices: Record<string, string> = {};
  if (body.choices && typeof body.choices === "object") for (const [k, v] of Object.entries(body.choices)) if (typeof v === "string" && v) choices[String(k)] = v;
  const parsed = parseRosterImport(raw, columns);
  if (!parsed.rows.length) throw new DraftEngineError("bad_request", parsed.problems[0] ?? "The sheet has no player rows.");
  if (parsed.rows.length > 2000) throw new DraftEngineError("bad_request", "The sheet has more than 2,000 rows.");
  return { parsed, choices, replace: body.replace === true, inSeasonOverride: body.inSeasonOverride === true };
}
async function sheetMatcher() { try { return await defaultSheetMatcher(); } catch (e: any) { console.warn("[hosted] roster import name map:", e?.message ?? e); return null; } }

router.post("/api/hosted/leagues/:id/roster-import/preview", isAuthenticated, sheetBody, leagueAction("commissioner", async (m, req) => {
  const { parsed, choices, replace } = rosterSheetInput(req);
  const preview = await previewRosterImport(db as any, m.league, parsed.rows, { replace, choices, matcher: await sheetMatcher() });
  return { ...preview, header: parsed.header, columns: parsed.columns, sheetProblems: parsed.problems };
}));

router.post("/api/hosted/leagues/:id/roster-import/apply", isAuthenticated, sheetBody, leagueAction("commissioner", async (m, req) => {
  const { parsed, choices, replace, inSeasonOverride } = rosterSheetInput(req);
  return applyRosterImport(db as any, m.league.id, parsed.rows, { replace, choices, inSeasonOverride, matcher: await sheetMatcher() }, req.user.id);
}));

export default router;
