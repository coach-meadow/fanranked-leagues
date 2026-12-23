/**
 * Draft Room Settings: how a draft's room runs, set by the commissioner per draft.
 * They live in the draft's options bag (draftMath.DraftOptions `room`, inside the draft row's pool_filter jsonb), so no
 * migration is needed. Pure: the defaults, the choices with their words, and the check a save goes through.
 *
 * - Picks Come From: phones and the commissioner (a manager sends his own pick from his phone), or the commissioner only.
 * - Phone Picks: a pick sent from a phone goes straight in, or waits for the commissioner to OK it.
 * - The Pick Is In: Suspense (the TV names the team for three seconds, then shows the player), Right Away, or Off.
 * - TV Shows: what the TV board shows (Auto is the board).
 */

export type PickSource = "phones" | "commish";
export type PhonePicks = "straight" | "approve";
export type RevealMode = "suspense" | "instant" | "off";
export type TvShows = "auto" | "board" | "needs" | "best" | "keepers";

/** The settings as the options bag stores them: only what the commissioner changed, plus the TV's Show Last Pick Again. */
export interface DraftRoomSettingsBag {
  source?: PickSource;
  phonePicks?: PhonePicks;
  reveal?: RevealMode;
  tv?: TvShows;
  /** Show Last Pick Again: the pick the TV shows full screen once more, and when the commissioner asked (ms). */
  replay?: { pickNo: number; at: number };
  /** Commissioner OKs Each: the phone pick waiting for the commissioner's OK. Written by the engine only. */
  pending?: PendingPhonePick;
}

/** A pick sent from a manager's phone, waiting for the commissioner to put it in or send it back. */
export interface PendingPhonePick {
  pickNo: number;
  franchiseId: string;
  playerId: string;
  userId: string;
  /** When it was sent (ms). */
  at: number;
}

/** The waiting phone pick, while it still belongs to the pick on the clock of a running draft. */
export function pendingPickOf(bag: DraftRoomSettingsBag | null | undefined, draft: { status: string; currentPickNo: number | null }): PendingPhonePick | null {
  const p = bag?.pending;
  if (!p || draft.status !== "active" || p.pickNo !== draft.currentPickNo) return null;
  return p;
}

/**
 * Whether a manager may send his own pick from his phone in an offline draft,
 * and how it lands: null when the commissioner enters every pick (Commissioner Only).
 */
export function phonePickLanding(bag: DraftRoomSettingsBag | null | undefined): "straight" | "approve" | null {
  const s = roomSettingsOf(bag);
  return s.source === "commish" ? null : s.phonePicks;
}

export const COMMISH_ONLY_MESSAGE = "This draft takes picks from the commissioner only. Call out your pick in the room.";

export interface DraftRoomSettings {
  source: PickSource;
  phonePicks: PhonePicks;
  reveal: RevealMode;
  tv: TvShows;
  replay: { pickNo: number; at: number } | null;
}

export const ROOM_DEFAULTS: Omit<DraftRoomSettings, "replay"> = { source: "phones", phonePicks: "straight", reveal: "suspense", tv: "auto" };

export const SOURCE_CHOICES: readonly [PickSource, string][] = [["phones", "Phones and Commissioner"], ["commish", "Commissioner Only"]];
export const PHONE_PICK_CHOICES: readonly [PhonePicks, string][] = [["straight", "Go Straight In"], ["approve", "Commissioner OKs Each"]];
export const REVEAL_CHOICES: readonly [RevealMode, string][] = [["suspense", "Suspense"], ["instant", "Right Away"], ["off", "Off"]];
/** TV Shows. Keepers is offered only where the draft has keepers (tvShowChoices). */
const TV_CHOICES: readonly [TvShows, string][] = [["auto", "Auto"], ["board", "Board"], ["needs", "Open Spots"], ["best", "Best Available"], ["keepers", "Keepers"]];

export function tvShowChoices(keepers: boolean): [TvShows, string][] {
  return TV_CHOICES.filter(([k]) => keepers || k !== "keepers");
}

/** The note under The Pick Is In, for the choice made. */
export function revealNote(mode: RevealMode): string {
  return mode === "suspense" ? "The TV says The Pick Is In with the team’s name for 3 seconds, then shows the player. The board keeps the pick hidden until then."
    : mode === "instant" ? "The player shows full screen the moment the pick goes in."
    : "No full-screen moment. The pick just lands on the board.";
}

const oneOf = <T extends string>(v: unknown, list: readonly (readonly [T, string])[]): T | null => (list.some(([k]) => k === v) ? (v as T) : null);

/** A draft's settings with the defaults filled in. */
export function roomSettingsOf(bag: DraftRoomSettingsBag | null | undefined): DraftRoomSettings {
  const b = bag && typeof bag === "object" ? bag : {};
  const replay = b.replay && Number.isInteger(b.replay.pickNo) && Number.isFinite(b.replay.at) ? { pickNo: b.replay.pickNo, at: b.replay.at } : null;
  return {
    source: oneOf(b.source, SOURCE_CHOICES) ?? ROOM_DEFAULTS.source,
    phonePicks: oneOf(b.phonePicks, PHONE_PICK_CHOICES) ?? ROOM_DEFAULTS.phonePicks,
    reveal: oneOf(b.reveal, REVEAL_CHOICES) ?? ROOM_DEFAULTS.reveal,
    tv: oneOf(b.tv, TV_CHOICES) ?? ROOM_DEFAULTS.tv,
    replay,
  };
}

/** A save from the commissioner: the fields it may change, checked. A bad value is refused with the reason. */
export function roomSettingsPatch(body: unknown): { patch: Partial<Omit<DraftRoomSettings, "replay">> } | { error: string } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const patch: Partial<Omit<DraftRoomSettings, "replay">> = {};
  const fields: [keyof Omit<DraftRoomSettings, "replay">, readonly (readonly [string, string])[], string][] = [
    ["source", SOURCE_CHOICES, "Picks Come From"], ["phonePicks", PHONE_PICK_CHOICES, "Phone Picks"], ["reveal", REVEAL_CHOICES, "The Pick Is In"], ["tv", TV_CHOICES, "TV Shows"],
  ];
  for (const [key, list, label] of fields) {
    if (b[key] === undefined) continue;
    const v = oneOf(b[key], list);
    if (v == null) return { error: `${label} must be one of: ${list.map(([, l]) => l).join(", ")}.` };
    (patch as Record<string, string>)[key] = v;
  }
  return Object.keys(patch).length ? { patch } : { error: "Nothing to change." };
}
