/**
 * Custom injury types and commissioner injury tags (Fantrax parity, Sep 26 2026). The shapes and
 * the read-time expiry live in shared/hosted/injuryTags.ts; this file writes them under the
 * settings row lock and lists the live tags with player names.
 */
import { clockNow } from "../../lib/clock";
import { hostedLeagueAudit } from "../../../shared/models/hostedLeagues";
import { etDate } from "@shared/hosted/etTime";
import {
  injuryTypesOf, normalizeInjuryTypes, validateInjuryTypes, validateInjuryTag, pruneInjuryTags, activeInjuryTags,
  INJURY_NOTE_MAX, type InjuryType, type InjuryTag,
} from "@shared/hosted/injuryTags";
import { type HostedDb } from "../core/db";
import { DraftEngineError } from "../core/errors";
import { patchLeagueSettings } from "../leagueSettings";
import { playerNamesFor } from "../transactions";
import { postSystemMessage } from "./onboarding";

const err = (code: string, message: string) => new DraftEngineError(code, message);

export interface InjuryTagRow { playerId: string; name: string; key: string; label: string; abbr: string; ilEligible: boolean; until: string | null; note: string | null }

/** The league's injury types and every live tag, for the settings panel and the badges. */
export async function injuryTagsView(db: HostedDb, league: { settings: any }, nowMs = clockNow()): Promise<{ types: InjuryType[]; tags: InjuryTagRow[] }> {
  const today = etDate(nowMs);
  const live = activeInjuryTags(league.settings, today);
  const names: Record<string, string> = live.size ? await playerNamesFor(db, [...live.keys()]).catch(() => ({})) : {};
  const tags = [...live.entries()].map(([playerId, t]) => ({ playerId, name: names[playerId] ?? playerId, ...t })).sort((a, b) => a.name.localeCompare(b.name));
  return { types: injuryTypesOf(league.settings), tags };
}

/** Replace the league's injury types. Tags whose type was removed go with it. */
export async function setInjuryTypes(db: HostedDb, leagueId: string, actorUserId: string, types: unknown, nowMs = clockNow()): Promise<InjuryType[]> {
  const bad = validateInjuryTypes(types);
  if (bad) throw err("invalid", bad);
  const clean = normalizeInjuryTypes(types);
  const today = etDate(nowMs);
  await patchLeagueSettings(db, leagueId, (s) => ({ ...s, injuryTypes: clean, injuryTags: pruneInjuryTags(s?.injuryTags, clean, today) }), nowMs);
  await (db as any).insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "injury_types_set", payload: { types: clean } });
  return clean;
}

/** Tag a player with a custom injury status, or clear his tag (`key` null). */
export async function setInjuryTag(db: HostedDb, league: { id: string; settings: any }, actorUserId: string, playerId: string, body: { key?: unknown; until?: unknown; note?: unknown }, nowMs = clockNow()): Promise<{ tag: InjuryTag | null }> {
  const pid = String(playerId ?? "").trim();
  if (!pid) throw err("bad_request", "playerId required");
  const today = etDate(nowMs);
  const types = injuryTypesOf(league.settings);
  const bad = validateInjuryTag(body ?? {}, types, today);
  if (bad) throw err("invalid", bad);
  const key = body?.key == null || body.key === "" ? null : String(body.key);
  const tag: InjuryTag | null = key ? {
    key,
    ...(body.until ? { until: String(body.until) } : {}),
    ...(body.note != null && String(body.note).trim() ? { note: String(body.note).trim().slice(0, INJURY_NOTE_MAX) } : {}),
    at: new Date(nowMs).toISOString(), by: actorUserId,
  } : null;
  await patchLeagueSettings(db, league.id, (s) => {
    const cur = injuryTypesOf(s);
    const tags = pruneInjuryTags(s?.injuryTags, cur, today);
    if (tag) tags[pid] = tag; else delete tags[pid];
    return { ...s, injuryTags: tags };
  }, nowMs);
  await (db as any).insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: tag ? "injury_tag_set" : "injury_tag_cleared", payload: { playerId: pid, tag } });
  const names: Record<string, string> = await playerNamesFor(db, [pid]).catch(() => ({}));
  const name = names[pid] ?? "A player";
  const label = tag ? types.find((t) => t.key === tag.key)?.label ?? tag.key : null;
  await postSystemMessage(db, league.id, tag ? `The commissioner marked ${name} ${label}${tag.until ? ` through ${tag.until}` : ""}.` : `The commissioner cleared ${name}'s injury status.`).catch(() => {});
  return { tag };
}
