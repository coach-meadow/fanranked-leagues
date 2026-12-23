/**
 * Every trade email in the house frame (layout.ts), as the trade flow respec's Emails and Notices board draws them
 *: a small grey "League · Your Team" line, the bold lead, the deal as a two-sided table (a navy
 * header per team, each player a green bold name with his club's badge, position, salary and contract years; no
 * values, ranks or verdicts), their note, one green button and a short grey line; a trade that went through shows the
 * navy Done card instead of the table. The words are shared/hosted/tradeNotices.ts tradeNotice's, the same push and the
 * inbox say. Every name is a member's typing, so every printed string is escaped here.
 */
import { escapeHtml } from "@shared/escapeHtml";
import { MLB_TEAM_COLORS, FALLBACK_TEAM_COLOR } from "@shared/constants/teamColors";
import { categoryUnsubscribeLabel } from "@shared/emailCategories";
import { dealCountHeadline, tradeDealSides, type TradeDealItem, type TradeDealSide, type TradeNotice } from "@shared/hosted/tradeNotices";
import { andList } from "@shared/words";
import { layout } from "./layout";

const esc = (v: unknown) => escapeHtml(String(v ?? ""));
const NAVY = "#1C3354";
const GREEN_NAME = "#3C7220";
const GREEN_BUTTON = "#498A28";
const GREY = "#6b7683";
const RULE = "#e6e9ec";
const SANS = "Arial,sans-serif";

/** The club pill: the club's code on its colors ("PIT" in gold on black). */
function clubBadge(club: string): string {
  const c = MLB_TEAM_COLORS[club.toUpperCase()] ?? FALLBACK_TEAM_COLOR;
  return `<span style="display:inline-block;padding:0 4px;border-radius:3px;background:${c.bg};color:${c.text};font-size:10px;font-weight:700;">${esc(club)}</span>`;
}

/** One player (or pick, or FAAB) in a side's cell: the green bold name, then the club pill, position, salary and years. */
function itemHtml(i: TradeDealItem): string {
  const facts = [i.pos, i.salary, i.years].filter((x): x is string => !!x).map(esc).join(" · ");
  const second = [i.club ? clubBadge(i.club) : "", facts].filter(Boolean).join(" ");
  return `<b style="color:${GREEN_NAME};">${esc(i.name)}</b>${second ? `<br>${second}` : ""}`;
}

/** The deal as the board's two-sided table: "You Get" on the left, then "<Team> Get" for each other team. */
function dealTable(sides: readonly TradeDealSide[]): string {
  const width = `${Math.floor(100 / sides.length)}%`;
  const head = sides.map((s) => `<th scope="col" style="width:${width};padding:8px 10px;background:${NAVY};color:#ffffff;text-align:left;font-size:12px;">${s.you ? "You Get" : `${esc(s.team)} Get`}</th>`).join("");
  const cells = sides.map((s) => `<td style="padding:8px 10px;border-top:1px solid ${RULE};vertical-align:top;">${s.gets.length ? s.gets.map(itemHtml).join(`<div style="height:8px;line-height:8px;font-size:8px;">&nbsp;</div>`) : `<span style="color:${GREY};">Nothing</span>`}</td>`).join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:separate;border-spacing:0;overflow:hidden;border:1px solid ${RULE};border-radius:8px;font-family:${SANS};font-size:13px;margin:14px 0;"><thead><tr>${head}</tr></thead><tbody><tr>${cells}</tr></tbody></table>`;
}

/** The navy Done card, the trade share card's look as an HTML block: league and Trade, "1 for 1 Done", who got whom. */
function doneCard(leagueName: string, sides: readonly TradeDealSide[]): string {
  const rows = sides.map((s) => `${esc(s.team)} get <b>${esc(andList(s.gets.map((g) => g.name)) || "nothing")}</b>`).join("<br>");
  return `<div style="margin:14px 0;border-radius:10px;background:${NAVY};color:#ffffff;padding:16px 18px;font-family:${SANS};">` +
    `<div style="font-size:13px;color:#b9c3d0;">${esc(leagueName ? `${leagueName} · Trade` : "Trade")}</div>` +
    `<div style="font-family:'Bebas Neue',Impact,'Arial Narrow',sans-serif;font-size:40px;line-height:1;margin-top:6px;text-transform:uppercase;">${esc(dealCountHeadline(sides.map((s) => s.gets.length)))} <span style="font-size:22px;color:#c9d1dc;">Done</span></div>` +
    `<div style="margin-top:10px;font-size:13px;line-height:1.6;">${rows}</div></div>`;
}

export interface TradeEmailLinks { trade: string; team: string }

/**
 * A trade notice's email. `p` is the notice's raw payload (tradeNoticeFacts plus the engine's fields), `n` its words,
 * `subjectTag` the team suffix a manager with several teams sees, `unsubscribeUrl` the League Notifications link.
 */
export function renderTradeEmail(p: any, n: TradeNotice, links: TradeEmailLinks, opts: { unsubscribeUrl?: string | null; subjectTag?: string } = {}): { subject: string; html: string; text: string } {
  const sides = tradeDealSides(p);
  const buttonUrl = n.button.to === "team" ? links.team : links.trade;
  const context = [p?.leagueName, p?.forCommissioner ? null : p?.forTeam].filter((x) => typeof x === "string" && x.trim()).join(" · ");
  const lead = n.lead.map((r) => (r.bold ? `<b>${esc(r.text)}</b>` : esc(r.text))).join("");
  const deal = !sides.length ? "" : n.deal === "card" ? doneCard(String(p?.leagueName ?? ""), sides) : n.deal === "table" ? dealTable(sides) : "";
  const unsub = opts.unsubscribeUrl ?? null;
  const why = p?.forCommissioner ? "You get this because you run this league and Trades is on in your league notifications." : "You get this because Trades is on in your league notifications.";
  const bodyHtml = [
    `<div style="font-size:16px;">`,
    context ? `<p style="margin:0 0 10px;font-size:14px;color:${GREY};">${esc(context)}</p>` : null,
    `<p style="margin:0;">${lead}</p>`,
    ...n.more.map((m) => `<p style="margin:10px 0 0;">${esc(m)}</p>`),
    deal || null,
    n.note ? `<p style="margin:${deal ? "0" : "14px"} 0 6px;font-size:15px;"><b>${esc(n.note.label)}</b> ${esc(n.note.text)}</p>` : null,
    `<p style="margin:14px 0;text-align:center;"><a href="${esc(buttonUrl)}" style="display:inline-block;padding:11px 22px;border-radius:6px;background:${GREEN_BUTTON};color:#ffffff;font-weight:700;text-decoration:none;font-family:${SANS};font-size:15px;">${esc(n.button.label)}</a></p>`,
    n.foot ? `<p style="margin:0;font-size:14px;color:${GREY};">${esc(n.foot)}</p>` : null,
    unsub ? null : `<p style="margin:14px 0 0;font-size:12px;color:${GREY};">${esc(why)} Choose which league emails you get from the league's Settings tab.</p>`,
    `</div>`,
  ].filter(Boolean).join("\n  ");
  const unsubLabel = categoryUnsubscribeLabel("league");
  const html = layout({ bodyHtml, preheader: n.preheader, footer: unsub ? { text: esc(why), unsubscribeUrl: esc(unsub), unsubscribeLabel: unsubLabel } : undefined });
  const dealText = sides.length && n.deal
    ? sides.map((s) => `${s.you ? "You get" : `${s.team} get`}: ${s.gets.map((g) => [g.name, g.club, g.pos, g.salary, g.years].filter(Boolean).join(", ")).join("; ") || "nothing"}`).join("\n")
    : null;
  const text = [
    context || null,
    n.lead.map((r) => r.text).join(""),
    ...n.more,
    dealText,
    n.note ? `${n.note.label} ${n.note.text}` : null,
    `${n.button.label}: ${buttonUrl}`,
    n.foot,
    unsub ? `${why}\n${unsubLabel}: ${unsub}` : null,
  ].filter(Boolean).join("\n\n");
  return { subject: `${n.subject}${opts.subjectTag ?? ""}`, html, text };
}
