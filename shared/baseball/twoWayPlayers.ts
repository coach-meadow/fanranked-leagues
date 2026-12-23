/**
 * Two-way players (Ohtani) exist as TWO site entities — a hitter row ("… DH")
 * and a pitcher row ("… SP") — because ranking sources and Yahoo/Fantrax list
 * them separately. But MLB/Savant/FanGraphs feeds key everything to ONE
 * person, so every id-based resolution point must be TYPE-AWARE or data lands
 * on the wrong entity.
 *
 * Convention, enforced by the helpers here:
 *   - the DH entity owns the BAT (hitter stats, hitter projections)
 *   - the SP entity owns the ARM (pitcher stats, pitcher projections)
 *   - platform records that name a side ("(Batter)", "-P") keep their side;
 *     records for the combined person (ESPN's single Ohtani) apply to BOTH.
 *
 * Adding a future two-way player = one entry in TWO_WAY_PLAYERS.
 */

export interface TwoWayPlayer {
  label: string;
  mlbamId: string;
  fangraphsId: string | null;
  hitterId: string;
  hitterName: string;
  pitcherId: string;
  pitcherName: string;
}

export const TWO_WAY_PLAYERS: TwoWayPlayer[] = [
  {
    label: "Shohei Ohtani",
    mlbamId: "660271",
    fangraphsId: "19755",
    hitterId: "a122dbdd-c93f-43e7-8212-d35572dd8252",
    hitterName: "Shohei Ohtani DH",
    pitcherId: "2e1b29fe-b58d-4acc-a1e4-0478af795408",
    pitcherName: "Shohei Ohtani SP",
  },
];

/**
 * The words that end a two-way record's name after the player's own: the side markers the registry's records carry
 * ("Shohei Ohtani DH", "Shohei Ohtani SP"), plus RP and P, the other pitcher tags a record could take. A short label
 * reads them like a "Jr.": "Draft Ohtani", never "Draft DH" (shared/mockDraft/oddsView.ts lastName).
 */
export const TWO_WAY_NAME_MARKERS: ReadonlySet<string> = new Set([
  "DH", "SP", "RP", "P",
  ...TWO_WAY_PLAYERS.flatMap((t) => [t.hitterName, t.pitcherName].map((n) => n.slice(t.label.length).trim()).filter(Boolean)),
]);

const byAnyId = new Map<string, TwoWayPlayer>();
for (const t of TWO_WAY_PLAYERS) {
  byAnyId.set(t.hitterId, t);
  byAnyId.set(t.pitcherId, t);
  byAnyId.set(t.mlbamId, t);
  if (t.fangraphsId) byAnyId.set(t.fangraphsId, t);
}

/** The two-way entry for an internal/mlbam/fangraphs id, if any. */
export function twoWayFor(id: string | null | undefined): TwoWayPlayer | null {
  return id != null ? byAnyId.get(String(id)) ?? null : null;
}

/** Route an internal id to the correct side's entity. Non-two-way ids pass
 *  through untouched. */
export function routeTwoWayId(internalId: string | null, side: "hitter" | "pitcher"): string | null {
  const t = twoWayFor(internalId);
  if (!t) return internalId;
  return side === "hitter" ? t.hitterId : t.pitcherId;
}

/** The partner entity id (DH ↔ SP), or null when not two-way. */
export function twoWayPartnerId(internalId: string): string | null {
  const t = byAnyId.get(internalId);
  if (!t) return null;
  return internalId === t.hitterId ? t.pitcherId : internalId === t.pitcherId ? t.hitterId : null;
}
