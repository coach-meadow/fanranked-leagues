/**
 * The invite page's rows on a phone (Hosted Leagues on Phones, slice H6, spec block join): the rule rows, the lineup
 * tile and Who's In's list, worked out from the invite read. Pure and with no imports beyond types, so JoinLeague reads
 * them without loading the phone view itself (outside/JoinPhone.tsx, which it loads only for the switch).
 */
import type { InviteRuleRow, InviteRuleSection } from "@shared/hosted/inviteRules";

/** A rule row: the setting's name, this league's answer, and what its sheet says. */
export interface JoinRule { key: string; label: string; value: string; more?: string | null; help?: InviteRuleRow["help"]; graphic?: InviteRuleRow["graphic"] }
export interface JoinSeat { id: string; name: string; isCommissioner?: boolean; isMine?: boolean }
export interface JoinCta { label: string; run?: () => void; off?: boolean }

/** How many teams Who's In lists before All N Teams. */
export const WHO_SHOWN = 6;

/**
 * The rule rows in order, one list: the server's sections flattened (InviteRules draws them as one table per step), or
 * the tiles a fun league has. The row a tile already says (Lineups) leaves the list, so each figure shows once.
 */
export function joinRuleRows(sections: readonly InviteRuleSection[] | null | undefined, tiles: readonly { label: string; value: string; detail: string }[], tileKey: string | null): JoinRule[] {
  const rows: JoinRule[] = sections?.length
    ? sections.flatMap((sec) => sec.rows.map((r) => ({ key: r.key, label: r.label, value: r.value, more: r.more ?? null, help: r.help, graphic: r.graphic ?? null })))
    : tiles.map((t) => ({ key: t.label, label: t.label, value: t.value, more: t.detail || null }));
  return tileKey ? rows.filter((r) => r.key !== tileKey) : rows;
}

/** The third tile: the league's lineup rule when it has one ("Daily"), from the same rule rows. */
export function lineupTile(sections: readonly InviteRuleSection[] | null | undefined): { key: string; value: string } | null {
  for (const sec of sections ?? []) for (const r of sec.rows) if (r.key === "Lineups" || r.label === "Lineups") return { key: r.key, value: r.value };
  return null;
}

/** The list Who's In shows: the first six teams in, then the open seat that would be yours (all of both when opened). */
export function whoShown<T extends { id: string }>(taken: readonly T[], open: readonly T[], yoursId: string | null, all: boolean): { taken: T[]; open: T[]; hidden: number } {
  if (all) return { taken: [...taken], open: [...open], hidden: 0 };
  const t = taken.slice(0, WHO_SHOWN);
  const o = open.length ? [open.find((m) => m.id === yoursId) ?? open[0]] : [];
  return { taken: t, open: o, hidden: taken.length + open.length - t.length - o.length };
}
