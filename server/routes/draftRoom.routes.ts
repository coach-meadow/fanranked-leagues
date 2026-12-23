import { Router } from "express";
import fs from "fs";
import path from "path";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { db } from "../db";
import { draftProspects, draftContentOverrides, type DbDraftProspect } from "@shared/schema";
import { applyTierCache, hasProAccess } from "../auth/pro";
import type {
  DraftProspectRow,
  DraftBoardResponse,
  DraftProfileResponse,
  DraftDeepDivesResponse,
  DraftDeepDiveSection,
} from "@shared/schema";
import { asyncRoute, notFound } from "../middleware/asyncRoute";

/**
 * Draft Room — the 2026 draft class as a
 * Pro product. All three routes are PUBLIC (no isAuthenticated/requirePro
 * middleware): every handler resolves Pro status itself via `resolveIsPro`
 * (the shared `hasProAccess` in server/auth/pro.ts, the same check every other
 * Pro gate in this codebase uses) and shapes its OWN response accordingly,
 * because an anonymous
 * or free visitor still needs a real (locked/teaser) response, not a 401/403.
 *
 * THE GATE IS SERVER-SIDE. Every response below already has the gated field
 * either fully present or fully absent by the time it leaves this file.
 * Any blur/lock-icon treatment in the client is presentation only — it must
 * never be the thing standing between a free visitor and Pro data.
 */

const router = Router();

const DRAFT_2026_DIR = path.join(process.cwd(), "content", "draft-2026");
const YEAR = 2026;

const resolveIsPro = hasProAccess;

/** Board-column projection of a DB row. `includeDepth` controls the Pro-only
 *  fields (metrics + watchlistTier) — omitted entirely (not nulled) so the
 *  wire shape itself signals "you don't get this," not just "no data". */
function toRow(p: DbDraftProspect, includeDepth: boolean): DraftProspectRow {
  const base: DraftProspectRow = {
    id: p.id,
    slug: p.slug,
    year: p.year,
    frRank: p.frRank,
    consensusRank: p.consensusRank,
    name: p.name,
    position: p.position,
    school: p.school,
    level: p.level,
    tier: p.tier,
    fantasyScore: p.fantasyScore,
    eta: p.eta,
    riskTier: p.riskTier,
    drafted: p.pick != null ? { pick: p.pick, round: p.round, team: p.team } : null,
    signedStatus: p.signedStatus,
    // Grade/verdict ride with every tier: the free board preview is only the
    // very top of round 1 — exactly the slice the plan's grade split gives
    // away free. Deeper rows only reach non-Pro callers via the teaser
    // profile payload, where a grade is fine to show.
    grade: p.grade,
    verdict: p.verdict,
  };
  if (!includeDepth) return base;
  return {
    ...base,
    bbPct: p.bbPct,
    kPct: p.kPct,
    bbk: p.bbk,
    maxEv: p.maxEv,
    avgEv: p.avgEv,
    metricsNote: p.metricsNote,
    watchlistTier: p.watchlistTier,
    blurb: p.blurb,
  };
}

// Free preview depth:
// anonymous/free callers get exactly the top FREE_BOARD_ROWS rows of the
// sorted drafted board. Being boardRank-based (not frRank/consensusRank)
// also keeps the free view's display ranks gap-free: always 1..N.
const FREE_BOARD_ROWS = 5;

// Sort: FR rank first (the product's primary order), consensus rank for
// anyone without one (ranks 101+, which never got an FR re-rank).
function boardSort(a: DbDraftProspect, b: DbDraftProspect): number {
  const ar = a.frRank ?? 100000 + (a.consensusRank ?? 0);
  const br = b.frRank ?? 100000 + (b.consensusRank ?? 0);
  return ar - br;
}

// ── GET /api/draft/2026/board ────────────────────────────────────────────
router.get("/api/draft/2026/board", asyncRoute(async (req, res) => {
  const pro = await resolveIsPro(req.user);

  // Board scope: drafted players only. Undrafted
  // prospects stay in the table for the archive and the July 27 signing
  // refresh, but a dynasty draft prospects board only lists players who are
  // actually in pro organizations. Their profile pages remain reachable.
  const all = await db
    .select()
    .from(draftProspects)
    .where(and(eq(draftProspects.year, YEAR), isNotNull(draftProspects.pick)));
  all.sort(boardSort);

  // Sequential display rank on the drafted-only board.
  const boardRankById = new Map(all.map((p, i) => [p.id, i + 1]));

  if (pro) {
    res.json({
      rows: all.map((p) => ({ ...toRow(p, true), boardRank: boardRankById.get(p.id)! })),
      meta: { total: all.length, lockedBelow: FREE_BOARD_ROWS, proRequired: false, pro: true },
    } satisfies DraftBoardResponse);
    return;
  }

  // Blurbs ride on the free preview rows too: the staff one-liners are
  // public content (staff-rankings blurbs are public on /dynasty-rankings,
  // parity intended) and only the top FREE_BOARD_ROWS rows ever reach a
  // free caller — nothing deeper leaks. The profile teaser route below
  // keeps toRow(p, false) blurb-free.
  const free = all
    .slice(0, FREE_BOARD_ROWS)
    .map((p, i) => ({ ...toRow(p, false), boardRank: i + 1, blurb: p.blurb }));
  // The free variant is identical for every anonymous + free visitor, so
  // an anonymous request may cache it briefly; a signed-in one never enters a
  // shared cache (applyTierCache). NEVER cache the Pro branch above.
  applyTierCache(res, {
    signedIn: !!req.headers.authorization,
    anonymousValue: "public, max-age=120, stale-while-revalidate=600",
  });
  res.json({
    rows: free,
    meta: { total: all.length, lockedBelow: FREE_BOARD_ROWS, proRequired: true, pro: false },
  } satisfies DraftBoardResponse);
}));

// ── markdown helpers (profile + capsule content) ────────────────────────────

/** Read a file under content/draft-2026/ with the same containment
 *  discipline as the admin draft-2026 file route (admin.routes.ts): resolved
 *  path must stay inside DRAFT_2026_DIR. Admin edits live in
 *  draft_content_overrides (repo files are the committed fallback — Railway's
 *  disk is wiped on deploy), so the override wins when present. Normalizes
 *  CRLF -> LF so the section splitters below (which match on \n) work
 *  regardless of the source's line endings. */
async function readDraftFile(relPath: string): Promise<string | null> {
  if (relPath.includes("..") || relPath.includes("\\")) return null;
  const abs = path.resolve(DRAFT_2026_DIR, relPath);
  if (!abs.startsWith(path.resolve(DRAFT_2026_DIR))) return null;
  try {
    const [override] = await db
      .select({ content: draftContentOverrides.content })
      .from(draftContentOverrides)
      .where(eq(draftContentOverrides.path, relPath));
    if (override) return override.content.replace(/\r\n/g, "\n");
  } catch {
    // Table not created yet (migration 0026 pending) — committed file only.
  }
  if (!fs.existsSync(abs)) return null;
  return fs.readFileSync(abs, "utf-8").replace(/\r\n/g, "\n");
}

/** Pull just one prospect's slice out of a shared capsule file (each covers
 *  ~10 prospects as "## NNN. Name (Pos, School)" sections). */
function extractCapsuleSection(fullMarkdown: string, consensusRank: number): string | null {
  const parts = fullMarkdown.split(/\n(?=##\s+\d+\.\s+)/);
  const re = new RegExp(`^##\\s+${consensusRank}\\.\\s+`);
  return parts.find((p) => re.test(p.trim())) ?? null;
}

/** snapshotLine = the short standalone status line every depth tier opens
 *  with (individual profiles: the line under the `# Name` heading; capsules:
 *  the "Undrafted through Day 1..." line). fantasyProfileText = the prose
 *  the teaser's firstSentences are drawn from (the `## Fantasy Profile`
 *  section for individual profiles; the analysis paragraph for capsules,
 *  which have no sub-headings of their own). */
function parseForTeaser(markdown: string, isCapsule: boolean): { snapshotLine: string; fantasyProfileText: string } {
  if (isCapsule) {
    const body = markdown.replace(/^##.*\n/, "").trim();
    const paras = body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).filter((p) => !/^BB%:/i.test(p));
    return { snapshotLine: paras[0] ?? "", fantasyProfileText: paras[1] ?? paras[0] ?? "" };
  }
  const withoutH1 = markdown.replace(/^#\s+.+\n+/, "");
  const sections = withoutH1.split(/\n##\s+/);
  const intro = (sections[0] ?? "").trim();
  let fantasyText = "";
  for (let i = 1; i < sections.length; i++) {
    if (/^Fantasy Profile/i.test(sections[i])) {
      fantasyText = sections[i].replace(/^Fantasy Profile\s*\n+/i, "").trim();
      break;
    }
  }
  return { snapshotLine: intro, fantasyProfileText: fantasyText || intro };
}

function firstNSentences(text: string, n: number): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  const parts = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean);
  return parts.slice(0, n).join(" ");
}

// ── GET /api/draft/2026/players/:slug ────────────────────────────────────
router.get("/api/draft/2026/players/:slug", asyncRoute(async (req, res) => {
  const slug = String(req.params.slug);
  const [prospect] = await db
    .select()
    .from(draftProspects)
    .where(and(eq(draftProspects.year, YEAR), eq(draftProspects.slug, slug)));
  if (!prospect) throw notFound("Prospect not found", "PROSPECT_NOT_FOUND");

  const pro = await resolveIsPro(req.user);
  const unlocked = pro || prospect.isFreeSample;

  const isCapsule = (prospect.profilePath ?? "").startsWith("capsules/");
  const raw = prospect.profilePath ? await readDraftFile(prospect.profilePath) : null;
  const section = raw && isCapsule && prospect.consensusRank != null
    ? extractCapsuleSection(raw, prospect.consensusRank)
    : raw;

  if (unlocked) {
    res.json({
      teaser: false,
      pro,
      prospect: toRow(prospect, pro),
      markdown: section ?? "",
    } satisfies DraftProfileResponse);
    return;
  }

  const { snapshotLine, fantasyProfileText } = section
    ? parseForTeaser(section, isCapsule)
    : { snapshotLine: "", fantasyProfileText: "" };

  res.json({
    teaser: true,
    snapshotLine,
    firstSentences: firstNSentences(fantasyProfileText, 2),
    prospect: toRow(prospect, false),
  } satisfies DraftProfileResponse);
}));

// ── GET /api/draft/2026/deep-dives ───────────────────────────────────────
// STEALS-AND-FITS.md: 12 expanded scouting reports (### headings), grouped
// under 4 category headings (## headings). Non-Pro gets only the 12 titles
// (enough for an upsell list); Pro gets the full split content.
function parseStealsAndFits(raw: string): DraftDeepDiveSection[] {
  const lines = raw.split("\n");
  const sections: DraftDeepDiveSection[] = [];
  let currentCategory = "";
  let current: { title: string; category: string; lines: string[] } | null = null;
  for (const line of lines) {
    const h2 = line.match(/^##\s+(.+)$/);
    const h3 = line.match(/^###\s+(.+)$/);
    if (h2) {
      currentCategory = h2[1].trim();
      continue;
    }
    if (h3) {
      if (current) sections.push({ title: current.title, category: current.category, markdown: current.lines.join("\n").trim() });
      current = { title: h3[1].trim(), category: currentCategory, lines: [] };
      continue;
    }
    if (current && line.trim() !== "---") current.lines.push(line);
  }
  if (current) sections.push({ title: current.title, category: current.category, markdown: current.lines.join("\n").trim() });
  return sections;
}

router.get("/api/draft/2026/deep-dives", asyncRoute(async (req, res) => {
  const raw = await readDraftFile("STEALS-AND-FITS.md");
  const sections = raw ? parseStealsAndFits(raw) : [];

  const pro = await resolveIsPro(req.user);
  if (!pro) {
    // First report ships free per the plan ("Deep dives: first report free") —
    // included in full so the client renders the sample without a second call.
    res.json({
      proRequired: true,
      titles: sections.map((s) => s.title),
      freeSection: sections[0] ?? null,
    } satisfies DraftDeepDivesResponse);
    return;
  }
  res.json({ proRequired: false, sections } satisfies DraftDeepDivesResponse);
}));

export default router;
