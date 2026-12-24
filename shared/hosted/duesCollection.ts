import { siteName } from "../../league-site/identity";
/**
 * How a league collects dues: the commissioner collects and tracks dues here
 * ("self", the default), or a treasury partner holds the money and the league links to it
 * ("partner"). FanRanked never takes or holds dues either way.
 *
 * Pure. Lives at settings.dues.collect + settings.dues.partnerUrl. Every screen that talks
 * about paying dues reads duesCollection() and the copy helpers below, so the partner's name
 * changes in one place (TREASURY_PARTNER_NAME) once a partnership is signed.
 */

/** The partner's display name. Generic on purpose until a deal is signed. */
export const TREASURY_PARTNER_NAME = "Treasury Partner";

export type DuesCollectMode = "self" | "partner";
export const DUES_COLLECT_MODES: DuesCollectMode[] = ["self", "partner"];
export const PARTNER_URL_MAX = 300;

export interface DuesCollection {
  mode: DuesCollectMode;
  /** The league's page on the partner's site, where members pay. Null until the commissioner adds it. */
  partnerUrl: string | null;
  partnerName: string;
  /** Partner mode with a link: members can be sent to pay. */
  canPayPartner: boolean;
}

/** A link is usable when it parses as an https URL. */
export function cleanPartnerUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s || s.length > PARTNER_URL_MAX) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function duesCollection(settings: any): DuesCollection {
  const d = settings?.dues ?? {};
  const mode: DuesCollectMode = d.collect === "partner" ? "partner" : "self";
  const partnerUrl = mode === "partner" ? cleanPartnerUrl(d.partnerUrl) : null;
  return { mode, partnerUrl, partnerName: TREASURY_PARTNER_NAME, canPayPartner: mode === "partner" && !!partnerUrl };
}

/** Settings validator for the two collection fields (called from the dues section validator). */
export function validateDuesCollection(v: any): string | null {
  if (v?.collect != null && !DUES_COLLECT_MODES.includes(v.collect)) return "dues.collect must be self or partner";
  if (v?.partnerUrl != null && v.partnerUrl !== "" && !cleanPartnerUrl(v.partnerUrl)) {
    return `the ${TREASURY_PARTNER_NAME} link must be an https:// web address`;
  }
  return null;
}

/** Ledger method for a payment the commissioner records: a partner league's payments happen on the partner. */
export function ledgerMethodFor(settings: any): "manual" | "partner" {
  return duesCollection(settings).mode === "partner" ? "partner" : "manual";
}

// ── Copy shared by the invite page, invite email, share card, Dues panel and reminders ──

/** The trust line under a league's dues. `commissioner` is a first name or null. */
export function duesTrustLine(c: DuesCollection, commissioner: string | null): string {
  if (c.mode === "partner") return `Dues are held by ${c.partnerName} until the season ends, not by ${siteName()} or the commissioner.`;
  return `Dues go to ${commissioner ?? "the commissioner"}, not ${siteName()}.`;
}

/** Short tag beside a dues amount, e.g. on the invite chip: "Held by Treasury Partner". Null for self-collected. */
export function duesHeldTag(c: DuesCollection): string | null {
  return c.mode === "partner" ? `Held by ${c.partnerName}` : null;
}

/** The pay button label. */
export function payButtonLabel(c: DuesCollection): string {
  return `Pay on ${c.partnerName}`;
}

/** How a member pays, in one sentence (Dues panel and reminder email). */
export function howToPayLine(c: DuesCollection): string {
  if (c.mode === "partner") {
    return c.partnerUrl
      ? `Pay on ${c.partnerName}. It holds the pot until the season ends.`
      : `This league collects on ${c.partnerName}. The commissioner will share the link.`;
  }
  return "Pay the commissioner directly; they mark you paid here.";
}

/** Status word for a paid ledger row. */
export function paidLabel(method: string | null | undefined): string {
  if (method === "partner") return `paid on ${TREASURY_PARTNER_NAME}`;
  if (method === "stripe") return "paid by card";
  return "paid";
}

/** What Remind Unpaid Teams did (prizeBoard.ts remindUnpaidDues), as the commissioner reads it. */
export function duesRemindLine(out: { sent: number; skipped: number }): string {
  if (out.sent) return `Reminder sent to ${out.sent} team${out.sent === 1 ? "" : "s"}`;
  return out.skipped ? "Those teams were just reminded" : "No claimed team still owes";
}

// ── Commissioner-side copy (setup wizard, Settings > Money, import review, rollover, admin) ──

/** The two ways to collect, as the commissioner picks them. */
export const DUES_COLLECT_CHOICES: { key: DuesCollectMode; label: string }[] = [
  { key: "self", label: "I'll Collect" },
  { key: "partner", label: TREASURY_PARTNER_NAME },
];

/**
 * Help under the dues amount. Who collects and how is said once, under Collect Dues With, which shows as soon as
 * there are dues, so this line does not repeat it.
 */
export const DUES_AMOUNT_HINT = "0 means no dues.";

/** Help under the partner link field. */
export const PARTNER_LINK_HINT = `Paste your league's page on ${TREASURY_PARTNER_NAME}. You can add it later under Settings > Money > Dues and Payouts.`;

/** Short admin label for who collects a league's dues. */
export function collectsLabel(settings: any): "You" | "Partner" {
  return duesCollection(settings).mode === "partner" ? "Partner" : "You";
}

/** The dues section fields for a collection choice: partner mode keeps a trimmed link when one was typed. */
export function collectionFields(mode: DuesCollectMode, partnerUrl: string): { collect: DuesCollectMode; partnerUrl?: string } {
  const url = partnerUrl.trim();
  return mode === "partner" ? { collect: "partner", ...(url ? { partnerUrl: url } : {}) } : { collect: "self" };
}

/** An imported or older league that charges dues but has never said who collects them. */
export function needsCollectionChoice(settings: any): boolean {
  return Number(settings?.dues?.amount) > 0 && settings?.dues?.collect == null;
}

/** What a member needs to pay a league's dues: the amount, who holds it and how to pay. Null when the
 *  league charges no dues. Rides on the league meta for the Welcome sheet. */
export interface MemberDues {
  amount: number;
  collect: DuesCollectMode;
  partnerUrl: string | null;
  held: string | null;
  howToPay: string;
  payLabel: string;
}

export function memberDues(settings: any): MemberDues | null {
  const amount = Number(settings?.dues?.amount);
  if (!(amount > 0)) return null;
  const c = duesCollection(settings);
  return { amount, collect: c.mode, partnerUrl: c.partnerUrl, held: duesHeldTag(c), howToPay: howToPayLine(c), payLabel: payButtonLabel(c) };
}

/** The footnote under the prize board's Paid marks. */
export function prizePaidNote(c: DuesCollection | null | undefined): string {
  if (c?.mode === "partner") return `Pay prizes on ${c.partnerName}, then mark them paid here.`;
  return "Paid is a record for the league; no money moves.";
}

/** "Held by Treasury Partner" for a league's rules, or "" when the commissioner collects. */
export function duesHeldRule(settings: any): string {
  return duesHeldTag(duesCollection(settings)) ?? "";
}

/** One sentence for the season-closed and champion emails of a league whose dues a treasury partner holds;
 *  null for every other league. */
export function payoutEmailLine(settings: any): string | null {
  if (!(Number(settings?.dues?.amount) > 0)) return null;
  const c = duesCollection(settings);
  return c.mode === "partner" ? `Payouts are paid on ${c.partnerName} once the league approves them.` : null;
}

// ── A dues ledger row as the Dues box prints it (moved from client DuesPanel.tsx so the app prints the same) ──

/** The word for a row that is not paid: due, waived, refunded. A paid row reads paidLabel(method). */
export const DUES_STATUS_WORD: Record<string, string> = { paid: "paid", pending: "due", waived: "waived", refunded: "refunded" };

/** A row's status as the Dues box prints it: "paid by card", "due", "waived". */
export function duesStatusLabel(status: string, method: string | null | undefined): string {
  return status === "paid" ? paidLabel(method) : DUES_STATUS_WORD[status] ?? status;
}

/** What a row still owes: the amount less part payments. Only a pending row owes anything. */
export function duesOwed(row: { status: string; amount: unknown; paidAmount?: unknown }): number {
  return row.status === "pending" ? Number(row.amount) - Number(row.paidAmount ?? 0) : 0;
}

type DuesCounts = { paid: number; total: number; waived?: number | null };
/** The teams with dues to pay: waived teams owe nothing, so they leave the count. */
export const duesOwingCount = (s: DuesCounts): number => s.total - (s.waived ?? 0);

/** "4 of 10 paid". */
export function duesPaidLine(s: DuesCounts): string {
  return `${s.paid} of ${duesOwingCount(s)} paid`;
}

/** The Dues list's order: yours first, then paid, settled (waived, refunded) and due, each by name. */
export function duesOrder<T extends { status: string; name: string; mine: boolean }>(rows: T[]): T[] {
  const rank = (s: string) => (s === "paid" ? 0 : s === "pending" ? 2 : 1);
  return [...rows].sort((a, b) => Number(b.mine) - Number(a.mine) || rank(a.status) - rank(b.status) || a.name.localeCompare(b.name));
}

/** The League tab's Dues card: who still owes first, then waived and refunded, then paid, each by name. */
export function duesDueFirst<T extends { status: string; name: string }>(rows: readonly T[]): T[] {
  const rank = (s: string) => (s === "pending" ? 0 : s === "paid" ? 2 : 1);
  return [...rows].sort((a, b) => rank(a.status) - rank(b.status) || a.name.localeCompare(b.name));
}

/** What a row on the card says: the word, and the dollars beside it (what is owed, or what was paid); a waived or
 *  refunded row has no dollars. */
export function duesTag(row: { status: string; amount: unknown; paidAmount?: unknown }): { word: string; dollars: number | null } {
  if (row.status === "pending") return { word: "Due", dollars: duesOwed(row) };
  if (row.status === "paid") return { word: "Paid", dollars: Number(row.amount) };
  const w = DUES_STATUS_WORD[row.status] ?? row.status;
  return { word: w.charAt(0).toUpperCase() + w.slice(1), dollars: null };
}
