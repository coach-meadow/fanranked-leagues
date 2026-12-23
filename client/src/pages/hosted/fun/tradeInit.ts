import type { TradeMessage } from "@shared/hosted/trades";
import type { TableAsset, TradeInit } from "./TradeTable";

/**
 * Build the table state from an offer (counter or edit) or a hand-off from the finder or a player card.
 *
 * A counter starts with no drops (Must Fix 3, Dec 14 2026): the first offer's drops were chosen by the team that sent
 * it, and copying them unseen could cut a player from a roster nobody chose again. The Counter sheet asks, and passes
 * `keepDrops` when the countering manager says Keep the Drop; the builder then shows each kept drop in the deal.
 */
export function tableInit(input: { counterOf?: string | null; editOf?: string | null; me: string | null; assets?: TableAsset[]; partner?: string; give?: string[]; get?: string[]; commissioner?: boolean; note?: string; thread?: TradeMessage[]; keepDrops?: boolean }): TradeInit {
  const me = input.me ?? "";
  const dropDrops = !!input.counterOf && !input.keepDrops;
  const assets: TableAsset[] = input.assets ? input.assets.filter((a) => !(dropDrops && a.kind === "drop")).map((a) => ({ ...a })) : [
    ...(input.give ?? []).map((playerId) => ({ kind: "player" as const, playerId, from: me, to: input.partner ?? "" })),
    ...(input.get ?? []).map((playerId) => ({ kind: "player" as const, playerId, from: input.partner ?? "", to: me })),
  ];
  const teams = Array.from(new Set([...(input.commissioner ? [] : [me]), ...assets.filter((a) => a.kind !== "drop").flatMap((a) => [a.from, a.to]), ...(input.partner ? [input.partner] : [])].filter(Boolean)));
  while (teams.length < 2) teams.push("");
  return { counterOf: input.counterOf ?? null, editOf: input.editOf ?? null, teams, assets, commissioner: input.commissioner, note: input.note, thread: input.thread };
}
