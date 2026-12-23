/**
 * Open teams and the marketplace (dynasty build plan 7.5): the commissioner
 * opens a team whose manager left, closes it again, and lists the league on
 * the marketplace with a short blurb. Settings tab, commissioners only.
 *
 * Looking for Managers: the marketplace switch is the one opt-in.
 * It lists the league on /leagues/market and on the Host page's Leagues Looking
 * for Managers tab while a seat is open, and opens the public page. The blurb
 * is the listing's one-line pitch (BLURB_MAX, 140 characters).
 */
import { useEffect, useState } from "react";

import { fmtDay } from "./AppShell";
import { invalidateLeague } from "./leagueKeys";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useToolToast } from "./ToolLine";
import { apiRequest } from "@/lib/queryClient";
import { BLURB_MAX, CONTACT_MAX, openTeamRow } from "@shared/hosted/marketplace";
import { SmallButton, BigButton } from "./AppShell";
import { inputCls, errMsg } from "./Sheet";
import { SubHead } from "./SettingsGroups";

type Franchise = { id: string; name: string; userId?: string | null };
type Orphans = Record<string, { openedAt: string; note: string }>;
type Marketplace = { listed: boolean; blurb: string; contact: string };

export function OrphansPanel({ leagueId, franchises, orphans, marketplace, visibility, commissionerUserId = null, compact = false }: { leagueId: string; franchises: Franchise[]; orphans: Orphans | null | undefined; marketplace: Marketplace | null | undefined; visibility?: string | null; /** The commissioner's own team has no Open Team button: the server refuses it. */ commissionerUserId?: string | null; compact?: boolean }) {
  const m = marketplace ?? { listed: false, blurb: "", contact: "" };
  const o = orphans ?? {};
  const [listed, setListed] = useState(m.listed);
  const [blurb, setBlurb] = useState(m.blurb);
  const [contact, setContact] = useState(m.contact);
  const [note, setNote] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const qc = useQueryClient();
  const { toast } = useToolToast();
  useEffect(() => { setListed(m.listed); setBlurb(m.blurb); setContact(m.contact); }, [m.listed, m.blurb, m.contact]);
  const pad = compact ? "px-4" : "px-6";
  const refresh = () => { invalidateLeague(qc, leagueId); qc.invalidateQueries({ queryKey: ["/api/hosted/open-leagues"] }); };
  const run = async (key: string, fn: () => Promise<any>, done: string) => {
    setBusy(key);
    try { await fn(); toast({ title: done }); refresh(); }
    catch (e) { toast({ title: "Not done", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(null); }
  };
  const saveMarket = () => run("market", () => apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/settings`, { marketplace: { listed, blurb: blurb.trim(), contact: contact.trim() } }), listed ? "Listed for managers" : "Listing saved");
  const open = (f: Franchise) => run(f.id, () => apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/franchises/${f.id}/open`, { note: note[f.id] ?? "" }), `${f.name} is open`);
  const close = (f: Franchise) => run(f.id, () => apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/franchises/${f.id}/close-orphan`, {}), `${f.name} is no longer open`);
  const Btn = compact ? BigButton : SmallButton;
  const showable = listed || visibility === "public";
  return (
    <div>
      <div className={`${pad} py-2 text-[12px] text-muted-foreground`}>Open a team when its manager leaves. Open teams show on the league's public page with their best players, and any signed-in member can take one over. The old manager loses access the moment you open it. A team with no manager yet already takes one by the invite link or its claim link.</div>
      <div className={`${pad} flex flex-col gap-2 pb-3`}>
        <SubHead className="mb-0">Open Teams</SubHead>
        {franchises.map((f) => {
          const entry = o[f.id];
          // What the row says and its one button (shared/hosted/marketplace.ts openTeamRow): the commissioner's own team
          // never opens, and a team nobody has managed yet opens only where a public page can list it.
          const row = openTeamRow(f, { listed: !!entry, openedOn: entry ? fmtDay(entry.openedAt.slice(0, 10)) : null, commissionerUserId, showable });
          return (
            <div key={f.id} className="flex flex-col gap-1 rounded-md border border-border bg-card px-3 py-2 text-[13px]">
              <div className="flex items-center justify-between gap-2">
                <div><span className="font-semibold">{f.name}</span> <span className="text-[11px] text-muted-foreground">{row.says}</span></div>
                {row.action === "close" ? <SmallButton variant="outline" onClick={() => close(f)} disabled={busy != null}>Close</SmallButton> : row.action === "open" ? <SmallButton onClick={() => open(f)} disabled={busy != null}>Open Team</SmallButton> : null}
              </div>
              {entry ? (entry.note ? <div className="text-[12px] text-muted-foreground">{entry.note}</div> : null) : row.action === "open" ? <input value={note[f.id] ?? ""} onChange={(e) => setNote({ ...note, [f.id]: e.target.value })} placeholder="Note for the next manager, optional" maxLength={300} className={`${inputCls} w-full`} /> : null}
            </div>
          );
        })}
      </div>
      <div className={`${pad} flex flex-col gap-2 pb-3`}>
        <SubHead className="mb-0">Looking for Managers</SubHead>
        <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={listed} onChange={(e) => setListed(e.target.checked)} data-testid="lfm-toggle" /> List this league for managers looking for a team</label>
        <label className="block">
          <div className="mb-1 text-[11px] font-bold text-muted-foreground">One-Line Pitch</div>
          <input value={blurb} maxLength={BLURB_MAX} onChange={(e) => setBlurb(e.target.value.slice(0, BLURB_MAX))} placeholder="Keep five, weekly lineups, FAAB waivers. Two seats open." className={`${inputCls} w-full`} data-testid="lfm-pitch" />
          <div className="mt-1 text-[11px] text-muted-foreground">Shows on the Host page until your last seat is claimed. <span className="tabular-nums">{blurb.length}/{BLURB_MAX}</span></div>
        </label>
        <input value={contact} onChange={(e) => setContact(e.target.value.slice(0, CONTACT_MAX))} placeholder="How to reach you, optional (email, Discord handle)" className={`${inputCls} w-full`} />
        <div className="text-[12px] text-muted-foreground">{showable ? <>Your public page: <Link href={`/leagues/public/${leagueId}`} className="underline">/leagues/public/{leagueId.slice(0, 8)}...</Link></> : "Private leagues that are not listed have no public page."}</div>
        <div><Btn onClick={saveMarket} disabled={busy != null}>Save Listing</Btn></div>
      </div>
    </div>
  );
}
