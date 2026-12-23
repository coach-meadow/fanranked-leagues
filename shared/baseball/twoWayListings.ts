/** How another site lists a two-way player, one row or two, and which of our two rows (./twoWayPlayers.ts) that means for a synced team. Pure. */
import { twoWayFor, twoWayPartnerId } from "./twoWayPlayers";

/** Route an {id, name} record; returns the same object when not two-way. */
export function routeTwoWayRecord<T extends { id: string; name: string }>(rec: T, side: "hitter" | "pitcher"): T {
  const t = twoWayFor(rec.id);
  if (!t) return rec;
  return side === "hitter"
    ? { ...rec, id: t.hitterId, name: t.hitterName }
    : { ...rec, id: t.pitcherId, name: t.pitcherName };
}

/** The site name of one side's record ("Shohei Ohtani DH", "Shohei Ohtani SP"), or null for any other id. */
export function twoWaySideName(internalId: string): string | null {
  const t = twoWayFor(internalId);
  if (!t) return null;
  return internalId === t.hitterId ? t.hitterName : internalId === t.pitcherId ? t.pitcherName : null;
}

/** Does a scraped platform name pin a specific side? ("Shohei Ohtani
 *  (Pitcher)", "Shohei Ohtani-P", Fantrax "Ohtani-H, Shohei", "… SP") —
 *  side-pinned records must NOT be mirrored to the partner entity, and a
 *  side-pinned roster row means the league splits the player (the other
 *  side may legitimately be a free agent there). */
export function scrapedNamePinsSide(scrapedName: string | null | undefined): boolean {
  if (!scrapedName) return false;
  return /\((batter|hitter|pitcher)\)|-[hpb]\b|\b(dh|sp)\b/i.test(scrapedName.trim());
}

/** A host's record of one side of a two-way player: the record links to a registry player and its name pins a side
 *  (Yahoo "Shohei Ohtani (Batter)", Fantrax "Shohei Ohtani-H"). One such roster row or draft pick means the league
 *  lists the sides as separate players, so the other side can be a free agent or still on the board there; a host
 *  that lists him once ("Shohei Ohtani") never gives one. */
export function namesTwoWaySide(playerId: unknown, name: string | null | undefined): boolean {
  return !!playerId && !!twoWayFor(String(playerId)) && scrapedNamePinsSide(name);
}

/** How a synced league lists its two-way players: "two" as separate players, one per side, or "one", the person once. */
export type TwoWayListing = "one" | "two";

/**
 * How a league lists its two-way players, from its roster rows or picks: "two" once any row names a side
 * (namesTwoWaySide), else "one". The read is league-wide: one side-pinned row anywhere means the other side can be
 * another team's or a free agent.
 */
export function twoWayListing(rows: Iterable<{ playerId: unknown; playerName: string | null | undefined }>): TwoWayListing {
  for (const r of Array.from(rows)) if (namesTwoWaySide(r.playerId, r.playerName)) return "two";
  return "one";
}

/**
 * Where a league lists a two-way player once, the side it did not link him to goes on the same team: each row holding
 * one side of a registry player whose other side no row holds, with that other side's id. A caller calls it only for
 * a league listing him once (twoWayListing "one"). `mirrors` leaves a row out (a per-row name check) while its id still
 * counts as held. Every holder row gets its own pair, so a doubled row gives a doubled partner; a caller keyed by id
 * keeps the first. Pure.
 */
export function twoWayPartnerRows<T>(
  rows: readonly T[],
  idOf: (row: T) => unknown,
  mirrors: (row: T) => boolean = () => true,
): { row: T; partnerId: string }[] {
  const held = new Set<string>();
  for (const r of rows) { const id = idOf(r); if (id) held.add(String(id)); }
  const out: { row: T; partnerId: string }[] = [];
  for (const row of rows) {
    const id = idOf(row);
    const partnerId = id ? twoWayPartnerId(String(id)) : null;
    if (partnerId && !held.has(partnerId) && mirrors(row)) out.push({ row, partnerId });
  }
  return out;
}

/**
 * The records that stand for both sides of a two-way player: where the league lists him once (twoWayListing), each
 * row's id whose other side no row holds (twoWayPartnerRows), with that other side's id, and the other way round, so a
 * view that shows him on either record (a synced row on the side the host linked, the Players board on his hitter
 * record) prices it on both. The other side is held by no row, so a view of synced rows never meets it. Empty for a
 * league listing him twice. Read league-wide, once per read; twoWayRowDollars prices each row on it. Pure.
 */
export function oneRowTwoWayPartners(rows: readonly { playerId: string | null; playerName: string | null }[]): Map<string, string> {
  if (twoWayListing(rows) === "two") return new Map();
  return new Map(twoWayPartnerRows(rows, (r) => r.playerId).flatMap(({ row, partnerId }) => [
    [String(row.playerId), partnerId] as [string, string],
    [partnerId, String(row.playerId)] as [string, string],
  ]));
}

/**
 * One roster row's dollars where the row stands for both sides of a two-way player (oneRowTwoWayPartners): his bat's
 * and his arm's together, so a view that shows him once shows all he is worth. `own` is the row's figure as the view
 * already reads it, `dollarsOf` reads the other side's record the same way. Any other row keeps `own`. Null only when
 * neither side is priced; the sum is to the tenth. Pure.
 */
export function twoWayRowDollars(
  id: string | null,
  own: number | null,
  partners: ReadonlyMap<string, string>,
  dollarsOf: (id: string) => number | null,
): number | null {
  const partner = id ? partners.get(id) : undefined;
  if (!partner) return own;
  const other = dollarsOf(partner);
  if (own == null && other == null) return null;
  return Math.round(((own ?? 0) + (other ?? 0)) * 10) / 10;
}

/**
 * A synced league's teams with, where the league lists a two-way player once (twoWayListing), the side the host did not
 * link him to added on the same team (twoWayPartnerRows), built by `partner` from the row that holds him. Teams of a
 * league listing him twice come back as they were. The listing and who already holds a side are the league's, so when
 * `teams` is only some of them (one member's team), `elsewhere` carries the other teams' rows (only rows on a registry
 * player matter there). Pure.
 */
export function teamsWithTwoWayPartners<P extends { playerId: string | null; playerName: string | null }>(
  teams: readonly (readonly P[])[],
  partner: (row: P, partnerId: string) => P,
  elsewhere: readonly { playerId: string | null; playerName: string | null }[] = [],
): P[][] {
  const out = teams.map((t) => [...t]);
  const rows: { team: number; row: { playerId: string | null; playerName: string | null } }[] = [
    ...teams.flatMap((t, team) => t.map((row) => ({ team, row }))),
    ...elsewhere.map((row) => ({ team: -1, row })),
  ];
  if (twoWayListing(rows.map((r) => r.row)) === "two") return out;
  for (const { row, partnerId } of twoWayPartnerRows(rows, (r) => r.row.playerId)) {
    if (row.team >= 0) out[row.team].push(partner(row.row as P, partnerId));
  }
  return out;
}
