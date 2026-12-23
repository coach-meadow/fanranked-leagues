/**
 * A player's height, weight and the side he bats and throws from: the one read of MLB's people record into those four
 * facts, and the one way they print on a player card. Pure; safe for client and server.
 */

export interface PlayerBio {
  /** As MLB writes it, `6' 2"`. */
  height: string | null;
  /** Pounds. */
  weight: number | null;
  bats: "L" | "R" | "S" | null;
  throws: "L" | "R" | null;
}

const SIDES = new Set(["L", "R", "S"]);

/** The four facts off one statsapi `people[]` entry; null when it carries none of them. */
export function bioFromPerson(person: any): PlayerBio | null {
  if (!person || typeof person !== "object") return null;
  const height = typeof person.height === "string" && person.height.trim() ? person.height.trim() : null;
  const w = Number(person.weight);
  const weight = Number.isFinite(w) && w > 0 ? Math.round(w) : null;
  const b = String(person.batSide?.code ?? "").toUpperCase();
  const t = String(person.pitchHand?.code ?? "").toUpperCase();
  const bats = SIDES.has(b) ? (b as PlayerBio["bats"]) : null;
  const throws = t === "L" || t === "R" ? t : null;
  if (height == null && weight == null && bats == null && throws == null) return null;
  return { height, weight, bats, throws };
}

/** What sits between the header's facts. */
export const BIO_SEP = " | ";

/** Height as the header prints it, with no space inside: `6'4"`. */
function heightText(h: string): string {
  return h.replace(/\s+/g, "");
}

/**
 * The header's facts in order, each printed as it reads: `Age: 25.3`, `Bats/Throws: R/R`, `6'4" / 228`. `age` is the
 * already printed age (fmtAge), or null. A fact with nothing to show is left out; a side MLB did not give prints "-".
 */
export function bioFacts(age: string | null, bio: PlayerBio | null | undefined): string[] {
  const out: string[] = [];
  if (age) out.push(`Age: ${age}`);
  if (bio?.bats || bio?.throws) out.push(`Bats/Throws: ${bio.bats ?? "-"}/${bio.throws ?? "-"}`);
  const size = [bio?.height ? heightText(bio.height) : null, bio?.weight != null ? String(bio.weight) : null].filter(Boolean);
  if (size.length) out.push(size.join(" / "));
  return out;
}
