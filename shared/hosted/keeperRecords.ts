/**
 * Fix Keeper Records: the commissioner corrects one rostered player's
 * keeper facts by hand: his round, seasons kept in a row and in all, and his price where the league prices keepers
 * by the last price paid. Pure rules: which fields a league shows, the checks, the entry a fix writes, and the words.
 * server/hosted/keeperRecords.ts reads the records and runs the fix; the website's Settings > Offseason > Fix Keeper
 * Records and the app's commissioner route both call it.
 */
import { resolveKeeperSettings, type LedgerEntry } from "./keeperCost";
import { plural } from "../words";

export const KEEPER_ROUND_MAX = 60;
export const KEEPER_SEASONS_MAX = 30;
export const KEEPER_PRICE_MAX = 100_000;
export const KEEPER_FIX_REASON_MAX = 200;

/** What a fix sets. `price` undefined leaves the price; null clears it. */
export interface LedgerOverride { round: number | null; kept: number; keptTotal?: number | null; price?: number | null }

/** Which price a fix sets: the last price paid, or (after the keeper deadline froze one) this season's keeper price. */
export type KeeperPriceField = "paid" | "locked";

export const priceFieldOf = (entry: Pick<LedgerEntry, "lockedPrice"> | null | undefined): KeeperPriceField => (entry?.lockedPrice != null ? "locked" : "paid");

export const KEEPER_PRICE_FIELDS: Record<KeeperPriceField, { label: string; hint: string }> = {
  paid: { label: "Price Paid", hint: "What he was last bought for. Keeping him adds the league's raise to it." },
  locked: { label: "Keeper Price", hint: "Frozen at the keeper deadline for this season's auction. Next season's raise starts from it." },
};

/** The fields a league's keeper records carry: the round in a pick league, the price where keepers cost the last price paid. */
export interface KeeperRecordFields { round: boolean; price: boolean; priceNote: string | null }

export function keeperRecordFields(settings: unknown): KeeperRecordFields {
  const rules = resolveKeeperSettings(settings);
  const price = rules.costType === "salary" && rules.priceBasis === "last_price";
  const priceNote = rules.costType === "salary" && !price ? "This league's salaries are set on the Cap Sheet." : null;
  return { round: rules.costType === "pick", price, priceNote };
}

/** One rostered player's keeper record, as the fix screen lists it (GET /keepers/ledger, the app's /commish/keeper-records). */
export interface KeeperRecord {
  playerId: string;
  name: string;
  mlbTeam: string | null;
  positions: string[];
  franchiseId: string;
  teamName: string;
  /** The round he costs from (his round at the last draft, a keeper slot's round, or a commissioner's). */
  round: number | null;
  /** Seasons kept in a row, and in all. */
  kept: number;
  keptTotal: number;
  /** The price a fix sets (priceField says which); null where none is stored. */
  price: number | null;
  priceField: KeeperPriceField;
  /** The commissioner set these facts by hand last. */
  fixed: boolean;
  /** "Round 5 · Kept 1 Season in a Row, 2 in All · Price Paid $12". */
  line: string;
}

export interface KeeperRecordsRead {
  /** The league keeps players (a keeper count, or a dynasty salary league's releases); false: the screen does not apply. */
  applies: boolean;
  fields: KeeperRecordFields;
  help: string;
  teams: { id: string; name: string }[];
  players: KeeperRecord[];
}

/** The help line over the screen. */
export const KEEPER_RECORDS_HELP = "Correct a player's keeper facts when they came over wrong: the round he costs, how many seasons he has been kept, and his price. Each fix is written to the commissioner log.";

const whole = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** Why a fix cannot be saved, or null. */
export function keeperFixProblem(input: { round: unknown; kept: unknown; keptTotal?: unknown; price?: unknown; reason?: unknown }, fields: KeeperRecordFields): string | null {
  if (input.round != null && !whole(input.round, 1, KEEPER_ROUND_MAX)) return `round must be 1 to ${KEEPER_ROUND_MAX}, or empty for a pickup`;
  if (!whole(input.kept, 0, KEEPER_SEASONS_MAX)) return `seasons kept must be 0 to ${KEEPER_SEASONS_MAX}`;
  if (input.keptTotal != null && !whole(input.keptTotal, 0, KEEPER_SEASONS_MAX)) return `seasons kept in all must be 0 to ${KEEPER_SEASONS_MAX}`;
  if (input.keptTotal != null && (input.keptTotal as number) < (input.kept as number)) return "seasons kept in all cannot be fewer than seasons kept in a row";
  if (input.price !== undefined && input.price !== null) {
    if (!fields.price) return fields.priceNote ?? "This league's keepers do not cost a price.";
    const p = input.price;
    if (!(typeof p === "number" && Number.isFinite(p) && p >= 0 && p <= KEEPER_PRICE_MAX && Math.round(p * 100) === p * 100)) return `price must be 0 to ${KEEPER_PRICE_MAX}, in dollars and cents`;
  }
  if (input.reason != null && (typeof input.reason !== "string" || input.reason.length > KEEPER_FIX_REASON_MAX)) return `the reason must be ${KEEPER_FIX_REASON_MAX} characters or fewer`;
  return null;
}

/** The entry a fix writes: the round and seasons set, the rest of the entry (the price included) kept. */
export function overrideEntry(prev: LedgerEntry | null, patch: LedgerOverride, season: number, at: string): LedgerEntry {
  const kept = Math.max(0, Math.min(KEEPER_SEASONS_MAX, patch.kept | 0));
  const keptTotal = Math.max(kept, Math.min(KEEPER_SEASONS_MAX, Number(patch.keptTotal ?? prev?.keptTotal ?? kept) || 0));
  let price = prev?.price ?? null;
  let lockedPrice = prev?.lockedPrice ?? null;
  if (patch.price !== undefined) {
    if (priceFieldOf(prev) === "locked") lockedPrice = patch.price; else price = patch.price;
  }
  return {
    via: prev?.via ?? "commissioner", round: patch.round, season: prev?.season ?? season,
    kept, keptTotal, lockedRound: null, at, source: "commissioner",
    ...(price != null ? { price } : {}), ...(lockedPrice != null ? { lockedPrice } : {}),
  };
}

const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** One player's record in words: "Round 5 · Kept 1 Season in a Row, 2 in All · Price Paid $12". */
export function keeperRecordLine(r: { round: number | null; kept: number; keptTotal: number; price: number | null; priceField: KeeperPriceField }, fields: KeeperRecordFields): string {
  const parts: string[] = [];
  if (fields.round) parts.push(r.round != null ? `Round ${r.round}` : "No Round");
  parts.push(`Kept ${plural(r.kept, "Season")} in a Row, ${r.keptTotal} in All`);
  if (fields.price) parts.push(r.price != null ? `${KEEPER_PRICE_FIELDS[r.priceField].label} ${money(r.price)}` : `No ${KEEPER_PRICE_FIELDS[r.priceField].label}`);
  return parts.join(" · ");
}

/** The commissioner log's sentence for a fix. */
export function keeperFixLogText(p: any, player: string | null, team: string | null): string {
  const who = `${player ?? "a player"}${team ? ` (${team})` : ""}`;
  const parts = [p?.round != null ? `round ${p.round}` : "no round", `kept ${plural(Number(p?.kept) || 0, "season")} in a row and ${Number(p?.keptTotal) || 0} in all`];
  if (p?.price != null) parts.push(`${p?.priceField === "locked" ? "keeper price" : "price paid"} ${money(Number(p.price))}`);
  else if (p?.priceCleared) parts.push("price cleared");
  return `Keeper record fixed for ${who}: ${parts.join(", ")}${p?.reason ? ` (${p.reason})` : ""}`;
}
