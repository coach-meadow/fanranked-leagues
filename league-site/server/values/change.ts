/** Picking where player values come from, for the site's page (routes.ts) and for a host's AI agent (league-site/server/agent). */
import { z } from "zod";
import { VALUES_KEY_RE } from "../../../shared/hosted/valuesApi";
import { currentValues, refreshValues, valueSeason } from "./current";
import { importValueSheet } from "./sheetImport";
import { saveValueSettings, valueSettings } from "./store";

/** Something the host can fix, worded for them. `problems`: a spreadsheet's rows that could not be used. */
export class ValuesError extends Error {
  constructor(message: string, readonly problems?: unknown) { super(message); }
}

export async function valuesStatus() {
  const values = await currentValues();
  return { ...(await valueSettings()), season: valueSeason(), inUse: values ? { source: values.source, players: values.players.length } : null };
}

const change = z.object({
  source: z.enum(["none", "fanranked", "sheet"]).optional(),
  apiKey: z.string().trim().regex(VALUES_KEY_RE).nullable().optional(),
});

export async function changeValues(body: unknown) {
  const read = change.safeParse(body);
  if (!read.success) throw new ValuesError(read.error.issues[0].path[0] === "apiKey" ? "That is not a FanRanked key. A key starts with frv_." : "source must be none, fanranked or sheet.");
  const { source, apiKey } = read.data;
  if (source === "fanranked" && !apiKey && (apiKey === null || !(await valueSettings()).hasKey)) throw new ValuesError("Add your FanRanked key first.");
  await saveValueSettings(read.data);
  await refreshValues({ now: true });
  return valuesStatus();
}

export async function loadSheet(csv: unknown) {
  if (typeof csv !== "string" || !csv.trim()) throw new ValuesError("Send the spreadsheet as CSV text.");
  const result = await importValueSheet(csv, valueSeason());
  if ("refused" in result) throw new ValuesError(result.refused, result.problems);
  await saveValueSettings({ source: "sheet" });
  await refreshValues({ now: true });
  return result;
}
