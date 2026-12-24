import { siteName } from "../../../../../league-site/identity";
/**
 * What My Team Settings reads and saves, apart from how it draws: the member's prefs (a flip shows at once and drops back
 * if the save fails), the image and color uploads, the exports and the managers' seats. The page on a phone and in the
 * other formats (TeamSettings.tsx) and the league's desktop page (TeamSettingsDesk.tsx) both draw from it.
 */
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isFootballKind } from "@shared/hosted/funRules";
import { TEAM_NAME_MAX } from "@shared/hosted/names";
import { normalizeTeamColor } from "@shared/hosted/teamColor";
import type { EXPORT_DATASETS } from "@shared/hosted/csv";
import { alertRowsFor, allNotificationsState, emailRowsFor, pushRows, resolvedPrefs, type NotifyPrefs } from "@shared/hosted/notifyDefaults";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/errMsg";
import { apiRequest } from "@/lib/queryClient";
import { downloadExport } from "./ExportsPanel";
import { invalidateLeague } from "./leagueKeys";
import { usePushDevice, useSiteEmails } from "./PushSettings";

/** Center-crop to a square and downscale to `size` px; returns a PNG (transparent sources) or JPEG blob. */
export async function squareBlob(file: File, size = 256): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("Could not read that image")); i.src = url; });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const sx = (img.naturalWidth - side) / 2, sy = (img.naturalHeight - side) / 2;
    const c = document.createElement("canvas"); c.width = size; c.height = size;
    const ctx = c.getContext("2d")!; ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
    const type = file.type === "image/png" || file.type === "image/webp" ? "image/png" : "image/jpeg";
    return await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Could not encode the image"))), type, 0.88));
  } finally { URL.revokeObjectURL(url); }
}

export async function uploadImage(path: string, blob: Blob) {
  const { supabase } = await import("@/lib/supabase");
  const { data } = await supabase.auth.getSession();
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": blob.type, ...(data.session?.access_token ? { Authorization: `Bearer ${data.session.access_token}` } : {}) }, body: blob, credentials: "include" });
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error ?? `Upload failed (${res.status})`); }
  return res.json();
}

/** A team abbreviation as typed: capitals and digits only. */
export const cleanAbbrev = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The No Color swatch: white with a red diagonal. */
export const NO_COLOR_SWATCH_BG = "linear-gradient(135deg, #fff 45%, #d33 45%, #d33 55%, #fff 55%)";

/** The line under Save Name (the name rules), behind its (i). */
export const NAME_RULES = `Name up to ${TEAM_NAME_MAX} characters; abbreviation 2 to 4 letters, shown on the draft board and tight rows. Both are checked for language that is not allowed on ${siteName()}.`;
export const IMAGE_NOTE = "PNG, JPEG or WebP. Cropped to a square.";
export const COLOR_NOTE = "Fills the team block on your Team page. Everyone in the league sees it.";
export const DEVICE_ROW = { label: "Push on This Device", hint: "Notifications reach this phone or browser even with the site closed." };

export type Run = (fn: () => Promise<unknown>, ok: string) => Promise<void>;
export type TeamSettingsMeta = { league: { id: string; name: string; logoUrl?: string | null; kind?: string | null; seasonYear?: number }; franchises: { id: string; name: string; logoUrl?: string | null; color?: string | null; abbrev?: string | null }[]; myFranchiseId: string | null; isCommissioner: boolean; isOwner?: boolean; myFranchiseIds?: string[]; notifyPrefs?: Partial<NotifyPrefs> };

/** Flip a nested key in a prefs patch onto the shown prefs (what the switches read while a save is on its way). */
function applyPatch(p: NotifyPrefs, patch: Record<string, any>): NotifyPrefs {
  return { ...p, ...patch, push: { ...p.push, ...(patch.push ?? {}) }, email: { ...p.email, ...(patch.email ?? {}) } } as NotifyPrefs;
}

/** The Managers card's answer (TeamManagers.tsx), for the Team Sheet: the same query, read from the same cache. */
export type ManagersSeats = { ready: boolean; max: number; managers: { you: boolean; role: "owner" | "co_manager" }[] };

/** Why this browser cannot take pushes, or null when it can. */
export function noPushReason(device: ReturnType<typeof usePushDevice>): string | null {
  return !device.enabled ? "Push from the website opens once the site's push keys are set."
    : !device.supported ? "This browser cannot receive push. On a phone, add the site to the home screen first."
    : null;
}

/** Team Color's pick: a swatch saves at once; the color input previews while it moves and saves once it closes. */
export function useTeamColorPick({ leagueId, saved, busy, run }: { leagueId: string; saved: string | null; busy: boolean; run: Run }) {
  // The pick in hand (preview, pressed swatch, color input) until the league reloads with it; undefined = the saved color.
  const [draft, setDraft] = useState<string | null | undefined>(undefined);
  const shown = draft !== undefined ? draft : saved;
  const save = (next: string | null) => {
    if (busy) return;
    if (next === saved) { setDraft(undefined); return; }
    void run(async () => {
      setDraft(next);
      try { await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/team/color`, { color: next }); }
      catch (e) { setDraft(undefined); throw e; }
    }, next ? "Team color saved" : "Team color removed");
  };
  // React's onChange on a color input is the native input event (every move); the native change event is the close.
  const pick = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = pick.current;
    if (!el) return;
    const commit = () => save(normalizeTeamColor(el.value));
    el.addEventListener("change", commit);
    return () => el.removeEventListener("change", commit);
  });
  return { shown, setDraft, save, pick };
}

/** `readSeats`: the page shows the managers' seats in its summary. */
export function useTeamSettings(meta: TeamSettingsMeta, { readSeats }: { readSeats: boolean }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const mine = meta.franchises.find((f) => f.id === meta.myFranchiseId) ?? null;
  const kind = meta.league?.kind ?? undefined;
  const emails = useSiteEmails();
  const who = { commissioner: !!meta.isCommissioner, email: emails };
  // A save in flight shows at once; the league's reload replaces it (or a failed save drops it).
  const [pending, setPending] = useState<Record<string, any> | null>(null);
  const saved = resolvedPrefs(kind, meta.notifyPrefs);
  const savedKey = JSON.stringify(meta.notifyPrefs ?? null);
  useEffect(() => { setPending(null); }, [savedKey]);
  const prefs = pending ? applyPatch(saved, pending) : saved;
  const [busy, setBusy] = useState(false);
  const refresh = () => invalidateLeague(qc, meta.league.id);
  const run: Run = async (fn, ok) => {
    setBusy(true);
    try { await fn(); refresh(); toast({ title: ok }); }
    catch (e: any) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const savePrefs = (patch: Record<string, any>, ok: string) => {
    setPending((p) => {
      const base = p ?? {};
      return { ...base, ...patch, push: { ...(base.push ?? {}), ...(patch.push ?? {}) }, email: { ...(base.email ?? {}), ...(patch.email ?? {}) } };
    });
    return run(async () => {
      try { await apiRequest("PUT", `/api/hosted/leagues/${meta.league.id}/fun/notify-prefs`, patch); }
      catch (e) { setPending(null); throw e; }
    }, ok);
  };
  const flip = (patch: Record<string, any>, on: boolean) => savePrefs(patch, on ? "Turned on" : "Turned off");
  const all = allNotificationsState(kind, prefs, who);
  const device = usePushDevice();
  const alerts = alertRowsFor(kind, undefined, who);
  const email = emailRowsFor(kind, who);
  const push = pushRows(isFootballKind(kind));
  const seats = useQuery<ManagersSeats>({ queryKey: [`/api/hosted/leagues/${meta.league.id}/teams/${mine?.id ?? ""}/managers`], enabled: readSeats && !!mine });
  const [expBusy, setExpBusy] = useState<string | null>(null);
  const exportCsv = (d: (typeof EXPORT_DATASETS)[number]) => downloadExport(meta.league.id, meta.league.name, meta.league.seasonYear ?? new Date().getFullYear(), d, setExpBusy, toast);
  return { mine, kind, who, emails, prefs, busy, run, savePrefs, flip, all, device, alerts, email, push, seats, expBusy, exportCsv };
}
