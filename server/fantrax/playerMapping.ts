import { namesakeStanding } from "@shared/baseball/playerLevels";
import { db } from "../db";
import { players, playerNameMappings } from "@shared/schema";
import { sql } from "drizzle-orm";
import { TWO_WAY_PLAYERS } from "../lib/twoWayPlayers";
import { sameFirstNameFamily } from "./firstNames";
import { stripGenerationalSuffix } from "@shared/normalizeName";
import { normalizeMlbTeam } from "../providers/normalize";
import { stampedRead } from "../lib/stampedRead";

export type PlayerRecord = typeof players.$inferSelect;

// Same aliases used by the scraper system (BaseScraper.ts)
// New mappings should go in the DB via Admin UI; these are fallbacks.
const NAME_ALIASES: Record<string, string> = {
  "zachary neto": "zach neto",
  "cameron schlittler": "cam schlittler",
  "j.d. martinez": "jd martinez",
  "a.j. puk": "aj puk",
  "j.p. crawford": "jp crawford",
  "j.t. realmuto": "jt realmuto",
  "c.j. abrams": "cj abrams",
  "peter fairbanks": "pete fairbanks",
  "matt boyd": "matthew boyd",
  "sung mun song": "sungmun song",
  "michael burrows": "mike burrows",
  "joseph made": "jesus made",
  "jonathan griffin": "konnor griffin",
  "j.j. wetherholt": "jj wetherholt",
  "kevin mcgonigle": "kevin mcgonigle",
  "leo de vries": "leodalis de vries",
  "jake latz": "jacob latz",
  "sebastian walcott": "sebastian walcott",
  "samuel basallo": "samuel basallo",
  "bubba chandler": "bubba chandler",
  "carson benge": "carson benge",
  "colt emerson": "colt emerson",
  "bryce eldridge": "bryce eldridge",
  "trey yesavage": "trey yesavage",
  "nolan mclean": "nolan mclean",
  "aidan miller": "aidan miller",
  "pete crow armstrong": "pete crow-armstrong",
  "joshua lowe": "josh lowe",
  "shohei ohtani batter": "shohei ohtani dh",
  "shohei ohtani pitcher": "shohei ohtani sp",
};

/**
 * Normalize a player name for matching.
 * Strips accents, suffixes (Jr/Sr/II/III/IV), and non-alphanumeric chars.
 * Deliberately NOT `@shared/normalizeName`'s `normalizeNameKey` (G1 corpus
 * check, 2 diffs on its inputs): this keeps DIGITS ("San Francisco 49ers"
 * team entities) and strips the suffix BEFORE punctuation, so the roster
 * form "Ritchie, J.R." stays "ritchie jr" instead of collapsing to "ritchie".
 */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // strip accents (é → e, ó → o)
    // strip suffixes (END only: "JR Ritchie" STARTS with one). The match starts only where a whitespace run starts
    // (the leftmost match always does), so a long run of spaces is scanned once, not once per space.
    .replace(/(?<!\s)\s+(jr|sr|ii|iii|iv)\.?$/i, "")
    .replace(/[^a-z0-9\s]/g, "") // strip non-alphanumeric (keep spaces)
    .replace(/\s+/g, " ")
    .trim();
}

/** Strip suffixes (jr, sr, etc.) but keep spaces (shared helper, G1). */
export function stripSuffix(name: string): string {
  return stripGenerationalSuffix(name);
}

/** Read-only: buildPlayerNameMap hands the same map to every caller. */
export interface PlayerNameMap {
  /** normalized name (no spaces) -> PlayerRecord */
  byNormalized: ReadonlyMap<string, PlayerRecord>;
  /** exact lowercase name -> PlayerRecord */
  byExact: ReadonlyMap<string, PlayerRecord>;
  /** "last, first" lowercase -> PlayerRecord */
  byLastFirst: ReadonlyMap<string, PlayerRecord>;
  /** first + last name only -> PlayerRecord (for fuzzy fallback) */
  byFirstLast: ReadonlyMap<string, PlayerRecord>;
  /** DB name mappings: normalized scraped name -> PlayerRecord */
  byDbMapping: ReadonlyMap<string, PlayerRecord>;
  /** normalized surname (everything after the first name, no spaces) ->
   *  candidates, for the guarded first-name-prefix fallback */
  bySurname: ReadonlyMap<string, readonly PlayerRecord[]>;
  /** normalized full name (no spaces) -> ALL same-name records. The
   *  single-record maps above can hold only one "Jake Bennett"; when the
   *  position hint rejects that one, this map offers the other side's
   *  entity (BOS SP vs the same-named TOR 1B draftee). Optional: legacy
   *  hand-rolled builders (backfillNFBCHistory) don't populate it. */
  byNormalizedAll?: ReadonlyMap<string, readonly PlayerRecord[]>;
}

/** A held name map is loaded again after this long even when its stamp reads the same. */
const NAME_MAP_MAX_AGE_MS = 10 * 60 * 1000;

/**
 * Changes whenever the name map's inputs do: a baseball player added, removed or edited (edits set updated_at, the
 * same signal the ranking pools reuse on: poolStamp in players.storage.ts), a name mapping added or removed
 * (mappings are never edited in place). One row, where the map itself is every column of every baseball player.
 */
async function playerNameMapStamp(): Promise<string> {
  const { rows } = await db.execute<Record<string, unknown>>(sql`
    select
      (select count(*) from players where sport is distinct from 'football') as p_n,
      (select max(updated_at)::text from players where sport is distinct from 'football') as p_t,
      (select count(*) from player_name_mappings) as m_n,
      (select max(created_at)::text from player_name_mappings) as m_t
  `);
  const row = rows[0] ?? {};
  return ["p_n", "p_t", "m_n", "m_t"].map((k) => String(row[k] ?? "")).join("|");
}

const sharedPlayerNameMap = stampedRead({ stamp: playerNameMapStamp, load: loadPlayerNameMap, maxAgeMs: NAME_MAP_MAX_AGE_MS });

/**
 * The player name lookup map over every baseball player in the DB: accent-normalized, suffix-stripped,
 * alias-expanded, and DB mapping entries. Matches the same logic used by BaseScraper for maximum compatibility.
 *
 * Every caller gets the SAME map until a player or a name mapping changes (see stampedRead): a nightly run syncs
 * hundreds of leagues and each one used to download the whole player table for it. Read it, never write to it.
 */
export function buildPlayerNameMap(): Promise<PlayerNameMap> {
  return sharedPlayerNameMap.read();
}

async function loadPlayerNameMap(): Promise<PlayerNameMap> {
  // Baseball pool ONLY. 3,000+ football entities share the players table and
  // the sports collide on real names (Justin Crawford PHI OF vs Justin
  // Crawford RB; Johnny King vs John King WR). The football path has its own
  // scoped map below (buildFootballPlayerNameMap) — the pools must never
  // cross. Before this filter, 782 baseball roster rows were linked to
  // football entities, which also hid the real players from their own
  // leagues' rosters (they looked like free agents).
  const allPlayers = await db
    .select()
    .from(players)
    .where(sql`${players.sport} IS DISTINCT FROM 'football'`);
  const playerById = new Map<string, PlayerRecord>();
  for (const p of allPlayers) {
    playerById.set(p.id, p);
  }

  const byNormalized = new Map<string, PlayerRecord>();
  const byExact = new Map<string, PlayerRecord>();
  const byLastFirst = new Map<string, PlayerRecord>();
  const byFirstLast = new Map<string, PlayerRecord>();
  const byDbMapping = new Map<string, PlayerRecord>();
  const bySurname = new Map<string, PlayerRecord[]>();
  const byNormalizedAll = new Map<string, PlayerRecord[]>();

  // College, high school and overseas rows load first, so in every last-row-wins map below a same-name affiliated
  // player replaces them; the order among the rest is unchanged.
  const loadOrder = [...allPlayers.filter((p) => namesakeStanding(p) === 0), ...allPlayers.filter((p) => namesakeStanding(p) !== 0)];
  for (const player of loadOrder) {
    // Exact lowercase
    byExact.set(player.name.toLowerCase(), player);

    // Normalized (accent-stripped, suffix-stripped, no spaces)
    const normalized = normalizeName(player.name).replace(/\s/g, "");
    byNormalized.set(normalized, player);
    if (!byNormalizedAll.has(normalized)) byNormalizedAll.set(normalized, []);
    byNormalizedAll.get(normalized)!.push(player);

    // Also without suffix (keeps more matches)
    const normalizedWithSpaces = normalizeName(player.name);
    const withoutSuffix = stripSuffix(normalizedWithSpaces).replace(/\s/g, "");
    if (withoutSuffix !== normalized) {
      byNormalized.set(withoutSuffix, player);
    }

    // "Last, First" format
    const parts = player.name.split(" ");
    if (parts.length >= 2) {
      const last = parts[parts.length - 1];
      const first = parts.slice(0, -1).join(" ");
      byLastFirst.set(`${last}, ${first}`.toLowerCase(), player);
    }

    // First + Last only (for multi-part names)
    const normalizedParts = normalizedWithSpaces.split(" ");
    if (normalizedParts.length >= 2) {
      const fl = `${normalizedParts[0]}${normalizedParts[normalizedParts.length - 1]}`;
      const held = byFirstLast.get(fl);
      if (!held || (namesakeStanding(held) === 0 && namesakeStanding(player) > 0)) {
        byFirstLast.set(fl, player);
      }
      // surname index (multi-word surnames included: "de vries" -> "devries")
      const sur = normalizedParts.slice(1).join("");
      if (!bySurname.has(sur)) bySurname.set(sur, []);
      bySurname.get(sur)!.push(player);
    }
  }

  // Load DB name mappings (admin-configured overrides)
  try {
    const mappings = await db.select().from(playerNameMappings);
    for (const m of mappings) {
      const player = playerById.get(m.playerId);
      if (player) {
        byDbMapping.set(m.scrapedName, player);
        // Also store normalized version
        const normalizedMapping = normalizeName(m.scrapedName).replace(/\s/g, "");
        byDbMapping.set(normalizedMapping, player);
      }
    }
  } catch (e) {
    console.warn("[playerMapping] Could not load DB name mappings:", e);
  }

  return { byNormalized, byExact, byLastFirst, byFirstLast, byDbMapping, bySurname, byNormalizedAll };
}

/**
 * Position-class gate for name matches. MLB has multiple players sharing a
 * name across the pitcher/hitter divide (Luis Garcia: WSH 2B and HOU SP) but
 * our pool usually carries only the ranked one, so a name-only match can put
 * the WRONG person on a synced roster (the "trade finder suggests players
 * who aren't on either team" churn report, Jul 2026). When the provider
 * tells us the player's position, reject a candidate from the opposite
 * class: an unmatched (synthesized) roster row is honest, a mismatched one
 * is corrosive. Team is deliberately NOT used to reject, because trades make
 * provider/our team assignments drift out of sync for days.
 */
const PITCHER_POS = new Set(["P", "SP", "RP", "CL"]);
const HITTER_POS = new Set(["C", "1B", "2B", "3B", "SS", "OF", "LF", "CF", "RF", "DH", "IF"]);
function positionClass(raw: string | string[] | null | undefined): "P" | "H" | null {
  const parts = Array.isArray(raw) ? raw : String(raw ?? "").split(/[,/\s]+/);
  let sawPitcher = false, sawHitter = false;
  for (const part of parts) {
    const u = part.trim().toUpperCase();
    if (!u) continue;
    if (PITCHER_POS.has(u)) sawPitcher = true;
    else if (HITTER_POS.has(u)) sawHitter = true;
    // UT/BN/IL/NA and the like say nothing about the class
  }
  if (sawPitcher && sawHitter) return null; // two-way / ambiguous: no gate
  if (sawPitcher) return "P";
  if (sawHitter) return "H";
  return null;
}

export interface MatchHints {
  /** the provider's position string for this player, e.g. "SP" or "2B,SS" */
  position?: string | null;
  /** the provider's MLB team abbrev for this player, e.g. "ATH". Used only
   *  to CORROBORATE the loose first-name-prefix fallback, never to reject an
   *  exact match (trades make team assignments drift for days). */
  team?: string | null;
  /** the provider's birth date for this player (yyyy-mm-dd), when it gives one. A candidate whose own birth date is
   *  known and differs is a different person and is rejected, like a wrong position class. Only a provider that
   *  knows the date sends it (a Fantrax profile, Dec 2026), so every other match is unchanged. */
  birthDate?: string | null;
}

function passesHints(candidate: PlayerRecord, hints?: MatchHints): boolean {
  if (hints?.birthDate && candidate.birthDate && String(candidate.birthDate).slice(0, 10) !== hints.birthDate) return false;
  if (!hints?.position) return true;
  const want = positionClass(hints.position);
  const have = positionClass(candidate.positions as string[]);
  if (want == null || have == null) return true;
  return want === have;
}

/**
 * Same-name players (Oct 2026). The single-record name maps keep ONE player
 * per name, whichever row loaded last, so a roster's Jose Ramirez (CLE 3B)
 * could link to an 18-year-old DET outfielder the minor league roster sync
 * added, and the real player then read as a free agent in his own league.
 * Given a name match, look at every pool player with that exact name who
 * passes the position gate and prefer, in order: the one on the provider's
 * team, then the one the minor league roster sync did not create (the pool's
 * own, ranked player). Anything still ambiguous keeps the original match.
 * Team only chooses between namesakes here; it never rejects a lone match.
 */
export function preferNamesake(nameMap: PlayerNameMap, match: PlayerRecord, hints?: MatchHints): PlayerRecord {
  const key = normalizeName(match.name).replace(/\s/g, "");
  const all = nameMap.byNormalizedAll?.get(key);
  if (!all || all.length < 2) return match;
  const passing = all.filter((p) => passesHints(p, hints));
  if (passing.length < 2) return passing[0] ?? match;
  return separateNamesakes(passing, hints) ?? match;
}

/**
 * Namesakes that all pass the position gate: the one on the provider's team, else the pool's own (the one the minor
 * league roster sync did not create). Null when neither rule leaves exactly one.
 */
function separateNamesakes(passing: readonly PlayerRecord[], hints?: MatchHints): PlayerRecord | null {
  const hintTeam = knownMlbTeam(hints?.team);
  if (hintTeam) {
    const onTeam = passing.filter((p) => knownMlbTeam(p.team) === hintTeam);
    if (onTeam.length === 1) return onTeam[0];
  }
  // The pool's own row over one a list sync made, and any affiliated player over a college, high school or overseas one.
  const best = Math.max(...passing.map(namesakeStanding));
  const top = passing.filter((p) => namesakeStanding(p) === best);
  return top.length === 1 && best > 0 && (best === 2 || passing.some((p) => namesakeStanding(p) === 0)) ? top[0] : null;
}

/** A real MLB team abbreviation in one spelling, or null for blank / free agent. */
function knownMlbTeam(team: string | null | undefined): string | null {
  const u = normalizeMlbTeam(team).trim().toUpperCase();
  return u && u !== "FA" ? u : null;
}

/**
 * Match a player using a pre-built name map (fast batch matching).
 * Uses the same matching chain as BaseScraper:
 *  1. DB name mappings (highest priority)
 *  2. Hardcoded NAME_ALIASES
 *  3. Exact lowercase match
 *  4. Normalized match (accent-stripped, suffix-stripped)
 *  5. "Last, First" → "First Last" flip
 *  6. First + Last name fallback
 * When `hints.position` is provided, a candidate from the wrong position
 * class (pitcher vs position player) is rejected -> null (see gate above).
 */
export function matchPlayerFromMap(
  nameMap: PlayerNameMap,
  playerName: string,
  hints?: MatchHints
): PlayerRecord | null {
  if (!playerName || playerName === "Unknown") return null;
  const gate = (p: PlayerRecord | null | undefined): PlayerRecord | null =>
    p && passesHints(p, hints) ? p : null;

  const normalizedWithSpaces = normalizeName(playerName);
  const normalized = normalizedWithSpaces.replace(/\s/g, "");

  // 1. Check DB name mappings first (highest priority)
  const dbMatch = gate(nameMap.byDbMapping.get(normalizedWithSpaces) || nameMap.byDbMapping.get(normalized));
  if (dbMatch) return dbMatch;

  // 1b. Two-way names arrive in several provider shapes, none of which match
  // our split entities: bare combined ("Shohei Ohtani" on ESPN/CBS,
  // "Ohtani, Shohei" in combined Fantrax pools) and side-pinned (Fantrax
  // "Ohtani-H, Shohei" / "Ohtani-P, Shohei"; Yahoo's "(Batter)/(Pitcher)"
  // resolve via aliases but are covered here too). Side-pinned forms link
  // that side; the bare combined person routes by the provider's position
  // hint — pitcher-class links the arm (SP), everything else the bat (DH),
  // and rosProjector mirrors the partner onto the same fantasy team.
  for (const t of TWO_WAY_PLAYERS) {
    const base = normalizeName(t.label).replace(/\s/g, "");
    const forms = [normalized];
    if (playerName.includes(",")) {
      const [last, first] = playerName.split(",").map((s) => s.trim());
      if (first && last) forms.push(normalizeName(`${first} ${last}`).replace(/\s/g, ""));
    }
    for (const form of forms) {
      let sideName: string | null = null;
      if (form === base) {
        sideName = positionClass(hints?.position ?? null) === "P" ? t.pitcherName : t.hitterName;
      } else if (form === `${base}h` || form === `${base}b` || form === `${base}batter` || form === `${base}hitter`) {
        sideName = t.hitterName;
      } else if (form === `${base}p` || form === `${base}pitcher`) {
        sideName = t.pitcherName;
      }
      if (sideName) {
        const rec = nameMap.byExact.get(sideName.toLowerCase());
        if (rec) return rec;
      }
    }
  }

  // 2. Check hardcoded aliases
  let aliasedNormalized = normalized;
  let aliasedWithSpaces = normalizedWithSpaces;
  if (NAME_ALIASES[normalizedWithSpaces]) {
    aliasedWithSpaces = NAME_ALIASES[normalizedWithSpaces];
    aliasedNormalized = aliasedWithSpaces.replace(/[^a-z0-9]/g, "");
  }

  // 3. Exact lowercase match
  const lower = playerName.toLowerCase();
  const exact = gate(nameMap.byExact.get(lower));
  if (exact) return preferNamesake(nameMap, exact, hints);

  // 4. Normalized match
  const normMatch = gate(nameMap.byNormalized.get(aliasedNormalized));
  if (normMatch) return preferNamesake(nameMap, normMatch, hints);

  // Also try without the alias (in case alias doesn't help)
  if (aliasedNormalized !== normalized) {
    const origMatch = gate(nameMap.byNormalized.get(normalized));
    if (origMatch) return preferNamesake(nameMap, origMatch, hints);
  }

  // 5. "Last, First" → "First Last" flip
  let flippedWithSpaces: string | null = null;
  if (playerName.includes(",")) {
    const [last, first] = playerName.split(",").map((s) => s.trim());
    if (first && last) {
      const flipped = `${first} ${last}`.toLowerCase();
      const flippedExact = gate(nameMap.byExact.get(flipped));
      if (flippedExact) return preferNamesake(nameMap, flippedExact, hints);

      flippedWithSpaces = normalizeName(flipped);
      const flippedNormalized = flippedWithSpaces.replace(/\s/g, "");
      const flippedMatch = gate(nameMap.byNormalized.get(flippedNormalized));
      if (flippedMatch) return preferNamesake(nameMap, flippedMatch, hints);

      // 5b. Aliases + DB mappings are keyed "first last" — a comma-form
      // provider never hit them until the flip ("De Vries, Leo" has had a
      // "leo de vries" alias all along and it never fired).
      const flippedAlias = NAME_ALIASES[flippedWithSpaces];
      if (flippedAlias) {
        const aliasMatch =
          gate(nameMap.byExact.get(flippedAlias)) ??
          gate(nameMap.byNormalized.get(flippedAlias.replace(/[^a-z0-9]/g, "")));
        if (aliasMatch) return aliasMatch;
      }
      const flippedDb = gate(nameMap.byDbMapping.get(flippedWithSpaces) || nameMap.byDbMapping.get(flippedNormalized));
      if (flippedDb) return flippedDb;
    }
  }

  // 6. First + Last name only fallback
  const parts = aliasedWithSpaces.split(" ");
  if (parts.length >= 2) {
    const firstLast = `${parts[0]}${parts[parts.length - 1]}`;
    const flMatch = gate(nameMap.byFirstLast.get(firstLast));
    if (flMatch) return preferNamesake(nameMap, flMatch, hints);
  }

  // 6b. Same-name collision resolution. The single-record maps hold ONE
  // entity per name, so when the position gate rejected that record the
  // OTHER same-name entity was unreachable: an SP-hint "Bennett, Jake" must
  // reach BOS SP Jake Bennett even when the same-named TOR 1B draftee owns
  // the map slot (and the 1B-hint rows must reach the draftee). A unique
  // hint-passing candidate wins. Several passing go through the namesake
  // rules every other match uses (provider's team, then the pool's own):
  // Fantrax's "Luis Garcia Jr." (1B NYY) has a pitcher in the name's slot
  // and a minor league 2B beside him, and without them read as unmatched,
  // so the id memo's stale link to a TEX reliever stood in (Nov 2026).
  // Real ambiguity stays null (honest).
  {
    const keys = new Set([normalized, aliasedNormalized]);
    if (flippedWithSpaces) keys.add(flippedWithSpaces.replace(/\s/g, ""));
    for (const key of Array.from(keys)) {
      const all = nameMap.byNormalizedAll?.get(key);
      if (!all || all.length < 2) continue;
      const passing = all.filter((p) => passesHints(p, hints));
      if (passing.length === 1) return passing[0];
      const separated = separateNamesakes(passing, hints);
      if (separated) return separated;
    }
  }

  // 7. Guarded first-name-prefix fallback: providers shorten first names our
  // pool spells out ("Leo" De Vries / Leodalis, "Max" Acosta / Maximo), or
  // print a nickname no prefix can see ("Mike" Soroka / Michael, "Nate"
  // Lowe / Nathaniel: FIRST_NAME_EQUIVALENTS). Only fires when everything
  // above missed, and only on strong corroboration: exact surname, first
  // names in a prefix relation (>=3 chars) or the same nickname family, a
  // UNIQUE candidate, the position-class gate, and — because this is a
  // loose match — team agreement when both sides know it (blank/FA counts
  // as unknown). The team requirement is what keeps "King, John" (MIA
  // reliever, not in pool) from matching prospect Johnny King (CIN).
  const src = flippedWithSpaces ?? aliasedWithSpaces;
  const srcParts = src.split(" ");
  if (srcParts.length >= 2) {
    const first = srcParts[0];
    const sur = srcParts.slice(1).join("");
    if (first.length >= 3) {
      const teamKnown = (t: string | null | undefined) => {
        const u = (t ?? "").trim().toUpperCase();
        return u && u !== "FA" ? u : null;
      };
      const hintTeam = teamKnown(hints?.team);
      const cands = (nameMap.bySurname.get(sur) ?? []).filter((p) => {
        if (!passesHints(p, hints)) return false;
        const pf = normalizeName(p.name).split(" ")[0];
        if (pf.length < 3 || pf === first) return false;
        if (!pf.startsWith(first) && !first.startsWith(pf) && !sameFirstNameFamily(first, pf)) return false;
        const pTeam = teamKnown(p.team);
        return !hintTeam || !pTeam || hintTeam === pTeam;
      });
      // A college, high school or overseas player (team "FA", so he passes any club) never stands in for an affiliated
      // one here: he is dropped when an affiliated candidate exists or the provider names an MLB club.
      const affiliated = cands.filter((p) => namesakeStanding(p) > 0);
      const pick = affiliated.length || hintTeam ? affiliated : cands;
      if (pick.length === 1) return pick[0];
    }
  }

  return null;
}

/** A ready-to-use (name, hints) → player matcher for one sport. Lets the
 *  provider import/sync loops stay sport-agnostic: baseball keeps the full
 *  BaseScraper-compatible chain, football gets the scoped football chain. */
export type ProviderPlayerMatcher = (
  playerName: string,
  hints?: { position?: string | null; team?: string | null; espnId?: string | null; birthDate?: string | null },
  /** The provider's own id for the row, read by the provider-id memo
   *  (server/sync/providerPlayerIds.ts). Name matchers ignore it. */
  providerPlayerId?: string | null,
) => PlayerRecord | null;
