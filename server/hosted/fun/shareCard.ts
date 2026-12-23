/**
 * Nightly share card (spec §1.6): a 1080x1350 PNG rendered from an HTML
 * template with the site's Chromium. Pure HTML builder here (testable);
 * the route screenshots it and caches per league+date for ten minutes.
 */
import { createBoundedCache } from "../../cache";
import { cardBrand } from "../../email/brand";
import { withPage } from "../../lib/browserPool";
import { dealCountHeadline } from "@shared/hosted/tradeNotices";
export interface CardData {
  leagueName: string;
  kindLabel: string;
  dateLabel: string;
  teamName: string;
  headline: string;      // "2,114" or "19.5"
  unit: string;          // "ft" | "pts"
  subline: string;       // "tonight · 5 home runs"
  rows: { label: string; value: string }[];
  /** The footer's word after "FanRanked" and its address; the leagues ones when unset. */
  brand?: string;
  url?: string;
}

const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function buildCardHtml(d: CardData): string {
  const foot = cardBrand();
  const rows = d.rows.map((r) => `<div class="row"><span>${esc(r.label)}</span><span class="num">${esc(r.value)}</span></div>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Inter:wght@400;600;700&display=swap">
<style>
html,body{margin:0;width:1080px;height:1350px;background:#1c3454;color:#fff;font-family:Inter,Arial,sans-serif}
.card{box-sizing:border-box;width:1080px;height:1350px;padding:80px;display:flex;flex-direction:column;justify-content:space-between}
.top{display:flex;justify-content:space-between;font-size:30px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:rgba(255,255,255,.72)}
.mid .who{font-size:40px;color:rgba(255,255,255,.85)}
.mid .big{font-family:'Bebas Neue',Impact,sans-serif;font-size:300px;line-height:.9;margin:8px 0}
.mid .big small{font-size:110px;color:rgba(255,255,255,.7)}
.mid .sub{font-size:40px;color:rgba(255,255,255,.85)}
.rows{border-top:2px solid rgba(255,255,255,.25);padding-top:36px;display:flex;flex-direction:column;gap:18px}
.row{display:flex;justify-content:space-between;font-size:38px}
.row .num{font-variant-numeric:tabular-nums;font-weight:700}
.foot{display:flex;justify-content:space-between;align-items:center}
.brand{font-family:'Bebas Neue',Impact,sans-serif;font-size:64px;line-height:1}
.brand .g{color:#7cc45a}.brand .l{color:rgba(255,255,255,.6);font-size:44px}
.url{font-size:30px;color:rgba(255,255,255,.6)}
</style></head><body><div class="card">
<div class="top"><span>${esc(d.leagueName)} · ${esc(d.dateLabel)}</span><span>${esc(d.kindLabel)}</span></div>
<div class="mid"><div class="who">${esc(d.teamName)}</div><div class="big">${esc(d.headline)}<small> ${esc(d.unit)}</small></div><div class="sub">${esc(d.subline)}</div></div>
<div class="rows">${rows}</div>
<div class="foot"><span class="brand">${foot.html} <span class="l">${esc(d.brand ?? "Leagues")}</span></span><span class="url">${esc(d.url ?? foot.url)}</span></div>
</div></body></html>`;
}

// Bounded: the old Map kept every PNG forever. Concurrent
// misses for one key share one render (getOrCompute dedupes in-flight work).
const cardPngCache = createBoundedCache<Buffer>({ name: "share-card-png", maxEntries: 200, maxBytes: 64 * 1024 * 1024 });
const TTL = 10 * 60_000;

/** Screenshot a card on a page from the shared browser pool; cached ten minutes per key. */
export function renderCardPng(key: string, html: string): Promise<Buffer> {
  return cardPngCache.getOrCompute(key, TTL, () => withPage(async (page) => {
    await page.setViewport({ width: 1080, height: 1350, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: "networkidle0", timeout: 20_000 });
    // Buffer.from: puppeteer hands back a Uint8Array, and the cache only counts Buffer bytes.
    return Buffer.from(await page.screenshot({ type: "png", clip: { x: 0, y: 0, width: 1080, height: 1350 } }));
  }, { label: "share-card", priority: "interactive" }));
}

/** How far back and ahead of today (ET) a card's `?date=` may reach. */
export const CARD_DATE_PAST_DAYS = 2 * 366;
export const CARD_DATE_FUTURE_DAYS = 31;

/**
 * The card's date: `today` when the query has none, else a real calendar
 * date in YYYY-MM-DD form within the window around `today`. Null means
 * reject (400). The date is part of the PNG cache key, so arbitrary strings
 * would let one user fill the cache and the renderer.
 */
export function parseCardDate(raw: unknown, today: string): string | null {
  if (raw === undefined || raw === "") return today;
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const ms = Date.parse(`${raw}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== raw) return null;
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  const days = (ms - todayMs) / 86_400_000;
  if (days < -CARD_DATE_PAST_DAYS || days > CARD_DATE_FUTURE_DAYS) return null;
  return raw;
}

const ordinal = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th");

/** The dynasty card (formatting drift, Sep 5 2026): the record and this week's matchup for head-to-head leagues, roto points otherwise. */
/**
 * A trade card (trade engine plan 3.3): who gets what, with each side's players in this league's dollars earned
 * this season. No verdict.
 */
export function tradeCardData(input: { leagueName: string; dateLabel: string; season: number; teams: { name: string; gets: string[]; dollars: number }[]; status: string }): CardData {
  const { leagueName, dateLabel, season, teams, status } = input;
  const done = status === "executed";
  return {
    leagueName, kindLabel: done ? "Trade" : "Trade offer", dateLabel,
    teamName: teams.map((t) => t.name).join(" and "),
    headline: dealCountHeadline(teams.map((t) => t.gets.length)),
    unit: "trade",
    subline: done ? "the deal took effect" : status === "accepted" ? "under review" : status === "offered" ? "on the table" : status,
    rows: teams.map((t) => ({ label: `${t.name} gets ($${t.dollars} in ${season})`, value: t.gets.join(", ").slice(0, 60) || "nothing" })),
  };
}

export function dynastyCardData(input: {
  leagueName: string; dateLabel: string; teamName: string; h2h: boolean;
  /** The league type's name (leagueType.ts leagueTypeLabelOf): Dynasty, Keeper, Redraft, Contract and so on. */
  typeLabel: string;
  row: { w: number; l: number; t: number; pointsFor: number } | null; rank: number; total: number;
  matchup: { week: number; opp: string } | null; rotoPoints: number | null;
}): CardData {
  const { leagueName, dateLabel, teamName, h2h, row, rank, total, matchup, rotoPoints, typeLabel } = input;
  const standing = rank > 0 ? `${rank}${ordinal(rank)} of ${total}` : `${total} teams`;
  if (h2h) {
    const record = row ? `${row.w}-${row.l}${row.t ? `-${row.t}` : ""}` : "0-0";
    return {
      leagueName, kindLabel: typeLabel, dateLabel, teamName, headline: record, unit: "record",
      subline: matchup ? `week ${matchup.week} vs ${matchup.opp}` : "no matchup this week",
      rows: [{ label: "Standings", value: standing }, ...(row ? [{ label: "Points For", value: (Math.round(row.pointsFor * 10) / 10).toFixed(1) }] : [])],
    };
  }
  return {
    leagueName, kindLabel: typeLabel, dateLabel, teamName, headline: rotoPoints != null ? (Math.round(rotoPoints * 10) / 10).toFixed(1) : "0.0", unit: "roto pts",
    subline: standing, rows: [{ label: "Standings", value: standing }],
  };
}
