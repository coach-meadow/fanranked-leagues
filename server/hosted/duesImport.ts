/**
 * Task #22 pair: dues ledger ops (D11) + league import from an existing
 * synced connection (FR-IMP-1/2, accelerated per D4).
 *
 * Dues: the ledger + manual mark-paid path is fully functional now.
 *
 * Import: the core takes a provider-agnostic SourceLeague so the same code
 * serves Yahoo/ESPN/Fantrax/CBS adapters AND the future CSV path. The prod
 * adapter builds SourceLeague from league_connections + roster snapshots.
 */
import { and, eq } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedDuesLedger } from "../../shared/models/hostedDues";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { seedIfEmpty } from "./rosterHistory";
import { notifyDuesPaid, notifyDuesPayment } from "./notifyEvents";
import { duesCollection } from "../../shared/hosted/duesCollection";
import { withImportedKeeperDefaults } from "../../shared/hosted/keeperCost";
import { withImportedJoinDefaults } from "../../shared/hosted/join";
import { leagueSettingsOf, lockLeagueSettings, requireLeague, teamIdsOf, teamRowsOf } from "./rows";
import { newClaimToken } from "./openSeats";


// ── Dues (D11) ───────────────────────────────────────────────────────────────

/** Per-team dues from settings.dues.perTeam { [franchiseId]: amount }; only finite, non-negative amounts count. */
export function perTeamDues(settings: any): Record<string, number> {
  const raw = settings?.dues?.perTeam;
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [id, v] of Object.entries(raw)) { const n = Number(v); if (Number.isFinite(n) && n >= 0) out[id] = Math.round(n * 100) / 100; }
  return out;
}

/** True when the league has dues to open: a flat amount or a per-team amount for any franchise. */
export function duesConfigured(settings: any): boolean {
  return Number(settings?.dues?.amount) > 0 || Object.keys(perTeamDues(settings)).length > 0;
}

/** Open a season's dues: one pending row per franchise at the league amount, or the team's own amount
 *. A team owing nothing gets a waived row so the season still
 *  lists every team.
 */
export async function openDuesSeason(db: HostedDb, leagueId: string, season: number, amount: number) {
  return db.transaction(async (tx) => {
    const league = await leagueSettingsOf(tx, leagueId);
    const s: any = league?.settings ?? {};
    const perTeam = perTeamDues(s);
    // No amount given: the league's saved flat amount applies.
    const flat = Number.isFinite(amount) && amount > 0 ? amount : Number(s.dues?.amount) > 0 ? Number(s.dues.amount) : 0;
    if (!(flat > 0) && Object.keys(perTeam).length === 0) throw err("bad_amount", "dues amount must be positive");
    const franchises = await teamRowsOf(tx, leagueId);
    if (franchises.length === 0) throw err("not_found", "league has no franchises");
    // The amount the season opened at becomes the league's flat amount, so clearing a team's own amount later
    // falls back to it. The rest of the section stays, so a new league's saved split (an empty one too, W002)
    // survives dues being opened here or at rollover.
    if (flat > 0 && Number(s.dues?.amount) !== flat) {
      await tx.update(hostedLeagues).set({ settings: { ...s, dues: { ...(s.dues ?? {}), amount: flat } }, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
    }
    let opened = 0;
    for (const f of franchises) {
      const own = perTeam[f.id] ?? flat;
      const inserted = await tx.insert(hostedDuesLedger).values({
        leagueId, franchiseId: f.id, season, amount: String(own), status: own > 0 ? "pending" : "waived",
      }).onConflictDoNothing().returning({ id: hostedDuesLedger.id });
      opened += inserted.length;
    }
    return { opened, total: franchises.length };
  });
}

/** Commissioner sets what each team owes. Saves settings.dues.perTeam and moves this season's open rows
 *  (pending or waived) to the new amount; a paid row keeps the amount that was paid. */
export async function setDuesAmounts(db: HostedDb, leagueId: string, season: number, amounts: Record<string, unknown>, actorUserId: string) {
  const clean: Record<string, number> = {};
  for (const [id, v] of Object.entries(amounts ?? {})) {
    if (v == null || v === "") continue;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 100_000) throw err("bad_amount", "each team's dues must be 0 to 100000");
    clean[id] = Math.round(n * 100) / 100;
  }
  return db.transaction(async (tx) => {
    const franchises = await teamIdsOf(tx, leagueId);
    const known = new Set(franchises.map((f: any) => String(f.id)));
    for (const id of Object.keys(clean)) if (!known.has(id)) throw err("not_found", "that team is not in this league");
    const league = await lockLeagueSettings(tx, leagueId);
    if (!league) throw err("not_found", "league not found");
    const s: any = league.settings ?? {};
    const perTeam = { ...perTeamDues(s) };
    for (const [id, n] of Object.entries(clean)) perTeam[id] = n;
    // Explicit blanks in the request drop the override so the flat amount applies again.
    for (const [id, v] of Object.entries(amounts ?? {})) if ((v == null || v === "") && known.has(id)) delete perTeam[id];
    await tx.update(hostedLeagues).set({ settings: { ...s, dues: { ...(s.dues ?? {}), perTeam } }, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
    let updated = 0;
    const flat = Number(s.dues?.amount) > 0 ? Number(s.dues.amount) : 0;
    const rows = await tx.select().from(hostedDuesLedger).where(and(eq(hostedDuesLedger.leagueId, leagueId), eq(hostedDuesLedger.season, season)));
    for (const row of rows) {
      if (!(row.franchiseId in (amounts ?? {}))) continue;
      if (row.status === "paid" || row.status === "refunded") continue;
      const own = perTeam[row.franchiseId] ?? flat;
      const status = own > 0 ? (row.status === "waived" && Number(row.amount) === 0 ? "pending" : row.status) : "waived";
      await tx.update(hostedDuesLedger).set({ amount: String(own), status }).where(eq(hostedDuesLedger.id, row.id));
      updated++;
    }
    await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "dues_amounts", payload: { season, amounts: clean, updated } });
    return { perTeam, updated };
  });
}

export type DuesStatus = "pending" | "paid" | "refunded" | "waived";

/** Commissioner marks a row waived (nothing owed), refunded (paid, then returned; a record only, no money
 *  moves) or back to pending (undo a mark).
 */
export async function setDuesStatus(db: HostedDb, leagueId: string, franchiseId: string, season: number, to: "waived" | "refunded" | "pending", actorUserId: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(hostedDuesLedger).where(and(
      eq(hostedDuesLedger.leagueId, leagueId), eq(hostedDuesLedger.franchiseId, franchiseId), eq(hostedDuesLedger.season, season),
    ));
    if (!row) throw err("not_found", "no dues row for this franchise/season");
    const from = row.status as DuesStatus;
    if (from === to) return { changed: false, status: to };
    if (to === "waived" && from !== "pending") throw err("bad_state", "only unpaid dues can be waived");
    if (to === "refunded" && from !== "paid") throw err("bad_state", "only paid dues can be refunded");
    const patch: any = { status: to };
    if (to === "pending") {
      patch.method = null; patch.stripeRef = null; patch.paidAt = null;
      // Undo starts the row over: any part payments recorded against it clear too.
      const league = await lockLeagueSettings(tx, leagueId);
      const s: any = league?.settings ?? {};
      if (s.dues?.partial && row.id in s.dues.partial) {
        const partial = { ...s.dues.partial }; delete partial[row.id];
        await tx.update(hostedLeagues).set({ settings: { ...s, dues: { ...s.dues, partial } }, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
      }
    }
    await tx.update(hostedDuesLedger).set(patch).where(eq(hostedDuesLedger.id, row.id));
    const action = to === "waived" ? "dues_waived" : to === "refunded" ? "dues_refunded" : "dues_undone";
    await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action, payload: { franchiseId, season, from, to, amount: Number(row.amount), method: row.method ?? null } });
    return { changed: true, status: to };
  });
}

/** Part of the dues, paid. The ledger has no paid-amount column, so the running total lives at
 *  settings.dues.partial[ledgerRowId]. Reaching the full amount marks the row paid. */
export async function recordDuesPayment(db: HostedDb, leagueId: string, franchiseId: string, season: number, amount: number, actorUserId: string) {
  if (!(Number.isFinite(amount) && amount > 0)) throw err("bad_amount", "a payment must be more than zero");
  const paid = Math.round(amount * 100) / 100;
  const done = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(hostedDuesLedger).where(and(
      eq(hostedDuesLedger.leagueId, leagueId), eq(hostedDuesLedger.franchiseId, franchiseId), eq(hostedDuesLedger.season, season),
    ));
    if (!row) throw err("not_found", "no dues row for this franchise/season");
    if (row.status !== "pending") throw err("bad_state", "only unpaid dues take a payment");
    const league = await lockLeagueSettings(tx, leagueId);
    const s: any = league?.settings ?? {};
    const partial = { ...((s.dues?.partial as Record<string, number>) ?? {}) };
    const total = Math.round(((Number(partial[row.id]) || 0) + paid) * 100) / 100;
    partial[row.id] = total;
    await tx.update(hostedLeagues).set({ settings: { ...s, dues: { ...(s.dues ?? {}), partial } }, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
    await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "dues_payment", payload: { franchiseId, season, paid, total, of: Number(row.amount) } });
    return { total, of: Number(row.amount), rowId: row.id };
  });
  const complete = done.total >= done.of - 0.001;
  if (complete) await markDuesPaid(db, leagueId, franchiseId, season, "manual", actorUserId);
  else await notifyDuesPayment(db, leagueId, franchiseId, season, paid, done.total, done.of);
  return { paid, total: done.total, of: done.of, complete };
}

export async function markDuesPaid(
  db: HostedDb,
  leagueId: string,
  franchiseId: string,
  season: number,
  method: "manual" | "stripe" | "partner",
  actorUserId: string,
  stripeRef?: string,
) {
  const out = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(hostedDuesLedger).where(and(
      eq(hostedDuesLedger.leagueId, leagueId),
      eq(hostedDuesLedger.franchiseId, franchiseId),
      eq(hostedDuesLedger.season, season),
    ));
    if (!row) throw err("not_found", "no dues row for this franchise/season");
    if (row.status === "paid") return { alreadyPaid: true };
    await tx.update(hostedDuesLedger).set({
      status: "paid", method, stripeRef: stripeRef ?? null, paidAt: new Date(clockNow()),
    }).where(eq(hostedDuesLedger.id, row.id));
    await tx.insert(hostedLeagueAudit).values({
      leagueId, actorUserId, action: "dues_paid", payload: { franchiseId, season, method },
    });
    return { alreadyPaid: false };
  });
  if (!out.alreadyPaid) await notifyDuesPaid(db, leagueId, franchiseId, season, method);
  return out;
}

/** Dollars a row has brought in: the full amount once paid, part payments while pending, nothing once
 *  refunded or waived. */
export function paidAmountOf(row: { id: string; status: string; amount: any }, partial: Record<string, unknown> | null | undefined): number {
  if (row.status === "paid") return Number(row.amount);
  if (row.status === "pending") return Math.min(Number(row.amount), Number(partial?.[row.id]) || 0);
  return 0;
}

export async function duesSummary(db: HostedDb, leagueId: string, season: number) {
  const raw = await db
    .select()
    .from(hostedDuesLedger)
    .where(and(eq(hostedDuesLedger.leagueId, leagueId), eq(hostedDuesLedger.season, season)));
  const league = await leagueSettingsOf(db, leagueId);
  const partial = (league?.settings as any)?.dues?.partial ?? {};
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const rows = raw.map((r: any) => ({ ...r, paidAmount: r2(paidAmountOf(r, partial)) }));
  return {
    /** Pay by card is on offer only when the league has a payout account (createDuesCheckout needs the same id). */
    cardPayments: !!(league?.settings as any)?.dues?.stripeAccountId,
    /** Who collects (the commissioner here, or the treasury partner) and the partner's pay link. */
    collection: duesCollection(league?.settings),
    total: rows.length,
    paid: rows.filter((r: any) => r.status === "paid").length,
    pending: rows.filter((r: any) => r.status === "pending").length,
    waived: rows.filter((r: any) => r.status === "waived").length,
    refunded: rows.filter((r: any) => r.status === "refunded").length,
    collected: r2(rows.reduce((s: number, r: any) => s + r.paidAmount, 0)),
    /** What the season should bring in: every row still owed or paid; waived and refunded rows owe nothing. */
    expected: r2(rows.filter((r: any) => r.status === "pending" || r.status === "paid").reduce((s: number, r: any) => s + Number(r.amount), 0)),
    rows,
  };
}

export interface DuesCheckoutInput {
  leagueId: string;
  franchiseId: string;
  season: number;
  successUrl: string;
  cancelUrl: string;
}

/** Stripe Connect dues checkout (C9, PRD §8: destination charges — the
 *  money lands on the LEAGUE's connected account, never FanRanked's balance
 *  sheet). Fully env-gated: without STRIPE_SECRET_KEY it throws the same
 *  dues_stripe_unconfigured the UI already handles; with the key but no
 *  league payout account it tells the commissioner what to connect. The
 *  webhook (hosted.routes.ts) marks the row paid on completion. */
export async function createDuesCheckout(db?: HostedDb, input?: DuesCheckoutInput): Promise<{ url: string }> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || !db || !input) {
    throw err("dues_stripe_unconfigured",
      "Stripe Connect dues checkout needs account setup (Connect destination charges). Use manual mark-paid meanwhile.");
  }
  const league = await requireLeague(db, input.leagueId);
  const destination = (league.settings as any)?.dues?.stripeAccountId;
  if (!destination) {
    throw err("dues_no_payout_account",
      "The commissioner hasn't connected a payout account for this league yet.");
  }
  const [row] = await db.select().from(hostedDuesLedger).where(and(
    eq(hostedDuesLedger.leagueId, input.leagueId),
    eq(hostedDuesLedger.franchiseId, input.franchiseId),
    eq(hostedDuesLedger.season, input.season),
  ));
  if (!row) throw err("not_found", "no dues row for this franchise/season");
  if (row.status === "paid") throw err("already_paid", "these dues are already paid");

  const Stripe = (await import("stripe")).default;
  const stripe = new Stripe(key);
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: [{
      quantity: 1,
      price_data: {
        currency: "usd",
        unit_amount: Math.round(Number(row.amount) * 100),
        product_data: { name: `${league.name}: ${input.season} league dues` },
      },
    }],
    payment_intent_data: { transfer_data: { destination } },
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    metadata: {
      kind: "hosted_dues",
      leagueId: input.leagueId,
      franchiseId: input.franchiseId,
      season: String(input.season),
    },
  });
  if (!session.url) throw err("stripe_error", "Stripe did not return a checkout URL");
  return { url: session.url };
}

// ── Import from an existing league (FR-IMP-1/2) ──────────────────────────────

export interface SourceTeam {
  name: string;
  externalId?: string;
  /** FanRanked player ids already matched by the sync layer. */
  playerIds: string[];
  /** Set when the sync layer knows which FanRanked user manages this team. */
  userId?: string | null;
}

export interface SourceLeague {
  name: string;
  leagueType: "dynasty" | "keeper" | "redraft";
  scoringFormat: "roto_5x5" | "h2h_categories" | "h2h_points" | "points";
  teams: SourceTeam[];
  provider: string;
  sourceConnectionId?: string;
}

/** Create a hosted league pre-filled from a source league: franchises named
 *  and ordered like the source, current rosters imported, provenance kept. */
export async function createLeagueFromSource(
  db: HostedDb,
  source: SourceLeague,
  commissionerUserId: string,
  seasonYear: number,
  opts: { trustUserIds?: boolean } = {}
) {
  if (source.teams.length < 2) throw err("too_small", "source league has fewer than 2 teams");
  return db.transaction(async (tx) => {
    const [league] = await tx.insert(hostedLeagues).values({
      name: source.name.slice(0, 80),
      leagueType: source.leagueType,
      commissionerUserId,
      teamCount: source.teams.length,
      seasonYear,
      state: "setup",
      inviteCode: newClaimToken(),
      // A league brought over saves the late keeper rule imports start on (keeperCost.withImportedKeeperDefaults).
      // and, brought over with its players, fills by claim link only (join.withImportedJoinDefaults).
      settings: withImportedJoinDefaults(withImportedKeeperDefaults({
        scoring: { format: source.scoringFormat },
        importedFrom: { provider: source.provider, connectionId: source.sourceConnectionId ?? null },
      }, source.leagueType), source.teams.some((t) => t.playerIds.length > 0)),
      sourceConnectionId: source.sourceConnectionId ?? null,
    }).returning();

    let importedPlayers = 0;
    const leagueSeen = new Set<string>();
    const franchises: any[] = [];
    for (let i = 0; i < source.teams.length; i++) {
      const t = source.teams[i];
      const [franchise] = await tx.insert(hostedFranchises).values({
        leagueId: league.id,
        name: t.name.slice(0, 60) || `Team ${i + 1}`,
        // Hardening plan 0.3: a request body seats only the caller; connection adapters that matched accounts pass trustUserIds.
        userId: (t.userId && (opts.trustUserIds || t.userId === commissionerUserId) ? t.userId : null) ?? (i === 0 && !source.teams.some((x) => x.userId) ? commissionerUserId : null),
        claimToken: newClaimToken(),
        draftPosition: i + 1,
      }).returning();
      franchises.push(franchise);
      for (const pid of t.playerIds) {
        // A new league has one copy of each player: the first team to list him keeps him, as the old one-owner index did.
        if (leagueSeen.has(pid)) continue;
        leagueSeen.add(pid);
        const inserted = await tx.insert(hostedRosters).values({
          leagueId: league.id, franchiseId: franchise.id, playerId: pid,
          slot: "bench", acquiredVia: "commissioner",
        }).onConflictDoNothing().returning({ id: hostedRosters.id });
        importedPlayers += inserted.length;
      }
    }
    // Roster history (plan 1.1): open a stint for every imported row now, so the
    // first add or drop does not start the ledger with a single entry.
    await seedIfEmpty(tx, league.id).catch(() => false);
    await tx.insert(hostedLeagueAudit).values({
      leagueId: league.id, actorUserId: commissionerUserId, action: "league_imported",
      payload: { provider: source.provider, teams: source.teams.length, importedPlayers },
    });
    return { league, franchises, importedPlayers };
  });
}
