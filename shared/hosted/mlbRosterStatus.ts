/**
 * MLB 40-man roster status codes in classes.
 * statsapi gives every player on a 40-man a status code (the full list is
 * https://statsapi.mlb.com/api/v1/playerStatusCodes). The NA and taxi rules ask
 * which kind of status a player has, so the codes are sorted here, once:
 *
 *   active         A: on the 26-man active roster.
 *   il             the injured lists (D0, D7, D10, D15, D45, D60, ILF) and a rehab
 *                  assignment (RA), which happens while on the IL.
 *   minors         optioned, reassigned or assigned to a minor-league club, or on
 *                  a minor-league contract or development list (RM, MIN, OPT, ASG, DEV, TAX).
 *   inactive_list  an inactive list that is not the injured list: bereavement,
 *                  paternity, family medical, restricted, suspended, administrative
 *                  leave, military, ineligible, temporary inactive, not yet reported
 *                  (BRV, PL, FME, RST, SU, ADM, MIL, IN, TI, NYR).
 *   other          a transaction or contract state, or a code not listed here
 *                  (DES, WA, CL, TR, RL, FA, RET, DEC, BN, NRI, RES, 40M).
 *   off_40         no status at all: the player is not on any 40-man roster.
 *
 * Pure. The live feed is read in server/hosted/availability.ts.
 */

export type MlbStatusClass = "active" | "il" | "minors" | "inactive_list" | "other" | "off_40";

export const ACTIVE_STATUS_CODES: readonly string[] = ["A"];
export const IL_STATUS_CODES: readonly string[] = ["D0", "D7", "D10", "D15", "D45", "D60", "ILF", "IL", "RA"];
export const MINORS_STATUS_CODES: readonly string[] = ["RM", "MIN", "OPT", "ASG", "DEV", "TAX"];
export const INACTIVE_LIST_STATUS_CODES: readonly string[] = ["BRV", "PL", "FME", "RST", "SU", "ADM", "MIL", "IN", "TI", "NYR"];

const CLASS_OF = new Map<string, MlbStatusClass>([
  ...ACTIVE_STATUS_CODES.map((c) => [c, "active"] as const),
  ...IL_STATUS_CODES.map((c) => [c, "il"] as const),
  ...MINORS_STATUS_CODES.map((c) => [c, "minors"] as const),
  ...INACTIVE_LIST_STATUS_CODES.map((c) => [c, "inactive_list"] as const),
]);

/**
 * The class of a statsapi 40-man status code. A null or undefined code means the
 * player is on no 40-man roster. Codes are matched upper case and trimmed.
 */
export function mlbStatusClass(code: string | null | undefined): MlbStatusClass {
  if (code == null) return "off_40";
  const c = String(code).trim().toUpperCase();
  if (!c) return "off_40";
  return CLASS_OF.get(c) ?? "other";
}

/**
 * Is a 40-man status code an injured-list status? The il class above, and any numbered
 * injured list ("D20") statsapi may add later. DES (designated for assignment), DEV and DEC are not.
 */
export function isIlStatusCode(code: string | null | undefined): boolean {
  return mlbStatusClass(code) === "il" || /^D\d+$/.test(String(code ?? "").trim().toUpperCase());
}

/** Is a 40-man status code a minor-league status: optioned, reassigned, assigned, development list and the like? */
export const isMinorsStatusCode = (code: string | null | undefined): boolean => mlbStatusClass(code) === "minors";
