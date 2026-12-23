/**
 * Baseball news feed (dynasty build plan 5.3). MLB's public transactions
 * feed carries every roster move: IL placements and activations, trades,
 * signings, releases, options and recalls. Pure parsing and classification
 * here; the server fetches, filters to a league's players and adds live IL
 * status.
 */
export type NewsKind = "il" | "activated" | "trade" | "signed" | "released" | "optioned" | "recalled" | "claimed" | "injury" | "other";

export interface NewsItem {
  id: string;
  date: string;
  kind: NewsKind;
  mlbamId: number | null;
  playerName: string | null;
  team: string | null;
  text: string;
}

export const NEWS_KIND_LABEL: Record<NewsKind, string> = {
  il: "Injured list", activated: "Activated", trade: "Trade", signed: "Signed", released: "Released", optioned: "Optioned", recalled: "Recalled", claimed: "Claimed", injury: "Injury", other: "Roster move",
};

/** Sort transactions into the kinds a manager cares about. */
export function classifyTransaction(typeCode: string | null | undefined, typeDesc: string | null | undefined, description: string | null | undefined): NewsKind {
  const d = String(description ?? "").toLowerCase();
  const t = String(typeDesc ?? "").toLowerCase();
  const c = String(typeCode ?? "").toUpperCase();
  if (/injured list|(\b7|10|15|60)-day il\b/.test(d) && /(placed|transferred)/.test(d)) return "il";
  if (/activated .* from the/.test(d) || /reinstated/.test(d)) return "activated";
  if (c === "TR" || t.includes("trade") || /\btraded\b/.test(d)) return "trade";
  if (c === "OPT" || t.includes("optioned") || /\boptioned\b/.test(d)) return "optioned";
  if (c === "REC" || t.includes("recalled") || /\brecalled\b|selected the contract/.test(d)) return "recalled";
  if (c === "CLW" || t.includes("claimed") || /claimed off waivers/.test(d)) return "claimed";
  if (c === "REL" || c === "DFA" || t.includes("released") || t.includes("designated") || /\breleased\b|designated for assignment/.test(d)) return "released";
  if (c === "SFA" || c === "SGN" || t.includes("signed") || t.includes("free agent") || /\bsigned\b/.test(d)) return "signed";
  if (/injur|surgery|sore|strain|sprain/.test(d)) return "injury";
  return "other";
}

/** statsapi /transactions blob -> items, newest first. */
export function parseTransactions(blob: any): NewsItem[] {
  const list: any[] = Array.isArray(blob?.transactions) ? blob.transactions : [];
  const out: NewsItem[] = [];
  for (const t of list) {
    const description = String(t?.description ?? "").trim();
    if (!description) continue;
    const date = String(t?.date ?? t?.effectiveDate ?? "").slice(0, 10);
    out.push({
      id: String(t?.id ?? `${date}:${t?.person?.id ?? ""}:${t?.typeCode ?? ""}`),
      date,
      kind: classifyTransaction(t?.typeCode, t?.typeDesc, description),
      mlbamId: t?.person?.id != null ? Number(t.person.id) : null,
      playerName: t?.person?.fullName ?? null,
      team: t?.toTeam?.abbreviation ?? t?.toTeam?.name ?? t?.fromTeam?.abbreviation ?? t?.fromTeam?.name ?? null,
      text: description.replace(/\.$/, ""),
    });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** An IL status code from the roster feed, in words. */
export function ilWords(code: string | null | undefined, description: string | null | undefined): string {
  const c = String(code ?? "").toUpperCase();
  const m = /^D(\d+)/.exec(c);
  if (m) return `${m[1]}-day injured list`;
  if (c === "RA") return "injured list (rehab assignment)";
  if (description) return description;
  return "injured list";
}
